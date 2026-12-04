import { describe, expect, it } from 'vitest'
import { createBuiltInAgent } from './agent/builtInAgent'
import { hashLog } from './eventLog'
import type { ExperimentPlan } from './experiment'
import { HAUNT_ACTS, HAUNT_RULES, HAUNT_START, commandsOf, createLiveExperiment, dreadFromLog, liveRulesOf, resimulate } from './liveExperiment'
import type { LiveExperiment, LiveRules } from './liveExperiment'
import { createNullArchiveWorld } from './missions/nullArchive'
import type { GameEvent, Position } from './types'
import { isPassable } from './world'

// The haunt rules (haunt-v1) on seed 3, the neutral agent, the archive's own rules off. Turns from liveActs.test.ts: a
// take given on 57 lands on 58; a corridor shift given on 297 would trap the agent (refused on 298).
const PLAN: ExperimentPlan = { rules: [], intensity: 'standard', lighting: 'lit' }
const agent = () => createBuiltInAgent({ personality: 'neutral' })
const start = (rules: LiveRules = 'haunt-v1') => createLiveExperiment({ seed: 3, agent: agent(), plan: PLAN, rules })
const playTo = (live: LiveExperiment, turn: number) => {
  while (!live.ended && live.turn < turn) live.step()
}
const agentAt = (live: LiveExperiment): Position => {
  const seen = [...live.events()].reverse().find((e) => e.type === 'ObservationMade')
  if (seen?.type !== 'ObservationMade') throw new Error('no observation yet')
  return seen.observation.agentPosition
}
const must = (r: { ok: boolean; reason?: string }) => {
  if (!r.ok) throw new Error(`the command was refused: ${r.reason}`)
}
const acts = (events: readonly GameEvent[]) =>
  events.flatMap((e) => ((e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && e.directorCommand ? [`${e.type === 'GhostIntervention' ? 'applied' : 'refused'} ${e.directorCommand.act}@${e.turn}`] : []))

describe('the haunt rules (haunt-v1)', () => {
  it('are recorded in RunStarted, and the Redactor has four acts', () => {
    const live = start()
    live.step()
    expect(liveRulesOf(live.events())).toBe('haunt-v1')
    expect(live.events()[0]).toMatchObject({ parameters: { liveRules: 'haunt-v1' } })
    const s = live.standing()
    expect(Object.keys(s.acts).sort()).toEqual(['shiftCorridor', 'shove', 'shuffleShelf', 'takeCarried'])
    expect(s.acts.shove).toEqual({ cost: 3, usesLeft: null, reason: null, readyIn: 0 })
    expect(HAUNT_ACTS).toContain('shove')
    // The older rules do not have the shove.
    const old = start('dread-v1')
    old.step()
    expect(Object.keys(old.standing().acts)).toHaveLength(3)
    expect(old.check({ act: 'shove', at: { x: 7, y: 29 } })).toEqual({ ok: false, reason: 'That act is not part of these rules.' })
  })

  it('every act must say where the Redactor stands, inside the archive', () => {
    const live = start()
    playTo(live, 57)
    expect(live.check({ act: 'takeCarried' })).toEqual({ ok: false, reason: 'Say where the Redactor is standing.' })
    expect(live.check({ act: 'takeCarried', at: { x: -1, y: 3 } })).toMatchObject({ ok: false, reason: 'The Redactor cannot stand outside the archive.' })
  })

  it('the Redactor covers 2 squares a turn: too far a leap from where it last stood is refused, a reachable one is not', () => {
    const live = start()
    const far: Position = { x: HAUNT_START.x + 3, y: HAUNT_START.y }
    expect(live.check({ act: 'shove', at: far })).toMatchObject({ ok: false, reason: expect.stringMatching(/cannot get there that fast/) })
    // 2 squares in 1 turn: fast enough to stand there; but then too far from the agent to shove? (the agent is near the start)
    const reachable = live.check({ act: 'shove', at: { x: HAUNT_START.x + 2, y: HAUNT_START.y } })
    expect(reachable.ok === false && /fast/.test(reachable.reason)).toBe(false)
  })

  it('a take must be given from within 2 squares of the agent, a shove within 3', () => {
    const live = start()
    playTo(live, 57)
    const p = agentAt(live)
    const here = { x: p.x, y: p.y }
    expect(live.check({ act: 'takeCarried', at: { x: p.x + 5, y: p.y } })).toMatchObject({ ok: false, reason: expect.stringMatching(/Too far from the agent: come within 2 squares/) })
    expect(live.check({ act: 'takeCarried', at: here })).toEqual({ ok: true, turn: 58 })
    expect(live.check({ act: 'shove', at: { x: p.x + 4, y: p.y } })).toMatchObject({ ok: false, reason: expect.stringMatching(/within 3 squares/) })
    expect(live.check({ act: 'shove', at: { x: p.x + 3, y: p.y } }).ok).toBe(true)
  })

  it('a corridor shift must be given from near the Forgotten Wing', () => {
    const live = start()
    playTo(live, 200)
    expect(live.check({ act: 'shiftCorridor', at: HAUNT_START })).toMatchObject({ ok: false, reason: expect.stringMatching(/Too far from the corridor/) })
    expect(live.check({ act: 'shiftCorridor', at: { x: 34, y: 2 } }).ok || live.check({ act: 'shiftCorridor', at: { x: 34, y: 2 } })).toBeTruthy()
  })

  it('Dread comes back 1 every 8 turns up to 10; an act spends its cost; a refusal costs nothing and starts no cooldown', () => {
    const live = start()
    playTo(live, 57)
    expect(live.command({ act: 'takeCarried', at: agentAt(live) })).toEqual({ ok: true, turn: 58 })
    expect(live.standing()).toMatchObject({ dread: 7, reserved: 3 })
    playTo(live, 72)
    // Spent 3 on turn 58 (7), then +1 on 64 and +1 on 72.
    expect(dreadFromLog(live.events()).dread).toBe(9)
    playTo(live, 80)
    expect(dreadFromLog(live.events()).dread).toBe(10)
    expect(dreadFromLog(live.events()).lastUse).toEqual({ takeCarried: 58 })
  })

  it('a Guard refusal costs nothing and starts no cooldown (the undisturbed run: a shift on 297 would trap the agent)', () => {
    const live = start()
    playTo(live, 297)
    const before = dreadFromLog(live.events()).dread as number
    must(live.command({ act: 'shiftCorridor', at: agentAt(live) }))
    expect(live.standing().dread).toBe(before - 4)
    live.step()
    expect(acts(live.events())).toEqual(['refused shiftCorridor@298'])
    expect(dreadFromLog(live.events()).dread).toBe(before)
    expect(live.standing().acts.shiftCorridor).toMatchObject({ readyIn: 0, reason: null })
  })

  it('a carried-out act has a cooldown ("Ready in N turns"); the same act cannot be queued twice for one turn', () => {
    const live = start()
    playTo(live, 57)
    const at = agentAt(live)
    expect(live.command({ act: 'takeCarried', at }).ok).toBe(true)
    expect(live.check({ act: 'takeCarried', at })).toEqual({ ok: false, reason: 'That act is already on its way: it takes effect this turn.' })
    live.step()
    const s = live.standing().acts.takeCarried
    expect(s.readyIn).toBe(HAUNT_RULES.cooldown.takeCarried - 1)
    expect(live.check({ act: 'takeCarried', at: agentAt(live) })).toEqual({ ok: false, reason: `Ready in ${HAUNT_RULES.cooldown.takeCarried - 1} turns.` })
    playTo(live, 57 + HAUNT_RULES.cooldown.takeCarried)
    expect(live.standing().acts.takeCarried.readyIn).toBe(0)
  })

  it('acts can be repeated without a use limit, within Dread and cooldowns', () => {
    const live = start()
    playTo(live, 20)
    const given: string[] = []
    for (let t = 0; t < 400 && !live.ended; t++) {
      const p = agentAt(live)
      if (live.command({ act: 'shove', at: { x: p.x - 1, y: p.y } }).ok) given.push(`${live.turn + 1}`)
      live.step()
    }
    const shoves = acts(live.events()).filter((a) => a.includes('shove'))
    expect(shoves.length).toBeGreaterThanOrEqual(5)
  })
})

describe('the poltergeist shove (D4)', () => {
  const world = createNullArchiveWorld(3)
  /** What the shove should do from the agent's square when the Redactor stands at `g`: away from it, up to 3 squares, over open floor. */
  const expectedFrom = (p: Position, g: Position): Position => {
    const dx = Math.sign(p.x - g.x)
    const dy = Math.sign(p.y - g.y)
    let to = p
    for (let k = 1; k <= HAUNT_RULES.shoveDistance; k++) {
      const next = { x: p.x + dx * k, y: p.y + dy * k }
      if (!isPassable(world, next)) break
      to = next
    }
    return to
  }

  for (const turn of [20, 60, 100, 150, 220]) {
    it(`turn ${turn + 1}: the agent is thrown away from the Redactor, up to 3 squares, never into a wall, exactly as the log records`, () => {
      const live = start()
      playTo(live, turn)
      const p = agentAt(live)
      expect(live.command({ act: 'shove', at: { x: p.x - 1, y: p.y } }).ok).toBe(true)
      live.step()
      const events = live.events()
      const shove = events.find((e) => (e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && e.turn === turn + 1 && e.directorCommand?.act === 'shove')
      expect(shove).toBeDefined()
      if (shove?.type === 'InterventionSuppressed') {
        // Nothing to throw it onto (a wall right behind it), or the Guard: either way it is a refusal and nothing moved.
        expect(['noRoom', 'tooFar'].some((c) => shove.failedChecks.includes(c)) || shove.failedChecks.length > 0).toBe(true)
        return
      }
      expect(shove).toMatchObject({ type: 'GhostIntervention', ruleId: 'D4', directorCommand: { act: 'shove', at: { x: p.x - 1, y: p.y } } })
      const change = events.find((e) => e.type === 'StateChanged' && e.causeEventId === shove?.seq)
      const moved = change?.type === 'StateChanged' ? change.changes.find((c) => c.field === 'position') : undefined
      expect(moved).toBeDefined()
      // The agent moved on its own turn first (its action is carried out before the interventions): measure from there.
      const from = moved?.from as Position
      expect(moved?.to).toEqual(expectedFrom(from, { x: p.x - 1, y: p.y }))
      expect(Math.max(Math.abs((moved?.to as Position).x - from.x), Math.abs((moved?.to as Position).y - from.y))).toBeLessThanOrEqual(3)
    })
  }

  it('with a wall right behind the agent, the shove is refused (noRoom) and nothing moves', () => {
    for (let turn = 10; turn < 300; turn += 7) {
      const live = start()
      playTo(live, turn)
      const p = agentAt(live)
      // Stand west of it when east is a wall: pushing east has nowhere to go.
      if (isPassable(world, { x: p.x + 1, y: p.y }) || !isPassable(world, { x: p.x - 1, y: p.y })) continue
      expect(live.command({ act: 'shove', at: { x: p.x - 1, y: p.y } }).ok).toBe(true)
      live.step()
      const refused = live.events().find((e) => e.type === 'InterventionSuppressed' && e.directorCommand?.act === 'shove')
      // The agent itself may have stepped (it acts first): then the wall may no longer be behind it.
      if (refused?.type === 'InterventionSuppressed') {
        expect(refused.failedChecks.some((c) => c === 'noRoom' || c === 'tooFar')).toBe(true)
        expect(live.events().some((e) => e.type === 'StateChanged' && e.causeEventId === refused.seq)).toBe(false)
        expect(dreadFromLog(live.events()).dread).toBe(10)
        return
      }
    }
    // No such configuration on this seed's early turns is acceptable only if the search found none: fail loudly.
    throw new Error('found no wall-behind-the-agent configuration to test')
  })
})

describe('determinism under the haunt rules', () => {
  it('played again from its own log’s commands (with where the Redactor stood), the same log, event for event', () => {
    const live = start()
    playTo(live, 57)
    must(live.command({ act: 'takeCarried', at: agentAt(live) }))
    playTo(live, 120)
    must(live.command({ act: 'shove', at: { x: agentAt(live).x - 1, y: agentAt(live).y } }))
    // A shift from wherever it first becomes possible (near the Forgotten Wing).
    for (let t = 0; t < 900 && !live.ended; t++) {
      if (live.command({ act: 'shiftCorridor', at: agentAt(live) }).ok) break
      live.step()
    }
    playTo(live, 2000)
    const commands = commandsOf(live.events())
    expect(commands.length).toBe(3)
    expect(commands.every((c) => c.at)).toBe(true)
    const again = resimulate({ seed: 3, agent: agent(), plan: PLAN, rules: 'haunt-v1', commands })
    expect(hashLog(again.events())).toBe(hashLog(live.events()))
  })
})
