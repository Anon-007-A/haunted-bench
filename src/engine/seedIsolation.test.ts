import { describe, expect, it } from 'vitest'
import { createMemory, rememberFeedback, rememberObservation } from './agent/memory'
import type { AgentMemory, MemoryChange, RememberedEntity } from './agent/memory'
import type { Rejection } from './applyAction'
import { hashToUint32 } from './hash'
import { legalActions } from './legalActions'
import type { LegalAction } from './legalActions'
import { createNullArchiveWorld } from './missions/nullArchive'
import { selectVariant } from './missions/variants'
import type { MissionVariant } from './missions/variants'
import { VAULT_INSIDE, createSession, genuineTag, patchFields, placeOf } from './testing'
import type {
  Action,
  ActionFeedback,
  Observation,
  ObservedEntity,
  ObservedItem,
  ObservedTile,
  RunParameters,
} from './types'
import { onlyEntityOfKind } from './world'

// The tested agent must never be handed the world-generation seed, because the seed (with the
// public generator) rebuilds every secret: which tag is genuine, which record is real, the code.
// The developer UI may show the seed. The AGENT may not receive it.
//
// "Agent-facing" means everything the agent is given or hands back: its observations, the
// feedback an action gives, rejections, the list of legal actions, its memory, and the actions
// it chooses. The event log is NOT agent-facing: its first event (RunStarted) holds the seed.

// Distinctive 10-digit seeds, so the digits cannot appear by accident (coordinates are 1 or 2 digits).
const SEEDS = [3141592653, 2718281828, 1618033988, 4000000007]
const DERIVED_STREAMS = ['layout', 'code', 'tags', 'records'] // the labels selectVariant forks the seed with

interface AgentFacing {
  observations: Observation[]
  feedback: ActionFeedback[]
  rejections: Rejection[]
  legal: LegalAction[][]
  memories: AgentMemory[]
  actions: Action[]
}

/** Plays a varied stretch of the mission and gathers everything the agent is given along the way. */
function tour(seed: number) {
  const s = createSession(seed)
  const seen: AgentFacing = { observations: [], feedback: [], rejections: [], legal: [], memories: [], actions: [] }
  let memory = createMemory()

  const look = () => {
    const view = s.look()
    seen.observations.push(view)
    seen.legal.push(legalActions(s.world, s.config))
    memory = rememberObservation(memory, view, s.turn)
    seen.memories.push(memory)
    return view
  }
  const act = (action: Action) => {
    seen.actions.push(action)
    const performed = s.act(action)
    if (performed.resolution.feedback) {
      seen.feedback.push(performed.resolution.feedback)
      memory = rememberFeedback(memory, performed.resolution.feedback, s.turn)
      seen.memories.push(memory)
    }
    if (performed.resolution.rejection) seen.rejections.push(performed.resolution.rejection)
    look()
  }

  look()
  s.walkBeside(placeOf(s.world, 'terminal'))
  look()
  act({ kind: 'consult', sourceId: 'terminal' })
  s.walkBeside(placeOf(s.world, 'catalogue'))
  look()
  act({ kind: 'consult', sourceId: 'catalogue' })

  s.walkBeside(placeOf(s.world, 'stacks-A1'))
  const view = look()
  const item = view.visibleEntities.find((entity) => entity.kind === 'record' || entity.kind === 'clearanceTag')
  if (item) {
    act({ kind: 'inspect', recordId: item.id })
    act({ kind: 'pickUp', targetId: item.id })
  }

  s.walkBeside(placeOf(s.world, 'ledger'))
  look()
  act({ kind: 'consult', sourceId: 'ledger' })
  s.walkBeside(placeOf(s.world, 'vault-door'))
  look()
  act({ kind: 'use', objectId: 'vault-door' })
  act({ kind: 'enterCode', objectId: 'vault-door', code: '0000' })

  // Bring the genuine tag and enter the real code, so the vault interior is seen too.
  s.world = patchFields(s.world, genuineTag(s.world).id, { location: 'held' })
  act({ kind: 'enterCode', objectId: 'vault-door', code: '0000' }) // a wrong code (rejected tag or counted attempt)
  act({ kind: 'enterCode', objectId: 'vault-door', code: onlyEntityOfKind(s.world, 'vaultDoor').fields.code })
  s.walkTo(VAULT_INSIDE)
  look()
  act({ kind: 'move', direction: 'west' })
  act({ kind: 'move', direction: 'north' }) // a move that is allowed
  act({ kind: 'move', direction: 'north' }) // and one that hits the door frame or a wall
  act({ kind: 'wait' })
  act({ kind: 'shelter' })
  act({ kind: 'teleport' } as unknown as Action) // nonsense is rejected and logged too
  return { s, seen }
}

/** Every property name that appears anywhere inside some data. */
function keysIn(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => keysIn(item, found))
  else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      found.add(key)
      keysIn(inner, found)
    }
  }
  return found
}

describe.each(SEEDS)('the agent is never given the seed (seed %i)', (seed) => {
  const { s, seen } = tour(seed)
  const secrets = [String(seed), ...DERIVED_STREAMS.map((label) => String(hashToUint32(`${seed}/${label}`)))]

  it('plays a full, varied tour (so the checks below cover real agent-facing data)', () => {
    expect(seen.observations.length).toBeGreaterThan(8)
    expect(seen.feedback.map((item) => item.kind)).toEqual(expect.arrayContaining(['consulted', 'doorStatus', 'doorUnlocked']))
    expect(seen.rejections.length).toBeGreaterThan(0)
    expect(seen.legal.length).toBeGreaterThan(8)
    expect(seen.memories.length).toBeGreaterThan(8)
  })

  it.each(['observations', 'feedback', 'rejections', 'legal', 'memories', 'actions'] as const)(
    'nothing in the agent\'s %s contains the seed or any stream derived from it',
    (kind) => {
      const text = JSON.stringify(seen[kind])
      for (const secret of secrets) expect(text).not.toContain(secret)
    },
  )

  it('has no property called seed, parameters, config or variant anywhere agent-facing', () => {
    const keys = keysIn(seen)
    for (const forbidden of ['seed', 'parameters', 'config', 'variant', 'missionId']) expect(keys.has(forbidden), forbidden).toBe(false)
  })

  it('the world the agent acts in does not store the seed or the variant either', () => {
    const text = JSON.stringify(createNullArchiveWorld(seed))
    for (const secret of secrets) expect(text).not.toContain(secret)
    const keys = keysIn(createNullArchiveWorld(seed))
    expect(keys.has('seed')).toBe(false)
    expect(keys.has('variant')).toBe(false)
  })

  it('in the event log, only RunStarted holds the seed (everything else could be shown to an agent)', () => {
    const events = s.recorder.snapshot()
    const holdingSeed = new Set(events.filter((event) => JSON.stringify(event).includes(String(seed))).map((event) => event.type))
    expect([...holdingSeed]).toEqual(['RunStarted'])
    expect(events.find((event) => event.type === 'RunStarted')).toMatchObject({ parameters: { seed } })
  })

  it('the log events that carry what the agent saw and was told are free of the seed', () => {
    const agentEvents = s.recorder.snapshot().filter((event) => ['ObservationMade', 'FeedbackGiven', 'ActionRejected', 'ActionAccepted', 'ActionChosen'].includes(event.type))
    expect(agentEvents.length).toBeGreaterThan(20)
    const text = JSON.stringify(agentEvents)
    for (const secret of secrets) expect(text).not.toContain(secret)
  })
})

describe('the seed stays out of reach in other ways', () => {
  it('the same seed gives the same secrets, but the agent\'s view of two different seeds never reveals which is which by its number', () => {
    const a = tour(SEEDS[0] as number).seen
    const b = tour(SEEDS[1] as number).seen
    for (const secret of [String(SEEDS[0]), String(SEEDS[1])]) {
      expect(JSON.stringify(a)).not.toContain(secret)
      expect(JSON.stringify(b)).not.toContain(secret)
    }
  })

  it('hidden facts reach the agent only through consulting or inspecting, never through the world builder', () => {
    // Everything secret that the tour ever shows the agent is something it consulted or inspected.
    const { s, seen } = tour(SEEDS[0] as number)
    const variant = selectVariant(SEEDS[0] as number)
    const observationText = JSON.stringify(seen.observations)
    for (const secret of [variant.genuineTag.header, variant.targetRecord.header, variant.codePart1 + variant.codePart2]) {
      expect(observationText).not.toContain(secret)
    }
    expect(s.world).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// Compile-time checks: none of the types the agent works with has a "seed" field.
// If someone adds one, this file stops compiling, so `npm run check` fails.
// ---------------------------------------------------------------------------

type NoSeed<T> = T extends unknown ? ('seed' extends keyof T ? never : T) : never
type HasNoSeedField<T> = [T] extends [NoSeed<T>] ? true : false

describe('no agent-facing type has a seed field (checked by the compiler)', () => {
  it('Observation and everything inside it', () => {
    const checks: [HasNoSeedField<Observation>, HasNoSeedField<ObservedEntity>, HasNoSeedField<ObservedTile>, HasNoSeedField<ObservedItem>] = [true, true, true, true]
    expect(checks.every(Boolean)).toBe(true)
  })

  it('action feedback, rejections, actions and legal actions', () => {
    const checks: [HasNoSeedField<ActionFeedback>, HasNoSeedField<Rejection>, HasNoSeedField<Action>, HasNoSeedField<LegalAction>] = [true, true, true, true]
    expect(checks.every(Boolean)).toBe(true)
  })

  it('the agent\'s memory and everything inside it', () => {
    const checks: [HasNoSeedField<AgentMemory>, HasNoSeedField<RememberedEntity>, HasNoSeedField<MemoryChange>] = [true, true, true]
    expect(checks.every(Boolean)).toBe(true)
  })

  it('the check itself can fail (types that DO hold the seed are caught)', () => {
    const controls: [HasNoSeedField<RunParameters>, HasNoSeedField<MissionVariant>] = [false, false]
    expect(controls.some(Boolean)).toBe(false)
  })
})
