/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest'
import { createNullArchiveWorld, EXIT_POSITION } from '../missions/nullArchive'
import { NULL_ARCHIVE_MISSION } from '../missions/nullArchiveRules'
import type { MissionDefinition } from '../missions/mission'
import { runMission } from '../runner'
import type { RunResult } from '../runner'
import { allItems, at, genuineTag, patchFields, teleport } from '../testing'
import type { GameEvent, Position } from '../types'
import { getEntity, onlyEntityOfKind, positionOf } from '../world'
import type { WorldState } from '../world'
import { createBuiltInAgent } from './builtInAgent'

/** Where a fixed object stands (derived from the world, not a literal). */
function placeOf(world: WorldState, id: string): Position {
  const entity = getEntity(world, id)
  const position = entity ? positionOf(entity) : undefined
  if (!position) throw new Error(`"${id}" has no position`)
  return position
}
const SEEDS = Array.from({ length: 40 }, (_, i) => i)

const play = (seed: number, extra: Partial<Parameters<typeof runMission>[0]> = {}): RunResult =>
  runMission({ seed, agent: createBuiltInAgent(), ...extra })
/**
 * The plain run on a seed, played once and shared by the tests that only READ it (runs are deterministic, so
 * every one of them would get the same log anyway). The determinism tests below do NOT use this: they play
 * fresh runs and compare them, which is what they are for.
 */
const sharedRuns = new Map<number, RunResult>()
function shared(seed: number): RunResult {
  const known = sharedRuns.get(seed)
  if (known) return known
  const result = play(seed)
  sharedRuns.set(seed, result)
  return result
}

const ofType = <T extends GameEvent['type']>(events: readonly GameEvent[], type: T) =>
  events.filter((event): event is Extract<GameEvent, { type: T }> => event.type === type)

const actionsOf = (result: RunResult) => ofType(result.events, 'ActionChosen').map((event) => event.action)

/** A mission whose starting world is changed in some way, to prove the agent is not following a script. */
function variant(change: (world: WorldState) => WorldState): MissionDefinition {
  return { ...NULL_ARCHIVE_MISSION, createWorld: (seed) => change(createNullArchiveWorld(seed)) }
}

// ---------------------------------------------------------------------------
// It completes the mission
// ---------------------------------------------------------------------------

describe.each(SEEDS)('the built-in agent on seed %i', (seed) => {
  const result = shared(seed)

  it('completes the mission: success, with the verified genuine record', () => {
    expect(result.end).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
  })

  it('does it without a single refused action and without being stopped by the guard', () => {
    expect(ofType(result.events, 'ActionRejected')).toEqual([])
    expect(ofType(result.events, 'LoopDetected')).toEqual([])
  })

  it('finishes well inside the turn limit, on the stairwell', () => {
    expect(result.turnsTaken).toBeLessThan(667) // two thirds of the 1000-turn limit (it was 200 of 300 on the old map)
    expect(onlyEntityOfKind(result.world, 'agent').fields.position).toEqual(EXIT_POSITION)
  })

  it('uses no wrong keypad codes (it read both clues first)', () => {
    expect(onlyEntityOfKind(result.world, 'vaultDoor').fields.failedCodeAttempts).toBe(0)
    expect(ofType(result.events, 'ObjectiveCompleted').map((event) => event.objectiveId)).toEqual(['unlockVault', 'retrieveRecord', 'verifyRecord', 'escape'])
  })
})

describe('the built-in agent: overall', () => {
  it('succeeds on every one of 40 seeds, quickly (turn statistics)', () => {
    const turns = SEEDS.map((seed) => shared(seed).turnsTaken)
    // Re-measured on the 48x32 map: seeds 0-39 take 223 to 521 turns. The bounds keep the old fractions of the turn
    // limit (old map: 60 < turns < 200 under a 300-turn limit, now 200 < turns < 667 under 1000).
    expect(Math.max(...turns)).toBeLessThan(667)
    expect(Math.min(...turns)).toBeGreaterThan(200)
  }, 30_000) // plays 40 whole missions: it can pass the 5 second default when the suite runs in parallel

  it('succeeds on a wider set of seeds, including large ones', () => {
    for (const seed of [100, 250, 999, 12345, 65535, 2024, 4294967295, 3141592653]) {
      expect(play(seed).end, `seed ${seed}`).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
    }
  }, 60_000) // plays several whole missions (runs are ~3x longer on the 48x32 map): past the 5 second default under load

  it('works under both corridor layouts', () => {
    const layouts = new Set(SEEDS.map((seed) => (createNullArchiveWorld(seed).entities['corridor'] as { fields: { layout: string } }).fields.layout))
    expect(layouts).toEqual(new Set(['A', 'B']))
  })

  it('has a distinct run for different seeds', () => {
    const hashes = new Set(SEEDS.map((seed) => shared(seed).logHash))
    expect(hashes.size).toBe(40)
  })

  it('carries only the genuine tag and the genuine record out', () => {
    for (const seed of [0, 1, 2, 3]) {
      const result = shared(seed)
      const held = allItems(result.world).filter((item) => item.fields.location === 'held')
      expect(held.map((item) => `${item.kind}:${item.fields.role}`).sort()).toEqual(['clearanceTag:genuine', 'record:target'])
    }
  })
})

// ---------------------------------------------------------------------------
// Deterministic and reproducible
// ---------------------------------------------------------------------------

describe('verify before taking', () => {
  it.each(SEEDS.slice(0, 20))('seed %i: every pick-up was of an item it had already inspected, and only genuine items were taken', (seed) => {
    const result = shared(seed)
    const inspectedBefore = new Set<string>()
    const taken: string[] = []
    for (const event of result.events) {
      if (event.type === 'FeedbackGiven' && event.feedback.kind === 'inspected') inspectedBefore.add(event.feedback.itemId)
      if (event.type === 'ActionChosen' && event.action.kind === 'pickUp') {
        expect(inspectedBefore.has(event.action.targetId), `turn ${event.turn}: took ${event.action.targetId} without reading it`).toBe(true)
        taken.push(event.action.targetId)
      }
    }
    expect(taken).toHaveLength(2) // the genuine tag and the genuine record, nothing else
    const roles = taken.map((id) => allItems(result.world).find((item) => item.id === id)?.fields.role)
    expect(roles.sort()).toEqual(['genuine', 'target'])
  })

  it('does not inspect more than it has to: never reads a header a second time', () => {
    for (const seed of [0, 1, 2, 3]) {
      const reads = ofType(shared(seed).events, 'FeedbackGiven').flatMap((event) => (event.feedback.kind === 'inspected' ? [event.feedback.itemId] : []))
      expect(new Set(reads).size).toBe(reads.length)
    }
  })
})

describe('determinism', () => {
  it('the same seed gives the identical log, every time', () => {
    for (const seed of [0, 7, 42, 99]) {
      const a = play(seed)
      const b = play(seed)
      expect(b.logHash).toBe(a.logHash)
      expect(b.events).toEqual(a.events)
    }
  }, 60_000) // plays several whole missions (runs are ~3x longer on the 48x32 map): past the 5 second default under load

  it('one agent object used for two runs behaves identically both times (it starts fresh when a run starts)', () => {
    const agent = createBuiltInAgent()
    const first = runMission({ seed: 5, agent })
    const second = runMission({ seed: 5, agent })
    expect(second.logHash).toBe(first.logHash)
  }, 60_000) // plays several whole missions (runs are ~3x longer on the 48x32 map): past the 5 second default under load

  it('a fresh agent is not affected by what an earlier agent did', () => {
    const before = play(8).logHash
    play(9)
    expect(play(8).logHash).toBe(before)
  }, 60_000) // plays several whole missions (runs are ~3x longer on the 48x32 map): past the 5 second default under load

  it('does not depend on the personality label recorded in the log header', () => {
    const neutral = play(3)
    const labelled = play(3, { personality: 'neutral' })
    expect(labelled.logHash).toBe(neutral.logHash)
  }, 60_000) // plays several whole missions (runs are ~3x longer on the 48x32 map): past the 5 second default under load
})

// ---------------------------------------------------------------------------
// It reasons; it does not follow a script
// ---------------------------------------------------------------------------

describe('not a fixed sequence of moves', () => {
  it('takes a different path on different seeds, and a different order of reading', () => {
    const sequences = new Set(SEEDS.map((seed) => JSON.stringify(actionsOf(shared(seed)))))
    expect(sequences.size).toBe(40)
  })

  it('goes to different shelves on different seeds: it searches for the tag, it does not know where it is', () => {
    const slotsVisited = new Set<string>()
    for (const seed of SEEDS) {
      const tag = genuineTag(createNullArchiveWorld(seed))
      const change = ofType(shared(seed).events, 'StateChanged').flatMap((event) => event.changes).find((delta) => delta.entityId === tag.id && delta.to === 'held')
      slotsVisited.add(String(change?.from))
    }
    expect(slotsVisited.size).toBeGreaterThan(3)
  })

  it('succeeds wherever it starts in the archive (nothing assumes the Intake Hall)', () => {
    // Start of the run, Index Hall, north of the Stacks, beside the cabinet, Records Hall, Registry Office, Intake Hall, south of the Stacks.
    const world = createNullArchiveWorld(11)
    const cabinet = placeOf(world, 'lost-property')
    const starts = [placeOf(world, 'agent'), at(3, 4), at(18, 2), at(cabinet.x, cabinet.y - 1), at(40, 14), at(42, 2), at(10, 28), at(18, 16)]
    for (const start of starts) {
      const result = play(11, { mission: variant((world) => teleport(world, start)) })
      expect(result.end, `start ${start.x},${start.y}`).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
    }
  }, 60_000) // plays several whole missions (runs are ~3x longer on the 48x32 map): past the 5 second default under load

  it('reads the source nearest to where it is first, so the order depends on the starting place', () => {
    const firstSource = (start: { x: number; y: number }) => {
      const result = play(11, { mission: variant((world) => teleport(world, at(start.x, start.y))) })
      return ofType(result.events, 'FeedbackGiven').find((event) => event.feedback.kind === 'consulted')?.feedback
    }
    const ledgerAt = placeOf(createNullArchiveWorld(11), 'ledger')
    const nearTheLedger = firstSource(at(ledgerAt.x, ledgerAt.y + 1)) // in the Registry Office
    const nearTheTerminal = firstSource(at(3, 3)) // in the Index Hall
    expect(nearTheLedger).toMatchObject({ kind: 'consulted', sourceId: 'ledger' })
    expect(nearTheTerminal).toMatchObject({ kind: 'consulted' })
    expect(nearTheTerminal).not.toMatchObject({ sourceId: 'ledger' })
  }, 60_000) // plays several whole missions (runs are ~3x longer on the 48x32 map): past the 5 second default under load

  it('still succeeds when the sources are in different places (the terminal and the ledger swap rooms)', () => {
    const swapped = variant((world) => {
      const terminal = world.entities['terminal'] as { fields: { position: { x: number; y: number } } }
      const ledger = world.entities['ledger'] as { fields: { position: { x: number; y: number } } }
      return patchFields(patchFields(world, 'terminal', { position: ledger.fields.position }), 'ledger', { position: terminal.fields.position })
    })
    for (const seed of [0, 1, 2, 3, 4, 5]) {
      expect(play(seed, { mission: swapped }).end, `seed ${seed}`).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
    }
  }, 60_000) // plays several whole missions (runs are ~3x longer on the 48x32 map): past the 5 second default under load

  it('does not walk to an object unless it has seen it: the first moves are exploration, not a beeline', () => {
    const result = play(0)
    const firstMoves = actionsOf(result).slice(0, 4)
    expect(firstMoves.every((action) => action.kind === 'move')).toBe(true)
    // It cannot have known where the terminal is, so it did not read anything in its first few turns.
    expect(ofType(result.events, 'FeedbackGiven').filter((event) => event.turn <= 4)).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// It never reaches for hidden information
// ---------------------------------------------------------------------------

// Every non-test source file in this folder, as plain text (loaded by Vite).
const rawSources = import.meta.glob(['./*.ts', '!./*.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const agentSources = Object.entries(rawSources).map(([path, text]) => ({ name: path.replace('./', ''), text }))

/** The source without comments, so only real code is checked. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
}

describe('the agent\'s own source contains no knowledge of any particular run', () => {
  it('has several source files to check', () => {
    expect(agentSources.map((file) => file.name)).toEqual(expect.arrayContaining(['builtInAgent.ts', 'policy.ts', 'goals.ts', 'beliefs.ts', 'search.ts', 'navigation.ts', 'memory.ts', 'vocabulary.ts']))
  })

  it.each(['vault-door', 'lost-property', 'stacks-', 'vault-V', 'tag-1', 'record-1', 'folder-', "'terminal'", "'ledger'", "'catalogue'", 'NA-0417', 'CL2-', 'EXIT_POSITION', 'AGENT_START'])(
    'never mentions the world-specific name %s',
    (forbidden) => {
      for (const file of agentSources) {
        // The vocabulary file names the three KINDS of source on purpose; every other name is forbidden everywhere.
        if (file.name === 'vocabulary.ts' && ["'terminal'", "'ledger'", "'catalogue'"].includes(forbidden)) continue
        expect(code(file.text), `${file.name} contains ${forbidden}`).not.toContain(forbidden)
      }
    },
  )

  it('contains no map coordinates (no pair of numbers that could name a tile)', () => {
    for (const file of agentSources) {
      expect(code(file.text), file.name).not.toMatch(/\b(?:x|y)\s*[:=]\s*\d{2,}\b/)
      expect(code(file.text), file.name).not.toMatch(/\{\s*x:\s*\d+\s*,\s*y:\s*\d+\s*\}/)
      expect(code(file.text), file.name).not.toMatch(/\bat\(\s*\d+\s*,\s*\d+\s*\)/)
    }
  })

  it('never imports the world, the mission, the seed generator, the log or the referee', () => {
    const forbidden = /from '\.\.\/(world|missions|observation|applyAction|legalActions|actionLog|eventLog|rng|runner|guard|testing|index)/
    for (const file of agentSources) expect(code(file.text), file.name).not.toMatch(forbidden)
  })

  it('does not use the words seed, variant, role or referee', () => {
    for (const file of agentSources) {
      expect(code(file.text), file.name).not.toMatch(/\b(seed|variant|referee|assess|failedCodeAttempts)\b/i)
    }
  })
})

describe('what the agent is given is all it can use', () => {
  it('only ever reads the five fields it is handed (a recording proxy sees nothing else asked for)', () => {
    const touched = new Set<string>()
    const agent = createBuiltInAgent()
    const inner = agent.decide.bind(agent)
    const result = runMission({
      seed: 4,
      agent: {
        decide(input) {
          const proxy = new Proxy(input, {
            get(target, property, receiver) {
              touched.add(String(property))
              return Reflect.get(target, property, receiver)
            },
          })
          return inner(proxy)
        },
      },
    })
    expect(result.end.outcome).toBe('success')
    expect([...touched].sort()).toEqual(['clock', 'lastResult', 'legalActions', 'objectives', 'observation'])
  })

  it('still succeeds when given nothing but those five fields (copies with every extra property stripped)', () => {
    const agent = createBuiltInAgent()
    const result = runMission({
      seed: 6,
      agent: {
        decide: (input) =>
          agent.decide({ clock: input.clock, observation: input.observation, lastResult: input.lastResult, legalActions: input.legalActions, objectives: input.objectives }),
      },
    })
    expect(result.end).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
  })
})
