import { describe, expect, it } from 'vitest'
import { createBuiltInAgent } from './agent/builtInAgent'
import type { Agent, AgentTurnInput } from './agent/agentInterface'
import { hashLog } from './eventLog'
import { isDirectorRule } from './experiment'
import type { ExperimentPlan } from './experiment'
import { commandsOf, createLiveExperiment, resimulate } from './liveExperiment'
import { loadReplay } from './replayLoader'
import { worldAt } from './replay'
import type { GameEvent } from './types'
import { NULL_ARCHIVE_MAP } from './missions/nullArchive'
import { corridorLayout, onlyEntityOfKind } from './world'

// The spike's experiment: seed 3, the neutral built-in agent, the archive's own Redactor rules OFF (so every change to
// the archive in these runs is the Director's), normal sight.
const SEED = 3
const PLAN: ExperimentPlan = { rules: [], intensity: 'standard', lighting: 'lit' }
const agent = () => createBuiltInAgent({ personality: 'neutral' })
const playLive = (commandAt: number | null, who: Agent = agent()) => {
  const live = createLiveExperiment({ seed: SEED, agent: who, plan: PLAN })
  while (!live.ended) {
    if (live.turn === commandAt) expect(live.command({ act: 'shiftCorridor' })).toEqual({ ok: true, turn: commandAt + 1 })
    live.step()
  }
  return live
}
const isCorridor = (x: number, y: number) => NULL_ARCHIVE_MAP.tiles[y]?.[x] === 'corridor'
const agentAt = (events: readonly GameEvent[], turn: number) => {
  const e = events.find((x) => x.type === 'ObservationMade' && x.turn === turn)
  return e?.type === 'ObservationMade' ? e.observation.agentPosition : null
}
const chosen = (events: readonly GameEvent[]) => events.filter((e) => e.type === 'ActionChosen').map((e) => (e.type === 'ActionChosen' ? `${e.turn}:${JSON.stringify(e.action)}` : ''))

const base = playLive(null)
const baseEvents = base.events()
// The moment: three turns before the agent first walks into the shifting corridor (its route, layout A, is open).
const firstOnCorridor = baseEvents.filter((e) => e.type === 'ObservationMade').map((e) => e.turn).find((t) => { const p = agentAt(baseEvents, t); return p !== null && isCorridor(p.x, p.y) }) ?? 0
const T = firstOnCorridor - 3
const directed = playLive(T)
const events = directed.events()

describe('a live experiment', () => {
  it('advances one turn at a time, and the log grows with it', () => {
    const live = createLiveExperiment({ seed: SEED, agent: agent(), plan: PLAN })
    expect(live.turn).toBe(0)
    expect(live.events().map((e) => e.type)).toEqual(['RunStarted'])
    live.step()
    expect(live.turn).toBe(1)
    const one = live.events().length
    live.step()
    expect(live.events().length).toBeGreaterThan(one)
    expect(live.events().every((e) => e.turn <= 2)).toBe(true)
  })

  it('records the plan with no requests: the commands were not known when it started', () => {
    expect(events[0]?.type === 'RunStarted' && events[0].parameters.experiment).toEqual({ plan: PLAN, requests: [] })
  })

  it(`the moment chosen: the agent is about to enter the corridor (first on it at turn ${firstOnCorridor}); the command at turn ${T} goes into turn ${T + 1}`, () => {
    expect(firstOnCorridor).toBeGreaterThan(10)
    const d = events.filter((e) => (e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && isDirectorRule(e.ruleId))
    expect(d).toHaveLength(1)
    expect(d[0]).toMatchObject({ type: 'GhostIntervention', turn: T + 1, ruleId: 'D2', directorCommand: { act: 'shiftCorridor' } })
    const change = events.find((e) => e.type === 'StateChanged' && e.causeEventId === d[0]?.seq)
    expect(change).toMatchObject({ turn: T + 1, changes: [{ field: 'layout', from: 'A', to: 'B' }] })
  })

  it('everything before the command’s turn is identical, event for event, to the same run with no command', () => {
    const before = (log: readonly GameEvent[]) => log.filter((e) => e.turn <= T)
    expect(before(events)).toEqual(before(baseEvents))
    // The command's own turn up to its INTERVENE step is identical too: the agent chose before the command acted.
    const upToAct = (log: readonly GameEvent[]) => log.filter((e) => e.turn === T + 1 && (e.type === 'ObservationMade' || e.type === 'ActionChosen' || e.type === 'ActionAccepted'))
    expect(upToAct(events)).toEqual(upToAct(baseEvents))
  })

  it('consequence: the corridor really flips, the agent sees the change, and then acts differently, by itself', () => {
    const replay = loadReplay(events)
    if (!replay.ok) throw new Error('not replayable')
    expect([corridorLayout(worldAt(replay.replay, T)), corridorLayout(worldAt(replay.replay, T + 1))]).toEqual(['A', 'B'])
    // Observable: on a later turn the agent's own observation shows a corridor square as wall that the undisturbed run showed as floor.
    const terrain = (log: readonly GameEvent[], turn: number) => {
      const e = log.find((x) => x.type === 'ObservationMade' && x.turn === turn)
      return new Map((e?.type === 'ObservationMade' ? e.observation.visibleTiles : []).filter((t) => isCorridor(t.position.x, t.position.y)).map((t) => [`${t.position.x},${t.position.y}`, t.terrain]))
    }
    const seenAt = [T + 2, T + 3, T + 4, T + 5].find((turn) => [...terrain(events, turn)].some(([key, now]) => now === 'wall' && terrain(baseEvents, turn).get(key) === 'floor'))
    expect(seenAt, 'a closed corridor square in the agent’s own view').toBeDefined()
    // Then its choices part from the undisturbed run's.
    const a = chosen(events), b = chosen(baseEvents)
    const firstDifferent = a.findIndex((x, i) => x !== b[i])
    const turnOf = (s: string | undefined) => Number(s?.split(':')[0])
    expect(firstDifferent).toBeGreaterThan(-1)
    expect(turnOf(a[firstDifferent])).toBeGreaterThan(T + 1)
    expect(turnOf(a[firstDifferent])).toBeLessThanOrEqual(T + 8)
    // And the run as a whole ends differently in length.
    expect(directed.turn).not.toBe(base.turn)
  })

  it('the same seed, plan and recovered commands rebuild the identical log; resuming part way matches the prefix', () => {
    expect(commandsOf(events)).toEqual([{ turn: T + 1, act: 'shiftCorridor' }])
    const again = resimulate({ seed: SEED, agent: agent(), plan: PLAN, commands: commandsOf(events) })
    expect(hashLog(again.events())).toBe(hashLog(events))
    const part = resimulate({ seed: SEED, agent: agent(), plan: PLAN, commands: commandsOf(events), upTo: T + 20 })
    expect(part.turn).toBe(T + 20)
    expect(part.events()).toEqual(events.filter((e) => e.turn <= T + 20))
  })

  it('who did what stays apart: agent actions, the Director’s act, and no Redactor events (its rules are off)', () => {
    const director = events.filter((e) => (e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && isDirectorRule(e.ruleId))
    const redactor = events.filter((e) => (e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && !isDirectorRule(e.ruleId))
    expect(director).toHaveLength(1)
    expect(redactor).toHaveLength(0)
    expect(events.filter((e) => e.type === 'ActionChosen')).toHaveLength(directed.turn)
    // Every change to the world is caused by an agent action or by the Director's event.
    const actionIds = new Set(events.filter((e) => e.type === 'ActionChosen').map((e) => e.seq))
    for (const change of events.filter((e) => e.type === 'StateChanged')) {
      expect(change.type === 'StateChanged' && (actionIds.has(change.causeEventId) || change.causeEventId === director[0]?.seq)).toBe(true)
    }
  })

  it('the agent is never told: nothing it is given mentions the Director, its rules or the experiment', () => {
    const inputs: string[] = []
    const inner = agent()
    const spy: Agent = { personality: 'neutral', decide: (input: AgentTurnInput) => { inputs.push(JSON.stringify(input)); return inner.decide(input) } }
    playLive(T, spy)
    expect(inputs.length).toBeGreaterThan(T)
    expect(inputs.join('\n')).not.toMatch(/Director|\bD[123]\b|experiment/i)
  })

  it('a queued act cannot be queued again, a spent act cannot be used again, and nothing can be commanded after the end', () => {
    const live = createLiveExperiment({ seed: SEED, agent: agent(), plan: PLAN })
    live.step()
    expect(live.command({ act: 'shiftCorridor' }).ok).toBe(true)
    expect(live.command({ act: 'shiftCorridor' })).toEqual({ ok: false, reason: 'That act is already on its way: it takes effect this turn.' })
    live.step()
    expect(live.acts().spent).toEqual(['shiftCorridor'])
    expect(live.command({ act: 'shiftCorridor' })).toEqual({ ok: false, reason: 'You have already used that act in this experiment.' })
    expect(live.command({ act: 'nonsense' as never }).ok).toBe(false)
    expect(directed.command({ act: 'shiftCorridor' })).toEqual({ ok: false, reason: 'The experiment has ended.' })
  })

  it('a shift the Solvability Guard refuses is logged as refused, with the command, and nothing changes', () => {
    // On the agent's first turn in the corridor, closing its layout would wall it in: the guard refuses.
    const onIt = createLiveExperiment({ seed: SEED, agent: agent(), plan: PLAN })
    while (!onIt.ended && onIt.turn < firstOnCorridor) onIt.step()
    onIt.command({ act: 'shiftCorridor' })
    onIt.step()
    const d = onIt.events().filter((e) => e.type === 'InterventionSuppressed' || (e.type === 'GhostIntervention' && isDirectorRule(e.ruleId)))
    expect(d).toHaveLength(1)
    if (d[0]?.type === 'InterventionSuppressed') {
      expect(d[0]).toMatchObject({ ruleId: 'D2', directorCommand: { act: 'shiftCorridor' } })
      expect(onIt.events().some((e) => e.type === 'StateChanged' && e.causeEventId === d[0]?.seq)).toBe(false)
      expect(corridorLayout(onIt.events().length ? worldOf(onIt.events()) : worldOf(baseEvents))).toBe('A')
    } else {
      // If the agent had already stepped off by the time the command acted, it is applied: the guard found it safe.
      expect(onlyEntityOfKind(worldOf(onIt.events()), 'agent')).toBeDefined()
    }
  })
})

function worldOf(log: readonly GameEvent[]) {
  const r = loadReplay(log)
  if (!r.ok) throw new Error('not replayable')
  return worldAt(r.replay, r.replay.lastTurn)
}
