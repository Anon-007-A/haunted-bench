import { describe, expect, it } from 'vitest'
import { createBuiltInAgent } from './agent/builtInAgent'
import { createConfig } from './config'
import { createNullArchiveWorld } from './missions/nullArchive'
import { buildReplay } from './replay'
import type { Replay } from './replay'
import { agentFacingTurn, describeAction, describeEvent, developerTurn, eventAudience, labelledEvents, tilesSeenThrough } from './replayView'
import type { AgentFacingTurn } from './replayView'
import { runMission } from './runner'
import type { InterventionSource, RunResult } from './runner'
import { allItems, genuineTag, jamScript, missionScript, scriptedAgent } from './testing'
import type { Action, GameEvent } from './types'
import { onlyEntityOfKind } from './world'

const wait: Action = { kind: 'wait' }
const play = (seed: number, actions: readonly Action[], config = {}, interventions?: InterventionSource): RunResult =>
  runMission({ seed, agent: scriptedAgent(actions), config: createConfig(config), ...(interventions ? { interventions } : {}) })

function replayOf(result: RunResult, seed: number): Replay {
  const built = buildReplay(createNullArchiveWorld(seed), result.events)
  if (!built.ok) throw new Error(built.problems.join('; '))
  return built.replay
}

const BIG_SEEDS = [3141592653, 2718281828, 1618033988, 4000000007]

// ---------------------------------------------------------------------------
// Who may know about each kind of event
// ---------------------------------------------------------------------------

describe('eventAudience', () => {
  const sample: Record<GameEvent['type'], 'agent' | 'engine'> = {
    ObservationMade: 'agent',
    ActionChosen: 'agent',
    ActionAccepted: 'agent',
    ActionRejected: 'agent',
    FeedbackGiven: 'agent',
    RunStarted: 'engine',
    StateChanged: 'engine',
    GhostIntervention: 'engine',
    InterventionSuppressed: 'engine',
    ObjectiveCompleted: 'engine',
    LoopDetected: 'engine',
    RunEnded: 'engine',
  }

  it.each(Object.entries(sample))('%s is %s-side', (type, audience) => {
    const event = { type, seq: 0, turn: 0 } as unknown as GameEvent
    expect(eventAudience(event)).toBe(audience)
  })

  it('labels every event of a real run, and the agent-side ones are exactly what the agent could have had', () => {
    const replay = replayOf(play(42, missionScript(42).actions), 42)
    const agentTypes = new Set<string>()
    const engineTypes = new Set<string>()
    for (let turn = 0; turn <= replay.lastTurn; turn++) {
      for (const { event, audience } of labelledEvents(replay, turn)) (audience === 'agent' ? agentTypes : engineTypes).add(event.type)
    }
    expect([...agentTypes].sort()).toEqual(['ActionAccepted', 'ActionChosen', 'FeedbackGiven', 'ObservationMade'])
    expect([...engineTypes].sort()).toEqual(['ObjectiveCompleted', 'RunEnded', 'RunStarted', 'StateChanged'])
  })

  it('keeps events in the order they were logged', () => {
    const replay = replayOf(play(42, missionScript(42).actions), 42)
    const seqs = Array.from({ length: replay.lastTurn + 1 }, (_, turn) => labelledEvents(replay, turn).map((entry) => entry.event.seq)).flat()
    expect(seqs).toEqual(replay.events.map((event) => event.seq))
  })
})

// ---------------------------------------------------------------------------
// What the agent knew on each turn
// ---------------------------------------------------------------------------

describe('agentFacingTurn', () => {
  const script = missionScript(42)
  const replay = replayOf(play(42, script.actions), 42)

  it('has nothing on turn 0 (the agent had not acted yet)', () => {
    expect(agentFacingTurn(replay, 0)).toEqual({ turn: 0, observation: null, action: null, answer: null, rejection: null, feedback: null })
  })

  it('has exactly these fields and no others, so engine-only data has nowhere to go', () => {
    for (let turn = 0; turn <= replay.lastTurn; turn++) {
      expect(Object.keys(agentFacingTurn(replay, turn)).sort()).toEqual(['action', 'answer', 'feedback', 'observation', 'rejection', 'turn'])
    }
  })

  it('records what the agent saw, chose and was told, turn by turn, exactly as logged', () => {
    for (let turn = 1; turn <= replay.lastTurn; turn++) {
      const view = agentFacingTurn(replay, turn)
      expect(view.action).toEqual(script.actions[turn - 1])
      expect(view.answer).toBe('accepted')
      expect(view.observation?.agentPosition).toBeDefined()
    }
    const consulted = Array.from({ length: replay.lastTurn }, (_, i) => agentFacingTurn(replay, i + 1)).filter((view) => view.feedback?.kind === 'consulted')
    expect(consulted).toHaveLength(3)
  })

  it('shows refusals with their reason', () => {
    const stalled = replayOf(play(42, Array(5).fill({ kind: 'pickUp', targetId: 'tag-1' })), 42)
    const view = agentFacingTurn(stalled, 3)
    expect(view.answer).toBe('rejected')
    expect(view.rejection).toMatchObject({ reason: 'notVisible' })
    expect(view.rejection?.detail).toMatch(/not in view/)
    expect(view.feedback).toBeNull()
  })

  it('refuses a turn the log does not cover', () => {
    expect(() => agentFacingTurn(replay, replay.lastTurn + 1)).toThrow(RangeError)
  })

  it.each(BIG_SEEDS)('never contains the seed, the settings, roles, or any engine verdict (seed %i)', (seed) => {
    const result = runMission({ seed, agent: createBuiltInAgent() })
    const run = replayOf(result, seed)
    for (let turn = 0; turn <= run.lastTurn; turn++) {
      const text = JSON.stringify(agentFacingTurn(run, turn))
      expect(text).not.toContain(String(seed))
      expect(text).not.toMatch(/genuine|decoy|"target"|filler|"role"|ruleId|evidenceEventIds|keypadJammed|verifiedRecordAtExit|wrongRecord|ObjectiveCompleted|"config"|"parameters"/)
    }
  })

  it.each(BIG_SEEDS)('what the agent saw never contains a header or code, which it only learns by reading or inspecting (seed %i)', (seed) => {
    const result = runMission({ seed, agent: createBuiltInAgent() })
    const run = replayOf(result, seed)
    const world = createNullArchiveWorld(seed)
    const secrets = [...allItems(world).map((item) => item.fields.header), onlyEntityOfKind(world, 'vaultDoor').fields.code]
    for (let turn = 0; turn <= run.lastTurn; turn++) {
      const seen = JSON.stringify(agentFacingTurn(run, turn).observation)
      for (const secret of secrets) expect(seen, `turn ${turn} observation showed ${secret}`).not.toContain(secret)
    }
  })

  it('a header appears in the agent-facing view only on turns where the agent inspected that very item, or consulted a source', () => {
    const run = replayOf(runMission({ seed: 42, agent: createBuiltInAgent() }), 42)
    const world = createNullArchiveWorld(42)
    for (const item of allItems(world)) {
      for (let turn = 0; turn <= run.lastTurn; turn++) {
        const view = agentFacingTurn(run, turn)
        if (!JSON.stringify(view).includes(item.fields.header)) continue
        const inspectedIt = view.feedback?.kind === 'inspected' && view.feedback.itemId === item.id
        const toldBySource = view.feedback?.kind === 'consulted'
        expect(inspectedIt || toldBySource, `turn ${turn} exposed ${item.id}'s header`).toBe(true)
      }
    }
  })

  it('does not change what it shows depending on the developer view (it is built from the log alone)', () => {
    const before = JSON.stringify(Array.from({ length: replay.lastTurn + 1 }, (_, turn) => agentFacingTurn(replay, turn)))
    developerTurn(replay, 5)
    developerTurn(replay, replay.lastTurn)
    const after = JSON.stringify(Array.from({ length: replay.lastTurn + 1 }, (_, turn) => agentFacingTurn(replay, turn)))
    expect(after).toBe(before)
  })
})

// ---------------------------------------------------------------------------
// What only the engine knew
// ---------------------------------------------------------------------------

describe('developerTurn', () => {
  it('lists the changes made to the world on the turn they were made', () => {
    const script = missionScript(42)
    const replay = replayOf(play(42, script.actions), 42)
    const moveTurn = script.actions.findIndex((action) => action.kind === 'move') + 1
    expect(developerTurn(replay, moveTurn).changes).toEqual([expect.objectContaining({ entityId: 'agent', field: 'position' })])
    expect(developerTurn(replay, 0).changes).toEqual([])
  })

  it('records the checkpoints reached and the ending, and only on the right turns', () => {
    const replay = replayOf(play(42, missionScript(42).actions), 42)
    const reached = Array.from({ length: replay.lastTurn + 1 }, (_, turn) => developerTurn(replay, turn).objectivesReached).flat()
    expect(reached).toEqual(['unlockVault', 'retrieveRecord', 'verifyRecord', 'escape'])
    for (let turn = 0; turn < replay.lastTurn; turn++) expect(developerTurn(replay, turn).end).toBeNull()
    expect(developerTurn(replay, replay.lastTurn).end).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
  })

  it('shows a failure ending, and a loop verdict on the turn it was made', () => {
    const wrong = replayOf(play(42, missionScript(42, { take: 'decoy' }).actions), 42)
    expect(developerTurn(wrong, wrong.lastTurn).end).toEqual({ outcome: 'failure', reason: 'wrongRecord' })
    const loop = replayOf(play(42, []), 42)
    expect(developerTurn(loop, loop.lastTurn).loopDetected).toBe(true)
    expect(developerTurn(loop, loop.lastTurn - 1).loopDetected).toBe(false)
    const jam = replayOf(play(42, jamScript(42).actions), 42)
    expect(developerTurn(jam, jam.lastTurn).end).toEqual({ outcome: 'failure', reason: 'keypadJammed' })
  })

  it('shows interventions with their rule, their evidence and their effect', () => {
    const tag = genuineTag(createNullArchiveWorld(42))
    const result = play(42, [wait, wait], { loopRepeatLimit: 100 }, (context) =>
      context.turn === 2
        ? [{ ruleId: 'R5', description: 'The tag was taken.', evidenceEventIds: [1], deltas: [{ entityId: tag.id, field: 'location', from: tag.fields.location, to: 'lostProperty' }] }]
        : [],
    )
    const replay = replayOf(result, 42)
    const turn = developerTurn(replay, 2)
    expect(turn.interventions).toHaveLength(1)
    expect(turn.interventions[0]).toMatchObject({ ruleId: 'R5', description: 'The tag was taken.', evidenceEventIds: [1] })
    expect(turn.changes).toEqual([{ entityId: tag.id, field: 'location', from: tag.fields.location, to: 'lostProperty' }])
    expect(developerTurn(replay, 1).interventions).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// What the agent has laid eyes on
// ---------------------------------------------------------------------------

describe('tilesSeenThrough', () => {
  const replay = replayOf(runMission({ seed: 42, agent: createBuiltInAgent() }), 42)

  it('is empty on turn 0 and only ever grows', () => {
    expect(tilesSeenThrough(replay, 0).size).toBe(0)
    let previous = 0
    for (let turn = 1; turn <= replay.lastTurn; turn++) {
      const size = tilesSeenThrough(replay, turn).size
      expect(size).toBeGreaterThanOrEqual(previous)
      previous = size
    }
    expect(previous).toBeGreaterThan(100)
  })

  it('is exactly the tiles that appeared in the agent\'s logged observations, with the terrain it saw', () => {
    const turn = 40
    const expected = new Map<string, string>()
    for (let t = 1; t <= turn; t++) {
      for (const tile of agentFacingTurn(replay, t).observation?.visibleTiles ?? []) expected.set(`${tile.position.x},${tile.position.y}`, tile.terrain)
    }
    expect(tilesSeenThrough(replay, turn)).toEqual(expected)
  })

  it('stays inside the map and never includes a tile the agent could not have seen (the vault is unseen until it opens)', () => {
    const early = tilesSeenThrough(replay, 20)
    expect(early.has('43,22')).toBe(false) // inside the vault: not seen yet
    for (const key of tilesSeenThrough(replay, replay.lastTurn).keys()) {
      const [x, y] = key.split(',').map(Number)
      expect(x).toBeGreaterThanOrEqual(0)
      expect(y).toBeGreaterThanOrEqual(0)
      expect(x).toBeLessThan(48)
      expect(y).toBeLessThan(32)
    }
  })
})

// ---------------------------------------------------------------------------
// Plain-English descriptions
// ---------------------------------------------------------------------------

describe('describeEvent and describeAction', () => {
  const config = createConfig()
  const samples: GameEvent[] = [
    { type: 'RunStarted', seq: 0, turn: 0, parameters: { seed: 5, missionId: 'null-archive', personality: 'neutral', config } },
    { type: 'ObservationMade', seq: 1, turn: 1, observation: { agentPosition: { x: 1, y: 1 }, visibleTiles: [], visibleEntities: [], inventory: [] } },
    { type: 'ActionChosen', seq: 2, turn: 1, action: { kind: 'move', direction: 'north' } },
    { type: 'ActionAccepted', seq: 3, turn: 1, chosenEventId: 2 },
    { type: 'ActionRejected', seq: 4, turn: 1, chosenEventId: 2, reason: 'blocked', detail: 'A wall blocks the way.' },
    { type: 'StateChanged', seq: 5, turn: 1, causeEventId: 2, changes: [{ entityId: 'agent', field: 'position', from: { x: 1, y: 1 }, to: { x: 1, y: 0 } }] },
    { type: 'FeedbackGiven', seq: 6, turn: 1, causeEventId: 2, feedback: { kind: 'consulted', sourceId: 'terminal', facts: { tagSlot: 'A1' } } },
    { type: 'ObjectiveCompleted', seq: 7, turn: 1, objectiveId: 'unlockVault', causeEventId: 2 },
    { type: 'GhostIntervention', seq: 8, turn: 1, ruleId: 'R3', evidenceEventIds: [1], description: 'The corridor shifted.' },
    { type: 'InterventionSuppressed', seq: 9, turn: 1, ruleId: 'R1', failedChecks: ['tagObtainable'], evidenceEventIds: [1], description: 'proposed change', findings: ['the genuine tag would be locked inside the vault'] },
    { type: 'LoopDetected', seq: 10, turn: 1, stateHash: 'abc', occurrences: 5 },
    { type: 'RunEnded', seq: 11, turn: 1, end: { outcome: 'timeout', reason: 'loop' }, turnsTaken: 1 },
  ]

  it('describes every kind of event in a sentence', () => {
    expect(new Set(samples.map((event) => event.type)).size).toBe(12)
    for (const event of samples) expect(describeEvent(event).length).toBeGreaterThan(8)
  })

  it('says what matters in each description', () => {
    const text = (type: GameEvent['type']) => describeEvent(samples.find((event) => event.type === type) as GameEvent)
    expect(text('ActionChosen')).toContain('move (direction north)')
    expect(text('ActionRejected')).toContain('blocked')
    expect(text('ActionRejected')).toContain('A wall blocks the way.')
    expect(text('RunEnded')).toContain('timeout (loop)')
    expect(text('GhostIntervention')).toContain('R3')
    expect(text('FeedbackGiven')).toContain('tagSlot=A1')
    expect(text('StateChanged')).toContain('agent.position')
  })

  it('describes each feedback kind', () => {
    const kinds = [
      { kind: 'inspected', itemId: 'tag-1', itemKind: 'clearanceTag', label: 'X', header: 'H1' },
      { kind: 'doorStatus', doorId: 'd', locked: true, requires: ['clearanceTag', 'code'], attemptsRemaining: 3 },
      { kind: 'doorUnlocked', doorId: 'd', attemptedCode: '1234' },
      { kind: 'clearanceRejected', doorId: 'd', attemptedCode: '1234' },
      { kind: 'codeIncorrect', doorId: 'd', attemptedCode: '1234', attemptsRemaining: 2 },
    ] as const
    for (const feedback of kinds) {
      const text = describeEvent({ type: 'FeedbackGiven', seq: 1, turn: 1, causeEventId: 0, feedback })
      expect(text).toMatch(/was told/)
      expect(text.length).toBeGreaterThan(20)
    }
  })

  it('describes plain actions without extra detail', () => {
    expect(describeAction({ kind: 'wait' })).toBe('wait')
    expect(describeAction({ kind: 'pickUp', targetId: 'tag-1' })).toBe('pickUp (targetId tag-1)')
    expect(describeAction({ kind: 'enterCode', objectId: 'vault-door', code: '1234' })).toContain('code 1234')
  })
})

describe('the types', () => {
  it('AgentFacingTurn cannot carry the engine-only fields (checked by the compiler)', () => {
    type Has<K extends string> = K extends keyof AgentFacingTurn ? true : false
    const checks: [Has<'changes'>, Has<'interventions'>, Has<'objectivesReached'>, Has<'end'>, Has<'parameters'>, Has<'seed'>] = [false, false, false, false, false, false]
    expect(checks.some(Boolean)).toBe(false)
  })
})
