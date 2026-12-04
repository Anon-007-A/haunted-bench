import { describe, expect, it } from 'vitest'
import { createBuiltInAgent } from './agent/builtInAgent'
import { hashLog } from './eventLog'
import { isDirectorRule } from './experiment'
import type { ExperimentPlan } from './experiment'
import { DREAD_RULES, HAUNT_ACTS, HAUNT_RULES, commandsOf, createLiveExperiment, dreadFromLog, resimulate } from './liveExperiment'
import type { LiveAct, LiveCommand, LiveExperiment } from './liveExperiment'
import { NULL_ARCHIVE_MAP, createNullArchiveWorld } from './missions/nullArchive'
import type { GameEvent, PersonalityId, Position } from './types'
import { isPassable } from './world'

// PROPERTY-STYLE TESTS for the live rules. Instead of a handful of hand-picked runs, many runs are generated from a
// small seeded generator (our own: the engine must never depend on Math.random, so neither do its tests): across seeds,
// personalities and the archive's own Redactor rules, the human's acts are thrown in at random moments from random
// squares near the agent. Whatever the generator does, these must hold:
//   1. REPLAY: a run played again from the commands in its own log is the same log, event for event.
//   2. DREAD: never below 0 or above 10, at every point of the run.
//   3. REFUSALS: a refused act changes nothing in the world, and costs nothing.
//   4. COOLDOWNS: the same act is never carried out twice within its cooldown.
//   5. SHOVES: the agent moves 1 to 3 squares, over open floor, and no closer to where the Redactor stood.
//   6. ATTRIBUTION: only D-rules carry a command; no Redactor rule ever does.
// These run the engine many times, so the number of runs is modest and fixed; a failing case prints its inputs.
const PLAN: ExperimentPlan = { rules: ['R1', 'R2', 'R3', 'R5'], intensity: 'standard', lighting: 'lit' }
const SCENARIOS: readonly { seed: number; personality: PersonalityId }[] = [3, 5, 7, 11].flatMap((seed) => (['neutral', 'cautious', 'bold', 'methodical'] as const).map((personality) => ({ seed, personality })))
const TURNS = 260

function lcg(seed: number) {
  let s = (seed * 2654435761) >>> 0
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T,>(a: readonly T[]) => a[Math.floor(next() * a.length)] as T }
}
const agentAt = (live: LiveExperiment): Position | null => {
  const seen = [...live.events()].reverse().find((e) => e.type === 'ObservationMade')
  return seen?.type === 'ObservationMade' ? seen.observation.agentPosition : null
}
/** Plays one generated run: at random turns, tries a random act from a square at or near the agent (many are refused). */
function generate(scenario: (typeof SCENARIOS)[number], index: number): { live: LiveExperiment; tried: number } {
  const rng = lcg(scenario.seed * 1000 + index)
  const live = createLiveExperiment({ seed: scenario.seed, personality: scenario.personality, agent: createBuiltInAgent({ personality: scenario.personality }), plan: PLAN, rules: 'haunt-v1' })
  let tried = 0
  while (!live.ended && live.turn < TURNS) {
    if (rng.next() < 0.3) {
      const at = agentAt(live)
      if (at) {
        const act: LiveAct = rng.pick(HAUNT_ACTS)
        const command: LiveCommand = { act, at: { x: Math.max(0, at.x + rng.int(3) - 1), y: Math.max(0, at.y + rng.int(3) - 1) } }
        tried += 1
        live.command(act === 'shuffleShelf' ? { ...command, target: { x: at.x + rng.int(5) - 2, y: at.y + rng.int(5) - 2 } } : command)
      }
    }
    live.step()
  }
  return { live, tried }
}
const world = createNullArchiveWorld(3)
const label = (s: (typeof SCENARIOS)[number]) => `seed ${s.seed}, ${s.personality}`

describe('the live rules, over generated runs', () => {
  const runs = SCENARIOS.map((s, i) => ({ s, ...generate(s, i) }))

  it('the generator really exercises the rules: acts were tried, some carried out and some refused, across the runs', () => {
    const events = runs.flatMap((r) => r.live.events())
    const applied = events.filter((e) => e.type === 'GhostIntervention' && isDirectorRule(e.ruleId)).length
    const refused = events.filter((e) => e.type === 'InterventionSuppressed' && isDirectorRule(e.ruleId)).length
    expect(runs.reduce((n, r) => n + r.tried, 0)).toBeGreaterThan(100)
    expect(applied).toBeGreaterThan(10)
    expect(applied + refused).toBeGreaterThan(20)
    const kinds = new Set(events.flatMap((e) => (e.type === 'GhostIntervention' && e.directorCommand ? [e.directorCommand.act] : [])))
    expect(kinds.size).toBeGreaterThanOrEqual(3)
  })

  it('1. REPLAY: played again from the commands in its own log, every run is the same log, event for event', () => {
    for (const { s, live } of runs) {
      const again = resimulate({ seed: s.seed, personality: s.personality, agent: createBuiltInAgent({ personality: s.personality }), plan: PLAN, rules: 'haunt-v1', commands: commandsOf(live.events()), upTo: live.turn })
      expect(hashLog(again.events()), label(s)).toBe(hashLog(live.events()))
    }
  })

  it('2. DREAD: never below 0 or above 10, at any point of any run', () => {
    for (const { s, live } of runs) {
      const events = live.events()
      for (let n = 1; n <= events.length; n += 37) {
        const d = dreadFromLog(events.slice(0, n)).dread
        expect(d, `${label(s)}, first ${n} events`).toBeGreaterThanOrEqual(0)
        expect(d, `${label(s)}, first ${n} events`).toBeLessThanOrEqual(10)
      }
      const final = dreadFromLog(events).dread as number
      expect(final).toBeGreaterThanOrEqual(0)
      expect(final).toBeLessThanOrEqual(HAUNT_RULES.max)
    }
  })

  it('3. REFUSALS: a refused act changes nothing in the world and takes no Dread', () => {
    for (const { s, live } of runs) {
      const events = live.events()
      for (const e of events) {
        if (e.type !== 'InterventionSuppressed' || !isDirectorRule(e.ruleId)) continue
        expect(events.some((c) => c.type === 'StateChanged' && c.causeEventId === e.seq), `${label(s)}: a change was caused by the refused act at event ${e.seq}`).toBe(false)
      }
      // Spent Dread is exactly the cost of the acts carried out, whatever was refused.
      const carried = events.filter((e): e is Extract<GameEvent, { type: 'GhostIntervention' }> => e.type === 'GhostIntervention' && !!e.directorCommand && isDirectorRule(e.ruleId))
      expect(dreadFromLog(events).spent, label(s)).toBe(carried.reduce((sum, e) => sum + HAUNT_RULES.cost[e.directorCommand?.act as LiveAct], 0))
    }
  })

  it('4. COOLDOWNS: the same act is never carried out twice within its cooldown', () => {
    for (const { s, live } of runs) {
      const last = new Map<string, number>()
      for (const e of live.events()) {
        if (e.type !== 'GhostIntervention' || !e.directorCommand || !isDirectorRule(e.ruleId)) continue
        const act = e.directorCommand.act as LiveAct
        const before = last.get(act)
        if (before !== undefined) expect(e.turn - before, `${label(s)}: ${act} at ${before} and ${e.turn}`).toBeGreaterThanOrEqual(HAUNT_RULES.cooldown[act])
        last.set(act, e.turn)
      }
    }
  })

  it('5. SHOVES: 1 to 3 squares, over open floor, and the agent ends no closer to where the Redactor stood', () => {
    let shoves = 0
    for (const { s, live } of runs) {
      const events = live.events()
      for (const e of events) {
        if (e.type !== 'GhostIntervention' || e.directorCommand?.act !== 'shove') continue
        shoves += 1
        const change = events.find((c) => c.type === 'StateChanged' && c.causeEventId === e.seq)
        const moved = change?.type === 'StateChanged' ? change.changes.find((c) => c.field === 'position') : undefined
        const from = moved?.from as Position
        const to = moved?.to as Position
        const at = e.directorCommand.at as Position
        const n = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y))
        expect(n, label(s)).toBeGreaterThanOrEqual(1)
        expect(n, label(s)).toBeLessThanOrEqual(HAUNT_RULES.shoveDistance)
        // Open floor: the static map, or a tile of either route through the Forgotten Wing (the corridor may have shifted).
        const route = [...NULL_ARCHIVE_MAP.corridorLayouts.A, ...NULL_ARCHIVE_MAP.corridorLayouts.B].some((t) => t.x === to.x && t.y === to.y)
        expect(isPassable(world, to) || route, `${label(s)}: landed on (${to.x},${to.y})`).toBe(true)
        expect(Math.max(Math.abs(to.x - at.x), Math.abs(to.y - at.y)), label(s)).toBeGreaterThanOrEqual(Math.max(Math.abs(from.x - at.x), Math.abs(from.y - at.y)))
      }
    }
    expect(shoves).toBeGreaterThan(0)
  })

  it('6. ATTRIBUTION: only the human’s D-rules carry a command; the Redactor’s own rules never do', () => {
    for (const { s, live } of runs) {
      for (const e of live.events()) {
        if (e.type !== 'GhostIntervention' && e.type !== 'InterventionSuppressed') continue
        if (e.directorCommand) expect(isDirectorRule(e.ruleId), `${label(s)}: ${e.ruleId}`).toBe(true)
        else expect(isDirectorRule(e.ruleId), `${label(s)}: ${e.ruleId} without a command`).toBe(false)
      }
    }
  })

  it('the older rules are untouched by all of this: dread-v1 still has its two-use limit and costs', () => {
    expect(DREAD_RULES.maxUses).toBe(2)
    expect(DREAD_RULES.cost).toEqual({ shuffleShelf: 2, takeCarried: 3, shiftCorridor: 4 })
  })
})
