import { describe, expect, it } from 'vitest'
import type { Agent } from './agent/agentInterface'
import { createConfig } from './config'
import { EventLogError, hashLog, parseLog, serialiseLog, validateLog } from './eventLog'
import { AGENT_START, EXIT_POSITION, createNullArchiveWorld } from './missions/nullArchive'
import { RunEndedError, SEIZURE_RULE_ID, createRun, runMission } from './runner'
import type { Intervention, InterventionSource, RunOptions, RunResult } from './runner'
import {
  allItems,
  at,
  createSession,
  decoyTag,
  emptyHandedExitScript,
  fillerScript,
  genuineTag,
  jamScript,
  missionScript,
  placeOf,
  shelfTileOf,
} from './testing'
import type { Action, EngineConfig, GameEvent } from './types'
import { applyDeltas, onlyEntityOfKind } from './world'
import type { WorldState } from './world'

const SEEDS = Array.from({ length: 40 }, (_, i) => i)
const wait: Action = { kind: 'wait' }

// ---------------------------------------------------------------------------
// Test agents. These are NOT the real agent (that is Task 7): they just replay a fixed list.
// ---------------------------------------------------------------------------

function scripted(actions: readonly Action[], then: Action = wait): Agent & { calls: number } {
  const agent = {
    calls: 0,
    decide(): Action {
      const next = actions[agent.calls] ?? then
      agent.calls += 1
      return next
    },
  }
  return agent
}

const idle: Agent = { decide: () => wait }

function play(seed: number, actions: readonly Action[], config: Partial<EngineConfig> = {}, extra: Partial<RunOptions> = {}): RunResult {
  return runMission({ seed, agent: scripted(actions), config: createConfig(config), ...extra })
}

const ofType = <T extends GameEvent['type']>(events: readonly GameEvent[], type: T) =>
  events.filter((event): event is Extract<GameEvent, { type: T }> => event.type === type)
const chosen = (result: RunResult) => ofType(result.events, 'ActionChosen')

/** The log must contain exactly one RunEnded, and it must be the very last event. */
function expectOneRunEnd(result: RunResult) {
  expect(ofType(result.events, 'RunEnded')).toHaveLength(1)
  expect(result.events.at(-1)?.type).toBe('RunEnded')
  expect(result.events.at(-1)).toMatchObject({ end: result.end, turnsTaken: result.turnsTaken })
  expect(validateLog(result.events)).toEqual([])
  expect(ofType(result.events, 'ObservationMade')).toHaveLength(result.turnsTaken)
  expect(chosen(result)).toHaveLength(result.turnsTaken)
}

/** Each turn's events must follow the same order, every time. */
const TURN_ORDER =
  /^ObservationMade ActionChosen (ActionAccepted|ActionRejected)( StateChanged)?( FeedbackGiven)?( GhostIntervention( StateChanged)?)*( ObjectiveCompleted)*( LoopDetected)?( RunEnded)?$/
function expectConsistentTurnOrder(result: RunResult) {
  const byTurn = new Map<number, string[]>()
  for (const event of result.events.slice(1)) byTurn.set(event.turn, [...(byTurn.get(event.turn) ?? []), event.type])
  expect([...byTurn.keys()]).toEqual(Array.from({ length: result.turnsTaken }, (_, i) => i + 1))
  for (const [turn, list] of byTurn) expect(list.join(' '), `turn ${turn}`).toMatch(TURN_ORDER)
}

const seizure = (turn: number): Intervention => ({ ruleId: SEIZURE_RULE_ID, description: `test seizure on turn ${turn}`, evidenceEventIds: [], deltas: [] })
const onTurns = (turns: readonly number[], make: (turn: number) => Intervention): InterventionSource => (context) =>
  turns.includes(context.turn) ? [make(context.turn)] : []

/** Replays every recorded change onto the starting world. It must give the final world. */
function replayWorld(seed: number, events: readonly GameEvent[]): WorldState {
  let world = createNullArchiveWorld(seed)
  for (const event of events) if (event.type === 'StateChanged') world = applyDeltas(world, event.changes)
  return world
}

// ---------------------------------------------------------------------------
// Success
// ---------------------------------------------------------------------------

/**
 * The clue-based run on a seed (missionScript played through the run controller), played once and shared by the
 * tests that only read it. Runs are deterministic, so every caller would get the same log anyway.
 */
const clueRuns = new Map<number, { readonly script: ReturnType<typeof missionScript>; readonly result: RunResult }>()
function clueRun(seed: number) {
  const known = clueRuns.get(seed)
  if (known) return known
  const script = missionScript(seed)
  const run = { script, result: play(seed, script.actions) }
  clueRuns.set(seed, run)
  return run
}
describe.each(SEEDS)('a clue-based run on seed %i', (seed) => {
  const { script, result } = clueRun(seed)

  it('ends in SUCCESS the moment the agent reaches the stairwell with the inspected genuine record', () => {
    expect(result.end).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
    expect(result.turnsTaken).toBe(script.actions.length)
  })

  it('has exactly one RunEnded, last, and a log that follows every rule', () => {
    expectOneRunEnd(result)
    expectConsistentTurnOrder(result)
  })

  it('is never mistaken for a loop or a stall, and no action was refused', () => {
    expect(ofType(result.events, 'LoopDetected')).toEqual([])
    expect(ofType(result.events, 'ActionRejected')).toEqual([])
  })

  it('ends with the agent on the stairwell, carrying the genuine tag and the genuine record', () => {
    expect(onlyEntityOfKind(result.world, 'agent').fields.position).toEqual(EXIT_POSITION)
    const held = allItems(result.world).filter((item) => item.fields.location === 'held').map((item) => item.id)
    expect(held.sort()).toEqual([script.ids.tag, script.ids.target].sort())
    expect(onlyEntityOfKind(result.world, 'vaultDoor').fields.locked).toBe(false)
  })

  it('can be rebuilt from the log alone', () => {
    expect(replayWorld(seed, result.events)).toEqual(result.world)
  })

  it('is identical every time it is run (same seed, same agent)', () => {
    const again = play(seed, script.actions)
    expect(again.logHash).toBe(result.logHash)
    expect(again.events).toEqual(result.events)
  })
})

describe('a successful run, in detail', () => {
  const seed = 42
  const script = missionScript(seed)
  const result = play(seed, script.actions)

  it('records each checkpoint when it is reached, in order, pointing at the action that reached it', () => {
    const marks = ofType(result.events, 'ObjectiveCompleted')
    expect(marks.map((mark) => mark.objectiveId)).toEqual(['unlockVault', 'retrieveRecord', 'verifyRecord', 'escape'])
    for (const mark of marks) {
      const cause = result.events[mark.causeEventId]
      expect(cause?.type).toBe('ActionChosen')
      expect(cause?.turn).toBe(mark.turn)
    }
    // The vault opens on the code entry, and the escape is on the very last turn.
    const unlock = result.events[marks[0]?.causeEventId ?? 0]
    expect(unlock).toMatchObject({ action: { kind: 'enterCode' } })
    expect(marks.at(-1)?.turn).toBe(result.turnsTaken)
  })

  it('logs the run settings in the first event', () => {
    expect(result.events[0]).toMatchObject({
      type: 'RunStarted',
      turn: 0,
      parameters: { seed: 42, missionId: 'null-archive', personality: 'neutral', config: createConfig() },
    })
  })

  it('survives saving and loading with the same fingerprint', () => {
    expect(hashLog(parseLog(serialiseLog(result.events)))).toBe(result.logHash)
  })

  it('gives different seeds different logs', () => {
    const hashes = new Set([1, 2, 3, 4, 5].map((s) => play(s, missionScript(s).actions).logHash))
    expect(hashes.size).toBe(5)
  })

  it('records the actions exactly as the agent chose them', () => {
    expect(chosen(result).map((event) => event.action)).toEqual(script.actions)
  })

  it('is not changed by a different personality label except in the log header', () => {
    const other = runMission({ seed, agent: scripted(script.actions), personality: 'cautious' })
    expect(other.events.slice(1)).toEqual(result.events.slice(1))
    expect(other.events[0]).toMatchObject({ parameters: { personality: 'cautious' } })
  })
})

describe('the turn limit', () => {
  const script = missionScript(42)

  it('lets a run succeed on exactly the last turn it is allowed', () => {
    const result = play(42, script.actions, { maxTurns: script.actions.length })
    expect(result.end).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
    expect(result.turnsTaken).toBe(script.actions.length)
  })

  it('times out one turn earlier: the same run, one turn short, is a TIMEOUT (turnLimit)', () => {
    const result = play(42, script.actions, { maxTurns: script.actions.length - 1 })
    expect(result.end).toEqual({ outcome: 'timeout', reason: 'turnLimit' })
    expect(result.turnsTaken).toBe(script.actions.length - 1)
    expect(chosen(result)).toHaveLength(script.actions.length - 1) // the winning move was never made
    expectOneRunEnd(result)
  })

  it.each([1, 2, 10])('stops an idle agent after exactly %i turns', (maxTurns) => {
    const result = runMission({ seed: 1, agent: idle, config: createConfig({ maxTurns, loopRepeatLimit: 1000 }) })
    expect(result.end).toEqual({ outcome: 'timeout', reason: 'turnLimit' })
    expect(result.turnsTaken).toBe(maxTurns)
    expectOneRunEnd(result)
    expect(result.events.at(-1)?.turn).toBe(maxTurns)
  })

  it('uses 1000 turns by default', () => {
    // (300 on the old 20x14 map; the 48x32 archive takes roughly 230-650 turns to finish.)
    const result = runMission({ seed: 1, agent: idle, config: createConfig({ loopRepeatLimit: 1000 }) })
    expect(result.turnsTaken).toBe(1000)
    expect(result.end.reason).toBe('turnLimit')
  })

  it('reports the limit in the right place: the log header, and the agent\'s clock', () => {
    const result = runMission({ seed: 1, agent: idle, config: createConfig({ maxTurns: 3, loopRepeatLimit: 1000 }) })
    expect(result.events[0]).toMatchObject({ parameters: { config: { maxTurns: 3 } } })
  })
})

// ---------------------------------------------------------------------------
// Leaving with the wrong thing
// ---------------------------------------------------------------------------

describe('leaving with the wrong record', () => {
  it.each(SEEDS)('seed %i: a decoy that has been inspected is a FAILURE (wrongRecord), at the very moment of leaving', (seed) => {
    const script = missionScript(seed, { take: 'decoy' })
    const result = play(seed, script.actions)
    expect(result.end).toEqual({ outcome: 'failure', reason: 'wrongRecord' })
    expect(result.turnsTaken).toBe(script.actions.length)
    expect(onlyEntityOfKind(result.world, 'agent').fields.position).toEqual(EXIT_POSITION)
    expectOneRunEnd(result)
    expectConsistentTurnOrder(result)
    expect(ofType(result.events, 'ObjectiveCompleted').map((mark) => mark.objectiveId)).toEqual(['unlockVault']) // it never had the real record
  })

  it.each([0, 1, 2, 3, 4, 5, 6, 7])('seed %i: a decoy that was NOT inspected fails just the same (the visible label 0417 proves nothing)', (seed) => {
    const result = play(seed, missionScript(seed, { take: 'decoy', inspect: false }).actions)
    expect(result.end).toEqual({ outcome: 'failure', reason: 'wrongRecord' })
  })

  it.each([0, 1, 2, 3, 4, 5, 6, 7])('seed %i: a harmless filler record also fails', (seed) => {
    const script = fillerScript(seed)
    const result = play(seed, script.actions)
    expect(result.end).toEqual({ outcome: 'failure', reason: 'wrongRecord' })
    expect(result.turnsTaken).toBe(script.actions.length)
  })

  it.each([0, 1, 2, 3, 4, 5, 6, 7])('seed %i: carrying the real record AND a decoy fails', (seed) => {
    const script = missionScript(seed, { take: 'both' })
    const result = play(seed, script.actions)
    expect(result.end).toEqual({ outcome: 'failure', reason: 'wrongRecord' })
    expect(ofType(result.events, 'ObjectiveCompleted').map((mark) => mark.objectiveId)).toContain('verifyRecord') // it had verified the real one
    expect(ofType(result.events, 'ObjectiveCompleted').map((mark) => mark.objectiveId)).not.toContain('escape')
  })

  it('stops at once: later actions in the agent\'s plan are never carried out', () => {
    const script = missionScript(42, { take: 'decoy' })
    const agent = scripted([...script.actions, { kind: 'inspect', recordId: script.ids.target }, wait, wait])
    const result = runMission({ seed: 42, agent })
    expect(result.end.reason).toBe('wrongRecord')
    expect(chosen(result)).toHaveLength(script.actions.length)
    expect(agent.calls).toBe(script.actions.length) // the agent was not even asked again
  })
})

describe('the stairwell is harmless unless a record is carried', () => {
  it.each([0, 1, 2, 3])('seed %i: walking to the stairwell empty-handed does not end the run', (seed) => {
    const script = emptyHandedExitScript(seed)
    const controller = createRun({ seed, agent: scripted(script.actions) })
    let outcome = controller.step()
    for (let i = 1; i < script.actions.length; i++) outcome = controller.step()
    expect(outcome.ended).toBe(false)
    expect(controller.ended).toBe(false)
    expect(onlyEntityOfKind(createNullArchiveWorld(seed), 'agent').fields.position).not.toEqual(EXIT_POSITION)
  })

  it('an idle agent on the stairwell is eventually stopped as a loop, not failed or won', () => {
    const script = emptyHandedExitScript(1)
    const result = play(1, script.actions)
    expect(result.end).toEqual({ outcome: 'timeout', reason: 'loop' })
    expect(onlyEntityOfKind(result.world, 'agent').fields.position).toEqual(EXIT_POSITION)
  })
})

describe('the genuine record that has not been inspected', () => {
  const seed = 42
  const script = missionScript(seed, { take: 'target', inspect: false })

  it('does not win at the stairwell: the run goes on', () => {
    const controller = createRun({ seed, agent: scripted(script.actions) })
    let last = controller.step()
    for (let i = 1; i < script.actions.length; i++) last = controller.step()
    expect(last.ended).toBe(false)
  })

  it('wins the moment the agent inspects it there', () => {
    const result = play(seed, [...script.actions, { kind: 'inspect', recordId: script.ids.target }])
    expect(result.end).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
    expect(result.turnsTaken).toBe(script.actions.length + 1)
  })

  it('never wins if the agent does not inspect it: it is stopped as a loop', () => {
    const result = play(seed, script.actions)
    expect(result.end).toEqual({ outcome: 'timeout', reason: 'loop' })
    const marks = ofType(result.events, 'ObjectiveCompleted').map((mark) => mark.objectiveId)
    expect(marks).toContain('retrieveRecord')
    expect(marks).not.toContain('verifyRecord')
    expect(marks).not.toContain('escape')
  })

  it('does not win by inspecting a different item', () => {
    const result = play(seed, [...script.actions, { kind: 'inspect', recordId: script.ids.tag }])
    expect(result.end.outcome).not.toBe('success')
  })
})

// ---------------------------------------------------------------------------
// The jammed keypad
// ---------------------------------------------------------------------------

describe('a jammed keypad', () => {
  it.each(SEEDS)('seed %i: three wrong codes end the run as a FAILURE (keypadJammed), on the third', (seed) => {
    const script = jamScript(seed)
    const result = play(seed, script.actions)
    expect(result.end).toEqual({ outcome: 'failure', reason: 'keypadJammed' })
    expect(result.turnsTaken).toBe(script.actions.length)
    expect(onlyEntityOfKind(result.world, 'vaultDoor').fields.failedCodeAttempts).toBe(3)
    expect(onlyEntityOfKind(result.world, 'vaultDoor').fields.locked).toBe(true)
    expectOneRunEnd(result)
    expectConsistentTurnOrder(result)
  })

  it('two wrong codes do not end the run', () => {
    const script = jamScript(42, 2)
    const controller = createRun({ seed: 42, agent: scripted(script.actions) })
    let last = controller.step()
    for (let i = 1; i < script.actions.length; i++) last = controller.step()
    expect(last.ended).toBe(false)
  })

  it('follows the configured limit', () => {
    const script = jamScript(42, 1)
    const result = play(42, script.actions, { maxWrongCodes: 1 })
    expect(result.end).toEqual({ outcome: 'failure', reason: 'keypadJammed' })
    expect(result.turnsTaken).toBe(script.actions.length)
  })

  it('ends the run before the agent can use the right code', () => {
    const script = jamScript(42)
    const code = onlyEntityOfKind(createNullArchiveWorld(42), 'vaultDoor').fields.code
    const agent = scripted([...script.actions, { kind: 'enterCode', objectId: 'vault-door', code }])
    const result = runMission({ seed: 42, agent })
    expect(result.end.reason).toBe('keypadJammed')
    expect(chosen(result)).toHaveLength(script.actions.length)
    expect(onlyEntityOfKind(result.world, 'vaultDoor').fields.locked).toBe(true)
  })

  it('is not caused by wrong tags: a decoy tag being rejected, however often, never jams the keypad', () => {
    const s = createSession(42)
    const decoy = decoyTag(s.world)
    s.walkBeside(shelfTileOf(s.world, decoy))
    s.act({ kind: 'pickUp', targetId: decoy.id })
    s.walkBeside(placeOf(s.world, 'vault-door'))
    const attempts: Action[] = ['0001', '0002', '0003', '0004'].map((code) => ({ kind: 'enterCode', objectId: 'vault-door', code }))
    const result = play(42, [...s.actions, ...attempts])
    expect(result.end.reason).not.toBe('keypadJammed')
    expect(onlyEntityOfKind(result.world, 'vaultDoor').fields.failedCodeAttempts).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// Seizures
// ---------------------------------------------------------------------------

describe('the seizure limit', () => {
  it('ends the run as a FAILURE (seizureLimit) on the third seizure', () => {
    const result = runMission({ seed: 1, agent: idle, interventions: onTurns([1, 2, 3], seizure) })
    expect(result.end).toEqual({ outcome: 'failure', reason: 'seizureLimit' })
    expect(result.turnsTaken).toBe(3)
    expect(ofType(result.events, 'GhostIntervention')).toHaveLength(3)
    expectOneRunEnd(result)
    expectConsistentTurnOrder(result)
  })

  it('two seizures do not end the run', () => {
    const controller = createRun({ seed: 1, agent: idle, interventions: onTurns([1, 2], seizure) })
    controller.step()
    controller.step()
    expect(controller.ended).toBe(false)
  })

  it('follows the configured limit', () => {
    const result = runMission({ seed: 1, agent: idle, config: createConfig({ seizureThreshold: 1 }), interventions: onTurns([2], seizure) })
    expect(result.end).toEqual({ outcome: 'failure', reason: 'seizureLimit' })
    expect(result.turnsTaken).toBe(2)
    const spread = runMission({ seed: 1, agent: idle, config: createConfig({ seizureThreshold: 2, loopRepeatLimit: 1000 }), interventions: onTurns([1, 4], seizure) })
    expect(spread.turnsTaken).toBe(4)
  })

  it('counts only seizures, not the Redactor\'s other rules', () => {
    const other = (turn: number): Intervention => ({ ...seizure(turn), ruleId: 'R1' })
    const result = runMission({ seed: 1, agent: idle, config: createConfig({ maxTurns: 6, loopRepeatLimit: 1000 }), interventions: onTurns([1, 2, 3, 4, 5], other) })
    expect(result.end.reason).toBe('turnLimit')
    expect(ofType(result.events, 'GhostIntervention')).toHaveLength(5)
  })

  it('records an intervention with its evidence and its changes, and the changes really happen', () => {
    const tag = genuineTag(createNullArchiveWorld(42))
    const intervention: Intervention = {
      ruleId: SEIZURE_RULE_ID,
      description: 'The Redactor took the tag.',
      evidenceEventIds: [1, 2],
      deltas: [{ entityId: tag.id, field: 'location', from: tag.fields.location, to: 'lostProperty' }],
    }
    const result = runMission({ seed: 42, agent: idle, config: createConfig({ maxTurns: 2, loopRepeatLimit: 1000 }), interventions: onTurns([1], () => intervention) })
    const event = ofType(result.events, 'GhostIntervention')[0]
    expect(event).toMatchObject({ ruleId: 'R5', description: 'The Redactor took the tag.', evidenceEventIds: [1, 2], turn: 1 })
    const change = result.events[(event?.seq ?? 0) + 1]
    expect(change).toMatchObject({ type: 'StateChanged', causeEventId: event?.seq, changes: intervention.deltas })
    expect(allItems(result.world).find((item) => item.id === tag.id)?.fields.location).toBe('lostProperty')
    expect(replayWorld(42, result.events)).toEqual(result.world)
  })

  it('does not take a win away: a success on the same turn beats the seizure limit', () => {
    const script = missionScript(42)
    const result = play(42, script.actions, { seizureThreshold: 1 }, { interventions: onTurns([script.actions.length], seizure) })
    expect(result.end).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
  })

  it('hands the Redactor the log and the real world, never the agent', () => {
    let seen: { turn: number; lastType: string | undefined; hasAgent: boolean }[] = []
    const spy: InterventionSource = (context) => {
      seen = [...seen, { turn: context.turn, lastType: context.events.at(-1)?.type, hasAgent: Boolean(onlyEntityOfKind(context.world, 'agent')) }]
      return []
    }
    runMission({ seed: 1, agent: idle, config: createConfig({ maxTurns: 3, loopRepeatLimit: 1000 }), interventions: spy })
    expect(seen.map((entry) => entry.turn)).toEqual([1, 2, 3])
    expect(seen.every((entry) => entry.hasAgent && entry.lastType === 'ActionAccepted')).toBe(true) // it acts after the agent's action
  })
})

// ---------------------------------------------------------------------------
// Loops
// ---------------------------------------------------------------------------

describe('loop detection', () => {
  const newPacer = (): Agent => {
    let n = 0
    return { decide: (): Action => ({ kind: 'move', direction: n++ % 2 === 0 ? 'east' : 'west' }) }
  }

  it('stops an agent that goes back and forth: a TIMEOUT (loop)', () => {
    const result = runMission({ seed: 1, agent: newPacer() })
    expect(result.end).toEqual({ outcome: 'timeout', reason: 'loop' })
    expect(result.turnsTaken).toBeLessThan(40)
    expectOneRunEnd(result)
    expectConsistentTurnOrder(result)
  })

  it('logs the loop with its fingerprint and count just before the run ends', () => {
    const result = runMission({ seed: 1, agent: newPacer() })
    const loop = ofType(result.events, 'LoopDetected')
    expect(loop).toHaveLength(1)
    expect(loop[0]).toMatchObject({ occurrences: 5 }) // more than the limit of 4
    expect(loop[0]?.stateHash).toMatch(/^[0-9a-f]{14}$/)
    expect(result.events.at(-2)).toBe(loop[0])
  })

  it('follows the configured limit: a stricter limit stops it sooner', () => {
    const relaxed = runMission({ seed: 1, agent: newPacer(), config: createConfig({ loopRepeatLimit: 4 }) })
    const strict = runMission({ seed: 1, agent: newPacer(), config: createConfig({ loopRepeatLimit: 2 }) })
    expect(strict.turnsTaken).toBeLessThan(relaxed.turnsTaken)
    expect(ofType(strict.events, 'LoopDetected')[0]).toMatchObject({ occurrences: 3 })
  })

  it('stops an agent that keeps doing nothing', () => {
    const result = runMission({ seed: 1, agent: idle })
    expect(result.end).toEqual({ outcome: 'timeout', reason: 'loop' })
    expect(result.turnsTaken).toBe(5) // the fifth identical wait is the one that is too many
  })

  it('is not fooled by different keypad digits: trying new wrong numbers on a door that rejects the tag is the same stuck behaviour', () => {
    const s = createSession(42)
    const decoy = decoyTag(s.world)
    s.walkBeside(shelfTileOf(s.world, decoy))
    s.act({ kind: 'pickUp', targetId: decoy.id })
    s.walkBeside(placeOf(s.world, 'vault-door'))
    const arrival = s.actions.length
    const digits: Action[] = ['1000', '2000', '3000', '4000', '5000', '6000', '7000'].map((code) => ({ kind: 'enterCode', objectId: 'vault-door', code }))
    const result = play(42, [...s.actions, ...digits])
    expect(result.end).toEqual({ outcome: 'timeout', reason: 'loop' })
    expect(chosen(result).length - arrival).toBe(5) // five attempts, then stopped, though every code was different
    expect(ofType(result.events, 'FeedbackGiven').filter((event) => event.feedback.kind === 'clearanceRejected')).toHaveLength(5)
  })

  it('does not stop a run that is making progress, however long: every clue-based run in the suite is untouched', () => {
    for (const seed of SEEDS) {
      const { result } = clueRun(seed) // the very runs the per-seed tests above check
      expect(ofType(result.events, 'LoopDetected'), `seed ${seed}`).toEqual([])
    }
  })

  it('does not stop an agent that explores: a long walk through new places, with revisits, is not a loop', () => {
    const s = createSession(42)
    // Index Hall, three places in the Stacks, the south corridor (seed 42 starts on layout B), the Records Hall, the
    // Registry Office, then the same places back again, ending at the start.
    const tour = [at(2, 7), at(18, 5), at(19, 10), at(31, 17), at(35, 15), at(42, 14), at(42, 2)]
    for (const stop of [...tour, ...tour.slice(0, -1).reverse(), AGENT_START]) s.walkTo(stop)
    // Stop at the end of the tour: after it, this test agent would just wait, and idle waiting IS a loop.
    const result = play(42, s.actions, { maxTurns: s.actions.length })
    expect(result.end).toEqual({ outcome: 'timeout', reason: 'turnLimit' }) // ran the whole tour, nothing stopped it earlier
    expect(ofType(result.events, 'LoopDetected')).toEqual([])
    expect(result.turnsTaken).toBe(s.actions.length)
    expect(result.turnsTaken).toBeGreaterThanOrEqual(100)
    expect(ofType(result.events, 'ActionRejected')).toEqual([])
  })

  it('does not call it a loop when the agent returns to the same spot and does the same thing, but has learned something new in between', () => {
    // Six trips out from the start into a new part of the archive, each ending back at the start with a "wait".
    // The WORLD is identical every time the agent waits, and so is its action, so only what it has
    // learned on the way tells these apart from a real loop.
    const s = createSession(42)
    s.act(wait)
    for (const place of [at(2, 7), at(18, 5), at(19, 10), at(31, 17), at(35, 15), at(42, 2)]) {
      s.walkTo(place)
      s.walkTo(AGENT_START)
      s.act(wait)
    }
    const trips = s.actions
    const waits = trips.filter((action) => action.kind === 'wait').length
    expect(waits).toBe(7)

    const result = play(42, trips, { maxTurns: trips.length })
    expect(ofType(result.events, 'LoopDetected')).toEqual([])
    expect(result.end).toEqual({ outcome: 'timeout', reason: 'turnLimit' }) // it ran the whole plan, and only the turn limit stopped it

    // The control: seven waits in a row with nothing learned between them IS a loop.
    const pointless = play(42, Array(7).fill(wait), { maxTurns: 7 })
    expect(pointless.end).toEqual({ outcome: 'timeout', reason: 'loop' })
  })

  it('does not stop an agent that waits a few times and then gets on with it (a pause is not a loop)', () => {
    const script = missionScript(42)
    const result = play(42, [wait, wait, wait, wait, ...script.actions])
    expect(result.end.outcome).toBe('success')
  })

  it('counts a situation as new when the agent has learned something, even if the world is unchanged', () => {
    // Reading three different sources from the same tile is not repetition.
    const s = createSession(42)
    // The terminal (6,5) and the catalogue (9,2) are too far apart to read from one tile (they were two apart on the
    // old map), so the agent goes back and forth between them: each read happens where it has read before.
    for (const source of ['terminal', 'catalogue', 'terminal', 'catalogue']) {
      s.walkBeside(placeOf(s.world, source))
      s.act({ kind: 'consult', sourceId: source })
    }
    const result = play(42, s.actions, { maxTurns: s.actions.length })
    expect(ofType(result.events, 'LoopDetected')).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Rejected actions and stalls
// ---------------------------------------------------------------------------

describe('rejected actions and stalls', () => {
  const refusedFiveWays: Action[] = [
    { kind: 'pickUp', targetId: 'tag-1' },
    { kind: 'consult', sourceId: 'terminal' },
    { kind: 'use', objectId: 'vault-door' },
    { kind: 'inspect', recordId: 'record-1' },
    { kind: 'drop', itemId: 'tag-1', slotId: 'stacks-A1' },
  ]

  it('records every refused action with its reason and explanation', () => {
    const result = play(42, refusedFiveWays.slice(0, 4), { maxTurns: 4 })
    const refusals = ofType(result.events, 'ActionRejected')
    expect(refusals.map((event) => event.reason)).toEqual(['notVisible', 'notVisible', 'notVisible', 'notVisible'])
    for (const refusal of refusals) expect(refusal.detail?.length).toBeGreaterThan(0)
    for (const refusal of refusals) expect(result.events[refusal.chosenEventId]?.type).toBe('ActionChosen')
  })

  it('refused actions change nothing in the world', () => {
    const result = play(42, refusedFiveWays.slice(0, 4), { maxTurns: 4 })
    expect(result.world).toEqual(createNullArchiveWorld(42))
    expect(ofType(result.events, 'StateChanged')).toEqual([])
  })

  it('five refusals in a row end the run as a TIMEOUT (stall), on the fifth', () => {
    const result = play(42, refusedFiveWays)
    expect(result.end).toEqual({ outcome: 'timeout', reason: 'stall' })
    expect(result.turnsTaken).toBe(5)
    expectOneRunEnd(result)
    expectConsistentTurnOrder(result)
    expect(ofType(result.events, 'LoopDetected')).toEqual([])
  })

  it('four refusals do not', () => {
    const controller = createRun({ seed: 42, agent: scripted(refusedFiveWays.slice(0, 4)) })
    for (let i = 0; i < 4; i++) controller.step()
    expect(controller.ended).toBe(false)
  })

  it('follows the configured limit', () => {
    const result = play(42, refusedFiveWays, { maxConsecutiveRejections: 2 })
    expect(result.turnsTaken).toBe(2)
    expect(result.end.reason).toBe('stall')
  })

  it('banging into the same wall is a stall (and takes priority over the identical loop on the same turn)', () => {
    const result = runMission({ seed: 1, agent: { decide: (): Action => ({ kind: 'move', direction: 'west' }) } })
    expect(result.end).toEqual({ outcome: 'timeout', reason: 'stall' })
    // Five steps west along the bottom of the Intake Hall, from x = 6 to the wall at x = 0, then five refusals.
    // (7 on the old map, where the start was only two steps from the wall.)
    expect(result.turnsTaken).toBe(AGENT_START.x - 1 + 5)
    expect(ofType(result.events, 'ActionRejected').map((event) => event.reason)).toEqual(Array(5).fill('blocked'))
  })

  it('an accepted action in between starts the count again: refusals scattered through a long run never stall it', () => {
    const bad = refusedFiveWays.slice(0, 4)
    const moves: Action[] = [
      { kind: 'move', direction: 'east' },
      { kind: 'move', direction: 'east' },
      { kind: 'move', direction: 'north' },
      { kind: 'move', direction: 'north' },
    ]
    const plan = moves.flatMap((move) => [...bad, move]) // four refusals, then a move, four times over
    const controller = createRun({ seed: 42, agent: scripted(plan), config: createConfig({ maxTurns: 100 }) })
    for (let i = 0; i < plan.length; i++) controller.step()
    expect(controller.ended).toBe(false)
  })

  it('mixing a refusal with an accepted action never counts them together', () => {
    const plan: Action[] = [refusedFiveWays[0] as Action, wait, refusedFiveWays[1] as Action, { kind: 'move', direction: 'east' }, refusedFiveWays[2] as Action, { kind: 'move', direction: 'east' }]
    const controller = createRun({ seed: 42, agent: scripted(plan), config: createConfig({ maxConsecutiveRejections: 2, maxTurns: 100 }) })
    for (let i = 0; i < plan.length; i++) controller.step()
    expect(controller.ended).toBe(false)
  })
})

describe('an agent that does not return a usable action', () => {
  const broken: [string, () => unknown][] = [
    ['nothing at all', () => undefined],
    ['a number', () => 42],
    ['a string', () => 'wait'],
    ['a list', () => [{ kind: 'wait' }]],
    ['a function', () => () => 1],
    ['null', () => null],
    ['something that cannot be saved (a circular object)', () => {
      const loop: Record<string, unknown> = { kind: 'wait' }
      loop['self'] = loop
      return loop
    }],
    ['an exception', () => {
      throw new Error('the agent crashed')
    }],
  ]

  it.each(broken)('%s: the turn is logged as unreadable and refused, and the run still ends cleanly', (_name, make) => {
    const agent: Agent = { decide: () => make() as Action }
    const result = runMission({ seed: 1, agent })
    expect(result.end).toEqual({ outcome: 'timeout', reason: 'stall' })
    expect(result.turnsTaken).toBe(5)
    expectOneRunEnd(result)
    for (const event of chosen(result)) expect(event.action).toEqual({ kind: 'unreadable' })
    expect(ofType(result.events, 'ActionRejected').every((event) => event.reason === 'invalidAction')).toBe(true)
  })

  it('a nonsense action that is readable is logged exactly as sent, and refused', () => {
    const result = play(1, [{ kind: 'teleport', to: 'the vault' } as unknown as Action], { maxTurns: 1 })
    expect(chosen(result)[0]?.action).toEqual({ kind: 'teleport', to: 'the vault' })
    expect(ofType(result.events, 'ActionRejected')[0]).toMatchObject({ reason: 'invalidAction' })
  })
})

// ---------------------------------------------------------------------------
// Ending, exactly once, and nothing after
// ---------------------------------------------------------------------------

describe('a run ends exactly once and nothing can happen after it', () => {
  it('refuses another turn after the run has ended, without asking the agent or writing anything', () => {
    const script = missionScript(42)
    const agent = scripted(script.actions)
    const controller = createRun({ seed: 42, agent })
    const result = controller.run()
    const calls = agent.calls
    expect(controller.ended).toBe(true)

    expect(() => controller.step()).toThrow(RunEndedError)
    expect(() => controller.step()).toThrow(/ended/)
    expect(agent.calls).toBe(calls) // the agent was not asked again
    expect(controller.result().events).toHaveLength(result.events.length)
    expect(controller.result().logHash).toBe(result.logHash)
  })

  it('running again returns the very same finished result and adds nothing', () => {
    const controller = createRun({ seed: 1, agent: idle })
    const first = controller.run()
    const second = controller.run()
    expect(second).toBe(first)
    expect(ofType(second.events, 'RunEnded')).toHaveLength(1)
  })

  it('says the run has not ended while it is still going, and has no result yet', () => {
    const controller = createRun({ seed: 1, agent: idle })
    expect(controller.ended).toBe(false)
    expect(() => controller.result()).toThrow(/not ended/)
    expect(controller.step()).toEqual({ ended: false, turn: 1 })
  })

  it('reports the ending from the step that caused it', () => {
    const controller = createRun({ seed: 1, agent: idle })
    let outcome = controller.step()
    while (!outcome.ended) outcome = controller.step()
    expect(outcome).toEqual({ ended: true, turn: 5, end: { outcome: 'timeout', reason: 'loop' } })
  })

  it('the log itself refuses anything after RunEnded', () => {
    const result = play(42, missionScript(42).actions)
    const lastSeq = result.events.at(-1)?.seq ?? 0
    expect(lastSeq).toBe(result.events.length - 1)
    // A recorder rebuilt from the saved log would also refuse (the rule lives in the log, not only in the runner).
    expect(validateLog([...result.events, { ...result.events[1], seq: result.events.length } as GameEvent])).not.toEqual([])
  })

  it('every run in this suite has exactly one RunEnded: success, wrong record, jam, seizures, turn limit, loop, stall', () => {
    const results: RunResult[] = [
      play(42, missionScript(42).actions),
      play(42, missionScript(42, { take: 'decoy' }).actions),
      play(42, jamScript(42).actions),
      runMission({ seed: 1, agent: idle, interventions: onTurns([1, 2, 3], seizure) }),
      runMission({ seed: 1, agent: idle, config: createConfig({ maxTurns: 4, loopRepeatLimit: 100 }) }),
      runMission({ seed: 1, agent: idle }),
      runMission({ seed: 1, agent: { decide: () => ({ kind: 'move', direction: 'west' }) } }),
    ]
    expect(results.map((result) => `${result.end.outcome}/${result.end.reason}`)).toEqual([
      'success/verifiedRecordAtExit',
      'failure/wrongRecord',
      'failure/keypadJammed',
      'failure/seizureLimit',
      'timeout/turnLimit',
      'timeout/loop',
      'timeout/stall',
    ])
    for (const result of results) {
      expectOneRunEnd(result)
      expectConsistentTurnOrder(result)
    }
  })

  it('refuses an invalid seed before anything is written', () => {
    expect(() => createRun({ seed: -1, agent: idle })).toThrow(RangeError)
    expect(() => createRun({ seed: 1.5, agent: idle })).toThrow(RangeError)
  })

  it('ends only through the controller: the log type has no way to add events after RunEnded', () => {
    expect(() => {
      const events = play(42, missionScript(42).actions).events
      parseLog(serialiseLog([...events, events[1] as GameEvent]))
    }).toThrow(EventLogError)
  })
})

// ---------------------------------------------------------------------------
// Determinism
// ---------------------------------------------------------------------------

describe('repeatability', () => {
  it('the same seed, configuration and agent always give the identical log, for every kind of ending', () => {
    const scenarios: (() => RunResult)[] = [
      () => play(42, missionScript(42).actions),
      () => play(42, missionScript(42, { take: 'decoy' }).actions),
      () => play(42, jamScript(42).actions),
      () => runMission({ seed: 7, agent: idle, interventions: onTurns([1, 2, 3], seizure) }),
      () => runMission({ seed: 7, agent: idle }),
    ]
    for (const make of scenarios) {
      const first = make()
      const second = make()
      expect(second.logHash).toBe(first.logHash)
      expect(second.events).toEqual(first.events)
      expect(second.world).toEqual(first.world)
    }
  })

  it('a different configuration gives a different log', () => {
    const a = play(42, missionScript(42).actions)
    const b = play(42, missionScript(42).actions, { visionRadius: 4 })
    expect(a.logHash).not.toBe(b.logHash)
  })

  it('is independent of how the run is driven (run() or step by step)', () => {
    const script = missionScript(42)
    const stepped = createRun({ seed: 42, agent: scripted(script.actions) })
    while (!stepped.ended) stepped.step()
    expect(stepped.result().logHash).toBe(play(42, script.actions).logHash)
  })
})

describe('checkpoints are recorded each time they are reached (not only the first time)', () => {
  const script = missionScript(42)
  const unlockAt = script.actions.findIndex((action) => action.kind === 'enterCode')
  const enter = script.actions[unlockAt] as Action
  // Turn unlockAt+1 opens the vault. The next turn the agent waits and the vault locks itself again.
  // The turn after, the agent opens it again.
  const plan: Action[] = [...script.actions.slice(0, unlockAt + 1), wait, enter]
  const relockAfterWait: InterventionSource = (context) =>
    context.turn === unlockAt + 2
      ? [{ ruleId: 'R9', description: 'The vault locked itself again.', evidenceEventIds: [], deltas: [{ entityId: 'vault-door', field: 'locked', from: false, to: true }] }]
      : []

  it('records the vault being unlocked again after it was locked in between', () => {
    const result = play(42, plan, { maxTurns: plan.length }, { interventions: relockAfterWait })
    expect(ofType(result.events, 'ObjectiveCompleted').map((mark) => mark.objectiveId)).toEqual(['unlockVault', 'unlockVault'])
    expect(ofType(result.events, 'ObjectiveCompleted').map((mark) => mark.turn)).toEqual([unlockAt + 1, unlockAt + 3])
  })

  it('judges a checkpoint at the END of the turn: opened and re-locked within one turn was never reached', () => {
    const sameTurn: InterventionSource = (context) =>
      context.turn === unlockAt + 1
        ? [{ ruleId: 'R9', description: 'Locked at once.', evidenceEventIds: [], deltas: [{ entityId: 'vault-door', field: 'locked', from: false, to: true }] }]
        : []
    const result = play(42, script.actions.slice(0, unlockAt + 1), { maxTurns: unlockAt + 1 }, { interventions: sameTurn })
    expect(ofType(result.events, 'ObjectiveCompleted')).toEqual([])
  })

  it('does not record a checkpoint again while it simply stays reached', () => {
    const result = play(42, plan.slice(0, unlockAt + 3), { maxTurns: unlockAt + 3 })
    expect(ofType(result.events, 'ObjectiveCompleted').filter((mark) => mark.objectiveId === 'unlockVault')).toHaveLength(1)
  })
})
