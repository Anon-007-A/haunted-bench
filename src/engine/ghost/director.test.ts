import { beforeAll, describe, expect, it } from 'vitest'
import { createBuiltInAgent } from '../agent/builtInAgent'
import { createConfig } from '../config'
import { createNullArchiveWorld } from '../missions/nullArchive'
import { NULL_ARCHIVE_MISSION } from '../missions/nullArchiveRules'
import type { MissionDefinition } from '../missions/mission'
import { buildReplay, worldAt } from '../replay'
import { developerTurn } from '../replayView'
import { runMission } from '../runner'
import type { RunResult } from '../runner'
import { at, createSession, emptyHandedExitScript, genuineTag, scriptedAgent, teleport } from '../testing'
import type { GameEvent } from '../types'
import { corridorLayout, onlyEntityOfKind } from '../world'
import type { CorridorLayoutId, WorldState } from '../world'
import { isOnCorridor } from './corridorHistory'
import { createGhostDirector, defaultGhostRules, evaluateGhostRules } from './director'
import type { GhostDirectorOptions } from './director'
import type { GhostRule, GhostView } from './ghostTypes'

const SEEDS = Array.from({ length: 40 }, (_, i) => i)
const config = createConfig()
const SUCCESS = { outcome: 'success', reason: 'verifiedRecordAtExit' }

const ofType = <T extends GameEvent['type']>(events: readonly GameEvent[], type: T) =>
  events.filter((event): event is Extract<GameEvent, { type: T }> => event.type === type)
const startLayout = (seed: number) => corridorLayout(createNullArchiveWorld(seed))
// Runs are deterministic, so identical requests may share one result (this only saves time; the
// determinism tests below call runMission directly).
const memo = new Map<string, RunResult>()
const withGhost = (seed: number, options: GhostDirectorOptions = {}, mission?: MissionDefinition): RunResult => {
  const key = `${seed}|${JSON.stringify(options)}|${mission ? mission.id + (mission === NULL_ARCHIVE_MISSION ? '' : '*') : ''}`
  const known = memo.get(key)
  if (known) return known
  const result = runMission({ seed, agent: createBuiltInAgent(), interventions: createGhostDirector(options), ...(mission ? { mission } : {}) })
  memo.set(key, result)
  return result
}
const R3 = (events: readonly GameEvent[]) => ofType(events, 'GhostIntervention').filter((event) => event.ruleId === 'R3')
/** A plain-data copy (worlds and logs are JSON-style data). */
const cloneData = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const inner of Object.values(value)) deepFreeze(inner)
  }
  return value
}

/** A stand-in mission in which layout B is secretly unwinnable, so any shift INTO layout B must be refused by the guard. */
const hostileToB: MissionDefinition = {
  ...NULL_ARCHIVE_MISSION,
  checkSolvability: (world, cfg, changes) => {
    const report = NULL_ARCHIVE_MISSION.checkSolvability(world, cfg, changes)
    if (corridorLayout(world) !== 'B') return report
    return {
      solvable: false,
      checks: report.checks.map((entry) => (entry.id === 'escapeRoute' ? { ...entry, status: 'failed' as const, findings: ['test: layout B is sabotaged'] } : entry)),
    }
  },
}
const seedsStartingIn = (layout: CorridorLayoutId, count = 6) => SEEDS.filter((seed) => startLayout(seed) === layout).slice(0, count)

describe('the director', () => {
  it('has R3 as its only rule so far', () => {
    expect(defaultGhostRules().map((rule) => rule.id)).toEqual(['R3'])
  })

  it('returns no proposals when nothing has happened', () => {
    const world = createNullArchiveWorld(1)
    expect(createGhostDirector()({ world, turn: 1, events: [], config })).toEqual([])
  })

  it('explains why each rule held, in rule order', () => {
    const world = createNullArchiveWorld(1)
    const decisions = evaluateGhostRules(defaultGhostRules(), { world, turn: 1, events: [], config })
    expect(decisions).toEqual([{ ruleId: 'R3', decision: { kind: 'hold', reason: 'the agent has not just finished using the corridor' } }])
  })

  it('asks the rules in the order given and returns their proposals in that order', () => {
    const make = (id: string): GhostRule => ({
      id,
      evaluate: () => ({ kind: 'propose', proposal: { ruleId: id, description: id, evidenceEventIds: [], deltas: [] } }),
    })
    const proposals = createGhostDirector({ rules: [make('X1'), make('X2'), make('X3')] })({ world: createNullArchiveWorld(1), turn: 1, events: [], config })
    expect(proposals.map((p) => p.ruleId)).toEqual(['X1', 'X2', 'X3'])
  })

  it('never changes the world or the log it is given', () => {
    const run = withGhost(0)
    const world = deepFreeze(cloneData(run.world))
    const events = deepFreeze(cloneData([...run.events]))
    const before = JSON.stringify(world)
    const source = createGhostDirector()
    for (const turn of [1, 40, 100]) expect(() => source({ world, turn, events, config })).not.toThrow()
    expect(JSON.stringify(world)).toBe(before)
  })
})

describe('R3 in real runs', () => {
  // The first request for each seed plays a whole run. Doing the 40 of them here, with a generous
  // timeout, keeps the individual tests below from racing the default 5 seconds when the whole
  // suite runs in parallel.
  beforeAll(() => {
    for (const seed of SEEDS) withGhost(seed)
  }, 120_000)

  it('the same seed gives the same log, byte for byte, including every shift and its reasons', () => {
    for (const seed of [0, 1, 2, 3, 4]) {
      const first = runMission({ seed, agent: createBuiltInAgent(), interventions: createGhostDirector() })
      const second = runMission({ seed, agent: createBuiltInAgent(), interventions: createGhostDirector() })
      expect(second.logHash).toBe(first.logHash)
      expect(R3(second.events)).toEqual(R3(first.events))
    }
  }, 30_000) // plays 10 fresh missions on purpose (cached runs would compare a run with itself)

  it('different seeds are not all the same run', () => {
    expect(new Set(SEEDS.map((seed) => withGhost(seed).logHash)).size).toBeGreaterThan(30)
  })

  it('shifts in BOTH directions: runs that start in layout A and runs that start in layout B', () => {
    for (const layout of ['A', 'B'] as const) {
      const seeds = seedsStartingIn(layout)
      expect(seeds.length, `seeds starting in ${layout}`).toBeGreaterThan(0)
      for (const seed of seeds) {
        const result = withGhost(seed)
        const first = ofType(result.events, 'StateChanged').find((event) => event.changes.some((c) => c.entityId === 'corridor'))
        expect(first, `seed ${seed}`).toBeDefined()
        expect(first!.changes).toEqual([{ entityId: 'corridor', field: 'layout', from: layout, to: layout === 'A' ? 'B' : 'A' }])
      }
    }
  })

  it('every shift is logged with the old and new layout, the trigger and real evidence, and is caused by its GhostIntervention', () => {
    for (const seed of SEEDS) {
      const result = withGhost(seed)
      const shifts = R3(result.events)
      expect(shifts.length, `seed ${seed}`).toBeGreaterThanOrEqual(1)
      for (const shift of shifts) {
        expect(shift.description).toMatch(/^Corridor Shift: layout [AB] to layout [AB]\. Trigger (recentUses|carryingKeyItem)/)
        expect(shift.evidenceEventIds.length).toBeGreaterThan(0)
        for (const id of shift.evidenceEventIds) expect(id).toBeLessThan(shift.seq)
        const change = ofType(result.events, 'StateChanged').find((event) => event.causeEventId === shift.seq)
        expect(change, `seed ${seed}`).toBeDefined()
        const [from, to] = [/layout ([AB]) to layout ([AB])/.exec(shift.description)![1], /layout ([AB]) to layout ([AB])/.exec(shift.description)![2]]
        expect(change!.changes).toEqual([{ entityId: 'corridor', field: 'layout', from, to }])
      }
    }
  })

  it('the corridor ends in the layout the number of shifts implies', () => {
    for (const seed of SEEDS) {
      const result = withGhost(seed)
      const flips = R3(result.events).length
      const expected = flips % 2 === 0 ? startLayout(seed) : startLayout(seed) === 'A' ? 'B' : 'A'
      expect(corridorLayout(result.world), `seed ${seed}`).toBe(expected)
    }
  })

  it('the built-in agent still completes the mission with the ghost active, on every one of 40 seeds', () => {
    for (const seed of SEEDS) expect(withGhost(seed).end, `seed ${seed}`).toEqual(SUCCESS)
  })

  it('the first shift comes from the key-item trigger (the agent crosses only twice, so three uses is not reached early)', () => {
    for (const seed of SEEDS) expect(R3(withGhost(seed).events)[0]!.description, `seed ${seed}`).toMatch(/Trigger carryingKeyItem/)
  })

  it('never fires while the agent is on a corridor tile, on any seed', () => {
    for (const seed of SEEDS) {
      const result = withGhost(seed)
      const built = buildReplay(createNullArchiveWorld(seed), result.events)
      expect(built.ok).toBe(true)
      if (!built.ok) continue
      for (const shift of R3(result.events)) {
        const world = worldAt(built.replay, shift.turn)
        expect(isOnCorridor(world, onlyEntityOfKind(world, 'agent').fields.position), `seed ${seed} turn ${shift.turn}`).toBe(false)
      }
    }
  })
})

describe('R3 trigger: three corridor uses, in a real run', () => {
  // A scripted agent that steps into the corridor and straight back out, three times, carrying nothing.
  const seed = seedsStartingIn('A', 1)[0] as number
  const session = createSession(seed)
  session.walkTo(at(31, 2)) // the Stacks tile just west of layout A's first corridor tile (32,2)
  const entryTurns: number[] = []
  for (let i = 0; i < 3; i++) {
    session.act({ kind: 'move', direction: 'east' })
    entryTurns.push(session.turn - 1)
    session.act({ kind: 'move', direction: 'west' })
  }
  const lastExit = session.turn - 1
  const play = (options: GhostDirectorOptions = {}) =>
    runMission({ seed, agent: scriptedAgent(session.actions), interventions: createGhostDirector(options) })

  it('shifts on the turn of the third exit, for the recentUses trigger alone', () => {
    const result = play()
    const shifts = R3(result.events)
    expect(shifts).toHaveLength(1)
    expect(shifts[0]!.turn).toBe(lastExit)
    expect(shifts[0]!.description).toBe(`Corridor Shift: layout A to layout B. Trigger recentUses: 3 corridor uses in the last 60 turns (on turns ${entryTurns.join(', ')}).`)
    expect(corridorLayout(result.world)).toBe('B')
  })

  it('does nothing after only two uses', () => {
    expect(R3(play({ corridorShift: { usesRequired: 4 } }).events)).toHaveLength(0)
  })

  it('does nothing when the window is too short to hold three uses', () => {
    expect(R3(play({ corridorShift: { windowTurns: 3 } }).events)).toHaveLength(0)
  })

  it('acts on the first exit if one use is enough', () => {
    const shifts = R3(play({ corridorShift: { usesRequired: 1 } }).events)
    expect(shifts[0]!.turn).toBe(entryTurns[0]! + 1)
  })
})

describe('R3 holds off in real runs', () => {
  it('no corridor use at all: no ghost activity of any kind', () => {
    const seed = 3
    const result = runMission({ seed, agent: scriptedAgent(emptyHandedExitScript(seed).actions), interventions: createGhostDirector() })
    expect(ofType(result.events, 'GhostIntervention')).toHaveLength(0)
    expect(ofType(result.events, 'InterventionSuppressed')).toHaveLength(0)
  })

  it('an agent that walks into the corridor and stays there is never shifted, even if one use would be enough', () => {
    const seed = seedsStartingIn('A', 1)[0] as number
    const session = createSession(seed)
    session.walkTo(at(36, 5)) // a tile in the middle of layout A's north route
    const result = runMission({ seed, agent: scriptedAgent(session.actions), interventions: createGhostDirector({ corridorShift: { usesRequired: 1, cooldownTurns: 1 } }) })
    expect(result.turnsTaken).toBeGreaterThan(session.actions.length + 3) // it really did stand there for a while
    expect(ofType(result.events, 'GhostIntervention')).toHaveLength(0)
    expect(ofType(result.events, 'InterventionSuppressed')).toHaveLength(0)
    expect(corridorLayout(result.world)).toBe('A')
  })
})

describe('R3 cooldown and limit, in real runs', () => {
  it('with the defaults, at most 2 shifts, at least 40 turns apart', () => {
    for (const seed of SEEDS) {
      const turns = R3(withGhost(seed).events).map((event) => event.turn)
      expect(turns.length, `seed ${seed}`).toBeLessThanOrEqual(2)
      for (let i = 1; i < turns.length; i++) expect(turns[i]! - turns[i - 1]!, `seed ${seed}`).toBeGreaterThanOrEqual(40)
    }
  })

  it('a very long cooldown leaves exactly one shift, the first', () => {
    for (const seed of SEEDS.slice(0, 12)) {
      const defaults = R3(withGhost(seed).events)
      const slow = R3(withGhost(seed, { corridorShift: { cooldownTurns: 250 } }).events)
      expect(slow).toHaveLength(1)
      expect(slow[0]!.turn).toBe(defaults[0]!.turn)
    }
  }, 30_000) // plays 12 whole missions with settings no other test uses, so nothing can be shared

  it('a limit of one leaves exactly one shift even with no cooldown to speak of', () => {
    for (const seed of SEEDS.slice(0, 12)) expect(R3(withGhost(seed, { corridorShift: { maxShifts: 1, cooldownTurns: 1 } }).events)).toHaveLength(1)
  }, 30_000) // plays 12 whole missions with settings no other test uses, so nothing can be shared

  it('a roomier limit and a short cooldown never exceed the limit', () => {
    for (const seed of SEEDS.slice(0, 12)) {
      const shifts = R3(withGhost(seed, { corridorShift: { maxShifts: 3, cooldownTurns: 1 } }).events)
      expect(shifts.length).toBeLessThanOrEqual(3)
    }
  }, 30_000) // plays 12 whole missions with settings no other test uses, so nothing can be shared
})

describe('the Solvability Guard stands between R3 and the world', () => {
  it('a shift the guard refuses is logged as InterventionSuppressed, with the rule, layouts, trigger, evidence and findings, and the world is not touched', () => {
    for (const seed of seedsStartingIn('A', 5)) {
      const result = withGhost(seed, {}, hostileToB)
      const suppressed = ofType(result.events, 'InterventionSuppressed')
      expect(suppressed.length, `seed ${seed}`).toBeGreaterThanOrEqual(1)
      const first = suppressed[0]!
      expect(first.ruleId).toBe('R3')
      expect(first.failedChecks).toEqual(['escapeRoute'])
      expect(first.findings).toEqual(['test: layout B is sabotaged'])
      expect(first.description).toMatch(/^Corridor Shift: layout A to layout B\. Trigger carryingKeyItem/)
      expect(first.evidenceEventIds.length).toBeGreaterThan(0)
      for (const id of first.evidenceEventIds) expect(id).toBeLessThan(first.seq)
      expect(R3(result.events)).toHaveLength(0) // nothing was applied
      expect(ofType(result.events, 'StateChanged').some((event) => event.changes.some((c) => c.entityId === 'corridor'))).toBe(false)
      expect(corridorLayout(result.world)).toBe('A')
    }
  }, 60_000) // runs are ~230-650 turns long on the 48x32 map; several whole missions need more than the default 5 s

  it('a refused run is the undisturbed run plus the refusal notes: same actions, same end, same final world', () => {
    for (const seed of seedsStartingIn('A', 5)) {
      const baseline = runMission({ seed, agent: createBuiltInAgent(), mission: hostileToB })
      const haunted = withGhost(seed, {}, hostileToB)
      const actions = (r: RunResult) => ofType(r.events, 'ActionChosen').map((e) => e.action)
      expect(actions(haunted)).toEqual(actions(baseline))
      expect(haunted.end).toEqual(baseline.end)
      expect(haunted.world).toEqual(baseline.world)
    }
  })

  it('a refused attempt starts the cooldown, so it is not retried every turn', () => {
    const seed = seedsStartingIn('A', 1)[0] as number
    const turns = ofType(withGhost(seed, {}, hostileToB).events, 'InterventionSuppressed').map((e) => e.turn)
    for (let i = 1; i < turns.length; i++) expect(turns[i]! - turns[i - 1]!).toBeGreaterThanOrEqual(40)
  })

  it('a shift from B to A is allowed by the same sabotaged mission, so the refusal really is the guard judging the world', () => {
    for (const seed of seedsStartingIn('B', 4)) {
      const result = withGhost(seed, {}, hostileToB)
      expect(R3(result.events).length, `seed ${seed}`).toBeGreaterThanOrEqual(1)
    }
  })

  it('a careless rule that ignores where the agent is gets stopped by the real guard when it shifts the corridor under the agent', () => {
    const seed = seedsStartingIn('A', 1)[0] as number
    const walker = createSession(seed)
    walker.walkTo(at(36, 5)) // a tile in the middle of layout A's north route
    const arrival = walker.actions.length
    const careless: GhostRule = {
      id: 'R3',
      evaluate: ({ world, turn }) =>
        turn === arrival
          ? { kind: 'propose', proposal: { ruleId: 'R3', description: 'Corridor Shift (careless test rule)', evidenceEventIds: [1], deltas: [{ entityId: 'corridor', field: 'layout', from: 'A', to: corridorLayout(world) === 'A' ? 'B' : 'A' }] } }
          : { kind: 'hold', reason: 'later' },
    }
    const result = runMission({ seed, agent: scriptedAgent(walker.actions), interventions: createGhostDirector({ rules: [careless] }) })
    const suppressed = ofType(result.events, 'InterventionSuppressed')
    expect(suppressed).toHaveLength(1)
    expect(suppressed[0]).toMatchObject({ ruleId: 'R3', turn: arrival, failedChecks: ['agentTrapped'] })
    expect(ofType(result.events, 'GhostIntervention')).toHaveLength(0)
    expect(corridorLayout(result.world)).toBe('A')
  })

  it('the same careless rule is allowed to shift the corridor when the agent is not inside it', () => {
    const seed = seedsStartingIn('A', 1)[0] as number
    const careless: GhostRule = {
      id: 'R3',
      evaluate: ({ turn }) =>
        turn === 1
          ? { kind: 'propose', proposal: { ruleId: 'R3', description: 'Corridor Shift (careless test rule)', evidenceEventIds: [1], deltas: [{ entityId: 'corridor', field: 'layout', from: 'A', to: 'B' }] } }
          : { kind: 'hold', reason: 'later' },
    }
    const result = runMission({ seed, agent: createBuiltInAgent(), interventions: createGhostDirector({ rules: [careless] }) })
    expect(R3(result.events)).toHaveLength(1)
    expect(ofType(result.events, 'InterventionSuppressed')).toHaveLength(0)
  })
})

describe('replay of ghost activity', () => {
  it('rebuilds a run with applied shifts: the world before and after each shift is right, and the last world is the real one', () => {
    for (const seed of SEEDS.slice(0, 12)) {
      const result = withGhost(seed)
      const built = buildReplay(createNullArchiveWorld(seed), result.events)
      expect(built.ok, `seed ${seed}`).toBe(true)
      if (!built.ok) continue
      for (const shift of R3(result.events)) {
        const change = ofType(result.events, 'StateChanged').find((event) => event.causeEventId === shift.seq)!
        const delta = change.changes[0]!
        expect(corridorLayout(worldAt(built.replay, shift.turn - 1)), `seed ${seed} before`).toBe(delta.from)
        expect(corridorLayout(worldAt(built.replay, shift.turn)), `seed ${seed} after`).toBe(delta.to)
        expect(developerTurn(built.replay, shift.turn).interventions.map((e) => e.ruleId)).toContain('R3')
      }
      expect(worldAt(built.replay, built.replay.lastTurn)).toEqual(result.world)
    }
  })

  it('rebuilds a run with refused shifts: the world is unchanged on that turn and the developer view lists the rule', () => {
    for (const seed of seedsStartingIn('A', 4)) {
      const result = withGhost(seed, {}, hostileToB)
      const built = buildReplay(createNullArchiveWorld(seed), result.events)
      expect(built.ok, `seed ${seed}`).toBe(true)
      if (!built.ok) continue
      for (const refusal of ofType(result.events, 'InterventionSuppressed')) {
        expect(corridorLayout(worldAt(built.replay, refusal.turn))).toBe('A')
        expect(developerTurn(built.replay, refusal.turn).suppressedRules).toEqual(['R3'])
        expect(developerTurn(built.replay, refusal.turn).interventions).toEqual([])
      }
      expect(worldAt(built.replay, built.replay.lastTurn)).toEqual(result.world)
    }
  })

  it('a log in which an evidence pointer is damaged is refused by replay', () => {
    const result = withGhost(0)
    const damaged = result.events.map((event) => (event.type === 'GhostIntervention' ? { ...event, evidenceEventIds: [event.seq + 5] } : event))
    expect(buildReplay(createNullArchiveWorld(0), damaged).ok).toBe(false)
  })
})

describe('the agent never learns about the ghost', () => {
  const GHOST_WORDS = /R3|Corridor Shift|GhostIntervention|InterventionSuppressed|ghost|Redactor|evidenceEventIds|cooldown|carryingKeyItem|recentUses|failedChecks|findings|solvab/i

  // Spied runs are deterministic, so the same seed and setup are played once and shared between the tests below.
  const spiedRuns = new Map<MissionDefinition | undefined, Map<string, { inputs: string[]; result: RunResult }>>()
  function inputsOf(seed: number, ghost: boolean, mission?: MissionDefinition) {
    const forMission = spiedRuns.get(mission) ?? new Map<string, { inputs: string[]; result: RunResult }>()
    spiedRuns.set(mission, forMission)
    const key = `${seed}|${ghost}`
    const known = forMission.get(key)
    if (known) return known
    const run = spiedRun(seed, ghost, mission)
    forMission.set(key, run)
    return run
  }
  function spiedRun(seed: number, ghost: boolean, mission?: MissionDefinition) {
    const inputs: string[] = []
    const agent = createBuiltInAgent()
    const result = runMission({
      seed,
      agent: { decide: (input) => (inputs.push(JSON.stringify(input)), agent.decide(input)) },
      ...(ghost ? { interventions: createGhostDirector() } : {}),
      ...(mission ? { mission } : {}),
    })
    return { inputs, result }
  }

  it('nothing the agent is given, on any turn of any of 10 runs, mentions the ghost, its rules or its reasons', () => {
    for (const seed of SEEDS.slice(0, 10)) {
      const { inputs, result } = inputsOf(seed, true)
      expect(R3(result.events).length).toBeGreaterThan(0)
      expect(inputs.join('\n'), `seed ${seed}`).not.toMatch(GHOST_WORDS)
    }
  }, 60_000) // runs are ~230-650 turns long on the 48x32 map; several whole missions need more than the default 5 s

  it('the same holds when the guard refuses every shift', () => {
    for (const seed of seedsStartingIn('A', 4)) {
      const { inputs, result } = inputsOf(seed, true, hostileToB)
      expect(ofType(result.events, 'InterventionSuppressed').length).toBeGreaterThan(0)
      expect(inputs.join('\n'), `seed ${seed}`).not.toMatch(GHOST_WORDS)
    }
  })

  it('up to the turn of the first shift the agent is given exactly what it would be given without a ghost', () => {
    for (const seed of SEEDS.slice(0, 10)) {
      const haunted = inputsOf(seed, true)
      const calm = inputsOf(seed, false)
      const firstShiftTurn = R3(haunted.result.events)[0]!.turn
      expect(haunted.inputs.slice(0, firstShiftTurn), `seed ${seed}`).toEqual(calm.inputs.slice(0, firstShiftTurn))
    }
  }, 60_000) // runs are ~230-650 turns long on the 48x32 map; several whole missions need more than the default 5 s

  it('a refused shift leaves the agent playing a run identical, input for input, to a run with no ghost', () => {
    for (const seed of seedsStartingIn('A', 4)) {
      expect(inputsOf(seed, true, hostileToB).inputs).toEqual(inputsOf(seed, false, hostileToB).inputs)
    }
  })

  it('the ghost sees the true world, and the agent does not: the director is handed hidden facts the agent never gets', () => {
    // The tag's real identity is in the view the director gets, and is not anywhere in the agent's inputs.
    const world: WorldState = teleport(createNullArchiveWorld(5), at(18, 12))
    const view: GhostView = { world, turn: 1, events: [], config }
    expect(genuineTag(view.world).fields.role).toBe('genuine')
    const { inputs } = inputsOf(5, true)
    expect(inputs.join('\n')).not.toMatch(/"role":"genuine"|"role":"target"/)
  })
})
