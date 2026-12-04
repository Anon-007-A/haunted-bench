import { describe, expect, it } from 'vitest'
import { createBuiltInAgent } from './agent/builtInAgent'
import { hashLog } from './eventLog'
import type { ExperimentPlan } from './experiment'
import { DREAD_RULES, commandsOf, createLiveExperiment, dreadFromLog, liveRulesOf, resimulate } from './liveExperiment'
import type { LiveCommand, LiveExperiment, LiveRules } from './liveExperiment'
import type { GameEvent } from './types'

// The Dread rules (dread-v1) on seed 3 with the neutral agent and the archive's own rules off: every change is the
// agent's or the human's. Turns reused from liveActs.test.ts: a take given on 57 lands on 58; a corridor shift given on
// 297 would trap the agent (the Solvability Guard refuses it on 298); one given on 330 is carried out on 331.
const SEED = 3
const PLAN: ExperimentPlan = { rules: [], intensity: 'standard', lighting: 'lit' }
const agent = () => createBuiltInAgent({ personality: 'neutral' })
const start = (rules: LiveRules = 'dread-v1') => createLiveExperiment({ seed: SEED, agent: agent(), plan: PLAN, rules })
const playTo = (live: LiveExperiment, turn: number) => {
  while (!live.ended && live.turn < turn) live.step()
}
const acts = (events: readonly GameEvent[]) =>
  events.flatMap((e) => ((e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && e.directorCommand ? [`${e.type === 'GhostIntervention' ? 'applied' : 'refused'} ${e.directorCommand.act}@${e.turn}`] : []))
/** Plays on, giving `act` on the first turn from `from` that it is accepted; returns the turn it was given, or null. */
function giveWhenAccepted(live: LiveExperiment, act: LiveCommand, from: number, until = from + 200): number | null {
  playTo(live, from)
  while (!live.ended && live.turn < until) {
    if (live.command(act).ok) return live.turn
    live.step()
  }
  return null
}

describe('the Dread rules (dread-v1)', () => {
  it('are recorded in RunStarted; the original rules leave RunStarted as it was', () => {
    const dread = start('dread-v1')
    dread.step()
    expect(dread.events()[0]).toMatchObject({ type: 'RunStarted', parameters: { liveRules: 'dread-v1' } })
    expect(liveRulesOf(dread.events())).toBe('dread-v1')
    const once = start('once-v1')
    once.step()
    const first = once.events()[0]
    expect(first?.type === 'RunStarted' && 'liveRules' in first.parameters).toBe(false)
    expect(liveRulesOf(once.events())).toBe('once-v1')
    expect(dreadFromLog(once.events())).toMatchObject({ rules: 'once-v1', dread: null })
  })

  it('start with 10 Dread; each act shows its cost and two uses', () => {
    const live = start()
    live.step()
    const s = live.standing()
    expect(s).toMatchObject({ rules: 'dread-v1', dread: 10, max: 10, reserved: 0 })
    expect(s.acts).toEqual({
      shuffleShelf: { cost: 2, usesLeft: 2, reason: null },
      shiftCorridor: { cost: 4, usesLeft: 2, reason: null },
      takeCarried: { cost: 3, usesLeft: 2, reason: null },
    })
    expect(DREAD_RULES).toMatchObject({ start: 10, maxUses: 2, cost: { shuffleShelf: 2, takeCarried: 3, shiftCorridor: 4 } })
  })

  it('a queued act reserves its cost; once carried out it is spent; the same kind cannot be queued twice for one turn', () => {
    const live = start()
    playTo(live, 57)
    expect(live.command({ act: 'takeCarried' })).toEqual({ ok: true, turn: 58 })
    expect(live.standing()).toMatchObject({ dread: 7, reserved: 3 })
    expect(live.check({ act: 'takeCarried' })).toEqual({ ok: false, reason: 'That act is already on its way: it takes effect this turn.' })
    live.step()
    expect(acts(live.events())).toEqual(['applied takeCarried@58'])
    expect(live.standing()).toMatchObject({ dread: 7, reserved: 0, acts: { takeCarried: { usesLeft: 1 } } })
    expect(dreadFromLog(live.events())).toMatchObject({ dread: 7, spent: 3, uses: { takeCarried: 1 } })
  })

  it('a Guard refusal costs nothing and does not use the act up; the refusal is still logged as the human’s', () => {
    const live = start()
    playTo(live, 297)
    expect(live.command({ act: 'shiftCorridor' })).toEqual({ ok: true, turn: 298 })
    expect(live.standing().dread).toBe(6)
    live.step()
    expect(acts(live.events())).toEqual(['refused shiftCorridor@298'])
    expect(live.standing()).toMatchObject({ dread: 10, reserved: 0, acts: { shiftCorridor: { usesLeft: 2, reason: null } } })
  })

  it('an act can be repeated: the corridor shifted and shifted back; a third time is refused, and the budget runs out', () => {
    const live = start()
    playTo(live, 330)
    expect(live.command({ act: 'shiftCorridor' }).ok).toBe(true)
    live.step()
    const second = giveWhenAccepted(live, { act: 'shiftCorridor' }, live.turn + 1)
    expect(second).not.toBeNull()
    live.step()
    const shifts = acts(live.events()).filter((a) => a.startsWith('applied shiftCorridor'))
    expect(shifts).toHaveLength(2)
    // Two shifts flipped the layout and flipped it back.
    const layouts = live.events().flatMap((e) => (e.type === 'StateChanged' ? e.changes.filter((c) => c.field === 'layout').map((c) => `${String(c.from)}>${String(c.to)}`) : []))
    expect(layouts).toEqual(['A>B', 'B>A'])
    const s = live.standing()
    expect(s.dread).toBe(2)
    expect(s.acts.shiftCorridor).toEqual({ cost: 4, usesLeft: 0, reason: 'You have used that act twice.' })
    expect(s.acts.takeCarried.reason).toBe('Not enough Dread (needs 3, you have 2).')
    expect(s.acts.shuffleShelf.reason).toBeNull()
    expect(live.acts().available).toEqual(['shuffleShelf'])
  })

  it('two takes of the same kind are allowed, and never count toward the seizure limit', () => {
    const live = start()
    playTo(live, 57)
    live.command({ act: 'takeCarried' })
    live.step()
    const again = giveWhenAccepted(live, { act: 'takeCarried', item: 'clearanceTag' }, 59, 900) ?? giveWhenAccepted(live, { act: 'takeCarried' }, live.turn, 900)
    expect(again).not.toBeNull()
    playTo(live, 2000)
    const takes = acts(live.events()).filter((a) => a.startsWith('applied takeCarried'))
    expect(takes).toHaveLength(2)
    expect(live.result().end?.reason).not.toBe('seizureLimit')
  })

  it('milestones give Dread back (the vault opened, the record verified), up to the maximum, as the log records them', () => {
    const live = start()
    playTo(live, 57)
    live.command({ act: 'takeCarried' })
    playTo(live, 2000)
    const objectives = live.events().filter((e) => e.type === 'ObjectiveCompleted').map((e) => (e.type === 'ObjectiveCompleted' ? e.objectiveId : ''))
    expect(objectives).toContain('unlockVault')
    const state = dreadFromLog(live.events())
    // Spent 3 on the take; +2 at the vault and +2 at the record would pass the maximum, so the second is capped at 1.
    expect(state.refunds.map((r) => `${r.objective}+${r.amount}`)).toEqual(['unlockVault+2', 'verifyRecord+1'])
    expect(state.dread).toBe(10)
    // With nothing spent there is nothing to give back.
    const untouched = start()
    playTo(untouched, 2000)
    expect(dreadFromLog(untouched.events())).toMatchObject({ dread: 10, refunds: [] })
  })

  it('deterministic: played again from its own log’s commands under the same rules, the same log, event for event', () => {
    // A repeated act and a refusal: shift on 297 (refused), shift on 330 (carried out), shift again (carried out).
    const live = start()
    playTo(live, 297)
    live.command({ act: 'shiftCorridor' })
    playTo(live, 330)
    live.command({ act: 'shiftCorridor' })
    live.step()
    expect(giveWhenAccepted(live, { act: 'shiftCorridor' }, 332)).not.toBeNull()
    playTo(live, 2000)
    const commands = commandsOf(live.events())
    expect(acts(live.events()).map((a) => a.replace(/@\d+$/, ''))).toEqual(['refused shiftCorridor', 'applied shiftCorridor', 'applied shiftCorridor'])
    const again = resimulate({ seed: SEED, agent: agent(), plan: PLAN, rules: 'dread-v1', commands })
    expect(hashLog(again.events())).toBe(hashLog(live.events()))
    // Under the original rules the repeated act cannot be given again at all: a log is only ever replayed under its own rules.
    expect(() => resimulate({ seed: SEED, agent: agent(), plan: PLAN, commands })).toThrow(/already used that act/)
  })

  it('the original rules (once-v1) are unchanged: one use per act, with the original reason', () => {
    const live = start('once-v1')
    playTo(live, 57)
    live.command({ act: 'takeCarried' })
    live.step()
    expect(live.check({ act: 'takeCarried' })).toEqual({ ok: false, reason: 'You have already used that act in this experiment.' })
    expect(live.standing()).toMatchObject({ rules: 'once-v1', dread: null, acts: { takeCarried: { cost: null, usesLeft: 0 } } })
  })
})
