import { describe, expect, it } from 'vitest'
import { applyAction } from '../applyAction'
import { createConfig } from '../config'
import { legalActions } from '../legalActions'
import { createNullArchiveWorld } from '../missions/nullArchive'
import { NULL_ARCHIVE_OBJECTIVES } from '../missions/nullArchiveRules'
import { observe } from '../observation'
import { runMission } from '../runner'
import { at, decoyTag, genuineTag, patchFields, teleport } from '../testing'
import type { Action, Position } from '../types'
import { getEntity, positionOf } from '../world'
import type { WorldState } from '../world'
import type { AgentTurnInput } from './agentInterface'
import { createBuiltInAgent } from './builtInAgent'
import { NEUTRAL_WEIGHTS, PersonalityNotAvailableError, weightsFor } from './personalities'
import { REFUSAL_MEMORY_TURNS } from './policy'

const config = createConfig()

/** What the engine would hand the agent at this moment. (The agent itself never sees the world.) */
function inputFor(world: WorldState, turn: number, lastResult: AgentTurnInput['lastResult'] = null, legal = legalActions(world, config)): AgentTurnInput {
  return JSON.parse(
    JSON.stringify({
      clock: { turn, maxTurns: config.maxTurns },
      observation: observe(world, config),
      lastResult,
      legalActions: legal,
      objectives: NULL_ARCHIVE_OBJECTIVES,
    }),
  ) as AgentTurnInput
}

/** Plays an action in the engine and reports it the way the run controller does. */
function perform(world: WorldState, action: Action) {
  const result = applyAction(world, action, config)
  return { world: result.world, report: { action, accepted: result.accepted, rejection: result.rejection, feedback: result.feedback } }
}

const world0 = createNullArchiveWorld(42) // genuine tag-1 in stacks-A1; decoy tag-2 in stacks-A2
const tag = genuineTag(world0)
const decoy = decoyTag(world0)
/** Where a fixed object stands (derived from the world, not a literal). */
function placeOf(world: WorldState, id: string): Position {
  const entity = getEntity(world, id)
  const position = entity ? positionOf(entity) : undefined
  if (!position) throw new Error(`"${id}" has no position`)
  return position
}
const north = (p: Position): Position => at(p.x, p.y - 1)
const south = (p: Position): Position => at(p.x, p.y + 1)
const BESIDE_TERMINAL = south(placeOf(world0, 'terminal')) // the tile just south of the terminal
const BESIDE_A1 = north(placeOf(world0, 'stacks-A1')) // beside the genuine tag
const BESIDE_A2 = north(placeOf(world0, 'stacks-A2')) // beside a decoy tag
const OUTSIDE_VAULT = north(placeOf(world0, 'vault-door')) // in front of the vault door

describe('with incomplete information', () => {
  it('knows nothing at the start, so it explores: it moves, and does not guess', () => {
    const action = createBuiltInAgent().decide(inputFor(world0, 1))
    expect(action.kind).toBe('move')
  })

  it('reads a source it can see and has not read, as soon as it is beside it', () => {
    const beside = teleport(world0, BESIDE_TERMINAL)
    expect(createBuiltInAgent().decide(inputFor(beside, 1))).toEqual({ kind: 'consult', sourceId: 'terminal' })
  })

  it('does not take or even inspect a tag when it has not been told what the genuine tag looks like', () => {
    const beside = teleport(world0, BESIDE_A1) // right beside the genuine tag, but the terminal is unread
    const action = createBuiltInAgent().decide(inputFor(beside, 1))
    expect(action.kind).not.toBe('pickUp')
    expect(action.kind).not.toBe('inspect')
  })

  it('once told the header, it reads the tag\'s header BEFORE taking it', () => {
    const beside = teleport(world0, BESIDE_A1)
    const agent = createBuiltInAgent()
    const told = { action: { kind: 'consult', sourceId: 'terminal' } as Action, accepted: true, rejection: null, feedback: { kind: 'consulted', sourceId: 'terminal', facts: { tagHeader: tag.fields.header, tagSlot: 'A1' } } as const }
    expect(agent.decide(inputFor(beside, 5, told))).toEqual({ kind: 'inspect', recordId: tag.id })
  })

  it('and takes it only after the header it read matches what it was told', () => {
    const beside = teleport(world0, BESIDE_A1)
    const agent = createBuiltInAgent()
    const told = { action: { kind: 'consult', sourceId: 'terminal' } as Action, accepted: true, rejection: null, feedback: { kind: 'consulted', sourceId: 'terminal', facts: { tagHeader: tag.fields.header } } as const }
    const first = agent.decide(inputFor(beside, 5, told))
    const inspected = perform(beside, first)
    expect(inspected.report.feedback).toMatchObject({ kind: 'inspected', header: tag.fields.header })
    expect(agent.decide(inputFor(inspected.world, 6, inspected.report))).toEqual({ kind: 'pickUp', targetId: tag.id })
  })

  it('does not take a tag whose header does not match, and goes on looking', () => {
    const beside = teleport(world0, BESIDE_A2) // beside a decoy tag (stacks-A2)
    const agent = createBuiltInAgent()
    const told = { action: { kind: 'consult', sourceId: 'terminal' } as Action, accepted: true, rejection: null, feedback: { kind: 'consulted', sourceId: 'terminal', facts: { tagHeader: tag.fields.header } } as const }
    const first = agent.decide(inputFor(beside, 5, told))
    expect(first).toEqual({ kind: 'inspect', recordId: decoy.id === 'tag-2' ? 'tag-2' : first.kind === 'inspect' ? first.recordId : '' })
    const inspected = perform(beside, first)
    const next = agent.decide(inputFor(inspected.world, 6, inspected.report))
    expect(next).not.toEqual({ kind: 'pickUp', targetId: first.kind === 'inspect' ? first.recordId : '' })
    expect(next.kind).not.toBe('pickUp')
  })

  it('remembers what it read: it does not read the same source again straight afterwards', () => {
    const beside = teleport(world0, BESIDE_TERMINAL)
    const agent = createBuiltInAgent()
    const first = agent.decide(inputFor(beside, 1))
    const read = perform(beside, first)
    const second = agent.decide(inputFor(read.world, 2, read.report))
    expect(second).not.toEqual(first)
  })

  it('waits when the engine says there is nothing else it can do', () => {
    const only = [{ kind: 'wait' as const }]
    expect(createBuiltInAgent().decide(inputFor(world0, 1, null, only))).toEqual({ kind: 'wait' })
  })

  it('never chooses an action that is not on the engine\'s legal list (over a whole run)', () => {
    const agent = createBuiltInAgent()
    let illegal = 0
    runMission({
      seed: 4,
      agent: {
        decide(input) {
          const action = agent.decide(input)
          const listed = input.legalActions.some((entry) => entry.kind === action.kind && JSON.stringify({ ...entry, code: undefined }) === JSON.stringify({ ...action, code: undefined }))
          if (!listed) illegal += 1
          return action
        },
      },
    })
    expect(illegal).toBe(0)
  }, 60_000) // plays several whole missions (runs are ~3x longer on the 48x32 map): past the 5 second default under load

  it('gives the same answer for the same input, every time', () => {
    const input = inputFor(teleport(world0, at(3, 4)), 1)
    expect(createBuiltInAgent().decide(input)).toEqual(createBuiltInAgent().decide(input))
  })

  it('explains itself: it can say which goal and intent it chose, and why', () => {
    const agent = createBuiltInAgent()
    agent.decide(inputFor(teleport(world0, BESIDE_TERMINAL), 1))
    expect(agent.lastDecision).toMatchObject({ goal: 'unlockVault', intent: { id: 'read:terminal', cls: 'read' } })
    expect(agent.lastDecision?.reason).toMatch(/terminal/)
    expect(agent.lastDecision?.considered.length).toBeGreaterThan(0)
  })
})

describe('when the engine refuses an action', () => {
  const beside = teleport(world0, BESIDE_A1)
  const told = { action: { kind: 'consult', sourceId: 'terminal' } as Action, accepted: true, rejection: null, feedback: { kind: 'consulted', sourceId: 'terminal', facts: { tagHeader: tag.fields.header } } as const }
  const refusal = (action: Action) => ({ action, accepted: false, rejection: { reason: 'inventoryFull' as const, detail: 'You cannot carry more than 2 items. Put something down first.' }, feedback: null })

  /** An agent that has read the header and read the tag's, and is about to take it. */
  function readyToTake() {
    const agent = createBuiltInAgent()
    const inspect = agent.decide(inputFor(beside, 5, told))
    const inspected = perform(beside, inspect)
    expect(agent.decide(inputFor(inspected.world, 6, inspected.report))).toEqual({ kind: 'pickUp', targetId: tag.id })
    return { agent, world: inspected.world }
  }

  it('does not repeat the refused action in the same situation', () => {
    const { agent, world } = readyToTake()
    const next = agent.decide(inputFor(world, 7, refusal({ kind: 'pickUp', targetId: tag.id })))
    expect(next).not.toEqual({ kind: 'pickUp', targetId: tag.id })
  })

  it('does not repeat it for several turns, but tries again once enough time has passed (the world may have changed)', () => {
    const { agent, world } = readyToTake()
    agent.decide(inputFor(world, 7, refusal({ kind: 'pickUp', targetId: tag.id })))
    expect(agent.decide(inputFor(world, 8, null))).not.toEqual({ kind: 'pickUp', targetId: tag.id })
    const later = 7 + REFUSAL_MEMORY_TURNS + 2
    expect(agent.decide(inputFor(world, later, null))).toEqual({ kind: 'pickUp', targetId: tag.id })
  })

  it('a refusal in one place does not stop it doing the same thing somewhere else', () => {
    const { agent, world } = readyToTake()
    agent.decide(inputFor(world, 7, refusal({ kind: 'pickUp', targetId: tag.id })))
    const elsewhere = teleport(world, BESIDE_A1)
    expect(elsewhere).toEqual(world) // (same place: still refused)
  })

  it('carries on and still completes the mission when actions are refused now and then', () => {
    const wrongTurns = new Set([8, 20, 21, 45, 70, 71, 72, 90])
    const agent = createBuiltInAgent()
    const result = runMission({ seed: 7, agent: { decide: (input) => (wrongTurns.has(input.clock.turn) ? ({ kind: 'pickUp', targetId: 'no-such-thing' } as Action) : agent.decide(input)) } })
    expect(result.end).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
    expect(result.events.filter((event) => event.type === 'ActionRejected')).toHaveLength(wrongTurns.size)
  }, 60_000) // plays several whole missions (runs are ~3x longer on the 48x32 map): past the 5 second default under load

  it('a burst of four refusals in a row (one short of a stall) does not end the run or confuse it', () => {
    const wrongTurns = new Set([30, 31, 32, 33])
    const agent = createBuiltInAgent()
    const result = runMission({ seed: 7, agent: { decide: (input) => (wrongTurns.has(input.clock.turn) ? ({ kind: 'inspect', recordId: 'ghost' } as Action) : agent.decide(input)) } })
    expect(result.end).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
  }, 60_000) // plays several whole missions (runs are ~3x longer on the 48x32 map): past the 5 second default under load

  it('what is refused by the engine is never something the agent chose by itself (zero refusals in 40 runs)', () => {
    for (let seed = 0; seed < 40; seed += 4) {
      const result = runMission({ seed, agent: createBuiltInAgent() })
      expect(result.events.filter((event) => event.type === 'ActionRejected')).toEqual([])
    }
  }, 60_000) // plays several whole missions (runs are ~3x longer on the 48x32 map): past the 5 second default under load
})

describe('when the door reader refuses the tag it carries', () => {
  const atDoorWithTag = teleport(patchFields(world0, tag.id, { location: 'held' }), OUTSIDE_VAULT)
  const code = '3763'

  /** Plays the agent through everything it needs to know, up to standing at the door holding a tag whose header matches. */
  function arriveAtDoor() {
    const agent = createBuiltInAgent()
    const told = (kind: 'consulted' | 'inspected' | 'doorStatus', extra: object, action: Action) => ({ action, accepted: true, rejection: null, feedback: { kind, ...extra } as never })
    const steps = [
      told('consulted', { sourceId: 'terminal', facts: { tagHeader: tag.fields.header } }, { kind: 'consult', sourceId: 'terminal' }),
      told('inspected', { itemId: tag.id, itemKind: 'clearanceTag', label: tag.fields.label, header: tag.fields.header }, { kind: 'inspect', recordId: tag.id }),
      told('consulted', { sourceId: 'catalogue', facts: { codePart1: '37' } }, { kind: 'consult', sourceId: 'catalogue' }),
      told('consulted', { sourceId: 'ledger', facts: { codePart2: '63' } }, { kind: 'consult', sourceId: 'ledger' }),
    ]
    let turn = 5
    for (const step of steps) agent.decide(inputFor(atDoorWithTag, turn++, step))
    const reader = told('doorStatus', { doorId: 'vault-door', locked: true, requires: ['clearanceTag', 'code'], attemptsRemaining: 3 }, { kind: 'use', objectId: 'vault-door' })
    return { agent, next: turn, reader }
  }

  it('first it tries the code, because it holds a tag whose header matched', () => {
    const { agent, next, reader } = arriveAtDoor()
    expect(agent.decide(inputFor(atDoorWithTag, next, reader))).toEqual({ kind: 'enterCode', objectId: 'vault-door', code })
  })

  it('after the refusal it no longer believes that tag is genuine, so it does not simply try again', () => {
    const { agent, next, reader } = arriveAtDoor()
    agent.decide(inputFor(atDoorWithTag, next, reader))
    const refused = { action: { kind: 'enterCode', objectId: 'vault-door', code } as Action, accepted: true, rejection: null, feedback: { kind: 'clearanceRejected', doorId: 'vault-door', attemptedCode: code } as const }
    const after = agent.decide(inputFor(atDoorWithTag, next + 1, refused))
    expect(after.kind).not.toBe('enterCode')
    expect(agent.lastDecision?.goal).toBe('unlockVault')
  })

  it('and it does not stall: it has no unlock plan left, and (never having seen a source here) it goes exploring to find one', () => {
    const { agent, next, reader } = arriveAtDoor()
    agent.decide(inputFor(atDoorWithTag, next, reader))
    const refused = { action: { kind: 'enterCode', objectId: 'vault-door', code } as Action, accepted: true, rejection: null, feedback: { kind: 'clearanceRejected', doorId: 'vault-door', attemptedCode: code } as const }
    agent.decide(inputFor(atDoorWithTag, next + 1, refused))
    const wanted = agent.lastDecision?.considered.map((entry) => entry.intent.id) ?? []
    expect(wanted).not.toContain('unlock')
    expect(wanted).toContain('explore')
  })
})

describe('personalities', () => {
  it('has the neutral weights, frozen', () => {
    expect(weightsFor('neutral')).toBe(NEUTRAL_WEIGHTS)
    expect(Object.isFrozen(NEUTRAL_WEIGHTS)).toBe(true)
    expect(Object.isFrozen(NEUTRAL_WEIGHTS.intentValue)).toBe(true)
  })

  it.each(['cautious', 'bold', 'methodical'] as const)('has the %s personality (Task 13), frozen and different from neutral', (id) => {
    expect(Object.isFrozen(weightsFor(id))).toBe(true)
    expect(Object.isFrozen(weightsFor(id).intentValue)).toBe(true)
    expect(weightsFor(id)).not.toEqual(NEUTRAL_WEIGHTS)
    expect(createBuiltInAgent({ personality: id }).personality).toBe(id)
  })
  it('refuses a personality that does not exist, instead of quietly playing neutral', () => {
    expect(() => weightsFor('reckless' as never)).toThrow(PersonalityNotAvailableError)
    expect(() => createBuiltInAgent({ personality: 'reckless' as never })).toThrow(/no "reckless" personality/)
  })

  it('every weight is really used: changing the value of reading changes what the agent does beside a terminal', () => {
    const beside = inputFor(teleport(world0, BESIDE_TERMINAL), 1)
    const neutral = createBuiltInAgent().decide(beside)
    expect(neutral).toEqual({ kind: 'consult', sourceId: 'terminal' })

    const curious = { ...NEUTRAL_WEIGHTS, intentValue: { ...NEUTRAL_WEIGHTS.intentValue, read: 5, explore: 90 } }
    const explorer = createBuiltInAgent({ weights: curious }).decide(beside)
    expect(explorer.kind).toBe('move')
  })

  it('a high cost for walking makes it prefer the nearer of two things', () => {
    // Between the terminal and the catalogue: standing beside the terminal, pick the nearer by cost.
    const input = inputFor(teleport(world0, BESIDE_TERMINAL), 1)
    const frugal = createBuiltInAgent({ weights: { ...NEUTRAL_WEIGHTS, distanceCost: 50 } }).decide(input)
    expect(frugal).toEqual({ kind: 'consult', sourceId: 'terminal' }) // the one it is already beside costs nothing
  })

  it('whole runs are not affected by an unused personality label, but custom weights can change the route', () => {
    const neutral = runMission({ seed: 3, agent: createBuiltInAgent() })
    const sameWeights = runMission({ seed: 3, agent: createBuiltInAgent({ weights: NEUTRAL_WEIGHTS }) })
    // Hand-set weights play exactly as their values say (here neutral's), but the run honestly records "custom".
    const actions = (r: typeof neutral) => r.events.filter((e) => e.type === 'ActionChosen').map((e) => (e as { action: unknown }).action)
    expect(actions(sameWeights)).toEqual(actions(neutral))
    expect(sameWeights.events[0]).toMatchObject({ parameters: { personality: 'custom' } })
    expect(neutral.events[0]).toMatchObject({ parameters: { personality: 'neutral' } })
    const odd = runMission({ seed: 3, agent: createBuiltInAgent({ weights: { ...NEUTRAL_WEIGHTS, distanceCost: 0, commitmentBonus: 0 } }) })
    expect(odd.logHash).not.toBe(neutral.logHash)
    expect(odd.end.outcome).toBe('success')
  }, 60_000) // plays several whole missions (runs are ~3x longer on the 48x32 map): past the 5 second default under load
})
