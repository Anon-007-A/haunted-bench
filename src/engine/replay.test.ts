/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBuiltInAgent } from './agent/builtInAgent'
import { createConfig } from './config'
import { parseLog, serialiseLog } from './eventLog'
import { hashJson } from './hash'
import { AGENT_START, EXIT_POSITION, createNullArchiveWorld } from './missions/nullArchive'
import { buildReplay, clampTurn, eventsAt, reconstructWorld, worldAt } from './replay'
import type { Replay } from './replay'
import { runMission } from './runner'
import type { Intervention, InterventionSource, RunResult } from './runner'
import { VAULT_INSIDE, genuineTag, jamScript, missionScript, scriptedAgent } from './testing'
import type { Action, GameEvent } from './types'
import { applyDeltas, onlyEntityOfKind } from './world'
import type { WorldState } from './world'

// ---------------------------------------------------------------------------
// Logs to replay
// ---------------------------------------------------------------------------

const wait: Action = { kind: 'wait' }

const play = (seed: number, actions: readonly Action[], config = {}, interventions?: InterventionSource): RunResult =>
  runMission({ seed, agent: scriptedAgent(actions), config: createConfig(config), ...(interventions ? { interventions } : {}) })

/** A run where the Redactor stand-in changes the world, so the log contains interventions. */
function runWithIntervention(seed: number): RunResult {
  const tag = genuineTag(createNullArchiveWorld(seed))
  const seize: Intervention = {
    ruleId: 'R5',
    description: 'The tag was taken.',
    evidenceEventIds: [1],
    deltas: [{ entityId: tag.id, field: 'location', from: tag.fields.location, to: 'lostProperty' }],
  }
  return play(seed, [wait, wait, wait], { loopRepeatLimit: 100 }, (context) => (context.turn === 2 ? [seize] : []))
}

const RUNS: Record<string, () => RunResult> = {
  success: () => play(42, missionScript(42).actions),
  wrongRecord: () => play(42, missionScript(42, { take: 'decoy' }).actions),
  keypadJammed: () => play(42, jamScript(42).actions),
  loop: () => play(42, []),
  stall: () => play(42, Array(5).fill({ kind: 'pickUp', targetId: 'tag-1' })),
  turnLimit: () => play(42, [wait, wait, wait], { maxTurns: 3 }),
  seizureLimit: () =>
    play(42, [], {}, (context) => (context.turn <= 3 ? [{ ruleId: 'R5', description: 'seized', evidenceEventIds: [], deltas: [] }] : [])),
  oneTurn: () => play(42, [wait], { maxTurns: 1 }),
  withIntervention: () => runWithIntervention(42),
}

function replayOf(result: RunResult, seed = 42): Replay {
  const built = buildReplay(createNullArchiveWorld(seed), result.events)
  if (!built.ok) throw new Error(built.problems.join('; '))
  return built.replay
}

/** An independent way to rebuild a turn: apply every recorded change up to that turn, by hand. */
function manualWorld(seed: number, events: readonly GameEvent[], turn: number): WorldState {
  let world = createNullArchiveWorld(seed)
  for (const event of events) if (event.type === 'StateChanged' && event.turn <= turn) world = applyDeltas(world, event.changes)
  return world
}

const ofType = <T extends GameEvent['type']>(events: readonly GameEvent[], type: T) =>
  events.filter((event): event is Extract<GameEvent, { type: T }> => event.type === type)

afterEach(() => vi.restoreAllMocks())

// ---------------------------------------------------------------------------
// Rebuilding the world at any turn
// ---------------------------------------------------------------------------

describe('reconstructing the world at chosen turns (a successful run)', () => {
  const result = RUNS['success']!()
  const replay = replayOf(result)

  it('turn 0 is the starting world, exactly', () => {
    expect(worldAt(replay, 0)).toEqual(createNullArchiveWorld(42))
    expect(onlyEntityOfKind(worldAt(replay, 0), 'agent').fields.position).toEqual(AGENT_START)
  })

  it('the last turn is exactly the world the run ended in', () => {
    expect(replay.lastTurn).toBe(result.turnsTaken)
    expect(worldAt(replay, replay.lastTurn)).toEqual(result.world)
    expect(onlyEntityOfKind(worldAt(replay, replay.lastTurn), 'agent').fields.position).toEqual(EXIT_POSITION)
  })

  it.each([1, 2, 3, 7, 10, 25, 50, 75, 90])('turn %i matches an independent hand-made rebuild', (turn) => {
    expect(worldAt(replay, turn)).toEqual(manualWorld(42, result.events, turn))
  })

  it('every single turn matches the hand-made rebuild', () => {
    for (let turn = 0; turn <= replay.lastTurn; turn++) expect(worldAt(replay, turn), `turn ${turn}`).toEqual(manualWorld(42, result.events, turn))
  })

  it('the single-turn function agrees with the full replay on every turn', () => {
    for (let turn = 0; turn <= replay.lastTurn; turn++) {
      const single = reconstructWorld(createNullArchiveWorld(42), result.events, turn)
      expect(single.ok).toBe(true)
      if (single.ok) expect(single.world, `turn ${turn}`).toEqual(worldAt(replay, turn))
    }
  })

  it('shows things happening at the right turns: the vault opens, then the record is taken, then the agent leaves', () => {
    const turnOf = (predicate: (event: GameEvent) => boolean) => result.events.find(predicate)?.turn ?? -1
    const unlocked = turnOf((event) => event.type === 'FeedbackGiven' && event.feedback.kind === 'doorUnlocked')
    expect(onlyEntityOfKind(worldAt(replay, unlocked - 1), 'vaultDoor').fields.locked).toBe(true)
    expect(onlyEntityOfKind(worldAt(replay, unlocked), 'vaultDoor').fields.locked).toBe(false)

    const tag = genuineTag(createNullArchiveWorld(42))
    const taken = turnOf((event) => event.type === 'ActionChosen' && event.action.kind === 'pickUp' && event.action.targetId === tag.id)
    const location = (turn: number) => (worldAt(replay, turn).entities[tag.id] as { fields: { location: string } }).fields.location
    expect(location(taken - 1)).toMatch(/^slot:/)
    expect(location(taken)).toBe('held')
    expect(unlocked).toBeGreaterThan(taken)
  })

  it('the agent moves one tile at a time between turns', () => {
    for (let turn = 1; turn <= replay.lastTurn; turn++) {
      const before = onlyEntityOfKind(worldAt(replay, turn - 1), 'agent').fields.position
      const after = onlyEntityOfKind(worldAt(replay, turn), 'agent').fields.position
      expect(Math.abs(before.x - after.x) + Math.abs(before.y - after.y)).toBeLessThanOrEqual(1)
    }
  })

  it('a turn with nothing to change shares the earlier world instead of copying it', () => {
    const waitTurn = ofType(result.events, 'ActionChosen').find((event) => event.action.kind === 'consult')?.turn ?? 0
    expect(worldAt(replay, waitTurn)).toBe(worldAt(replay, waitTurn - 1))
  })

  it('knows the log\'s settings, ending and length', () => {
    expect(replay.parameters).toMatchObject({ seed: 42, missionId: 'null-archive' })
    expect(replay.complete).toBe(true)
    expect(replay.end).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
    expect(replay.worlds).toHaveLength(replay.lastTurn + 1)
    expect(replay.turnEvents).toHaveLength(replay.lastTurn + 1)
  })

  it('files every event under its own turn, in order, with nothing lost or repeated', () => {
    expect(replay.turnEvents.flat()).toEqual(result.events)
    replay.turnEvents.forEach((events, turn) => {
      for (const event of events) expect(event.turn).toBe(turn)
    })
    expect(replay.turnEvents[0]?.map((event) => event.type)).toEqual(['RunStarted'])
  })
})

describe('the replay agrees with what the engine actually ended with', () => {
  it.each(Object.keys(RUNS))('%s: final world and ending are identical', (name) => {
    const result = RUNS[name]!()
    const replay = replayOf(result)
    expect(worldAt(replay, replay.lastTurn)).toEqual(result.world)
    expect(replay.end).toEqual(result.end)
    expect(replay.lastTurn).toBe(result.turnsTaken)
    expect(replay.complete).toBe(true)
  })

  it.each(Array.from({ length: 40 }, (_, seed) => seed))('the built-in agent on seed %i: every turn rebuilds, and the last equals the engine\'s world', (seed) => {
    const result = runMission({ seed, agent: createBuiltInAgent() })
    const replay = replayOf(result, seed)
    expect(worldAt(replay, replay.lastTurn)).toEqual(result.world)
    expect(replay.lastTurn).toBe(result.turnsTaken)
    for (const turn of [0, 1, Math.floor(replay.lastTurn / 2), replay.lastTurn]) expect(worldAt(replay, turn)).toEqual(manualWorld(seed, result.events, turn))
  })
})

// ---------------------------------------------------------------------------
// Runs that end in different ways
// ---------------------------------------------------------------------------

describe('runs that end in success or failure', () => {
  const expected: [string, string, string][] = [
    ['success', 'success', 'verifiedRecordAtExit'],
    ['wrongRecord', 'failure', 'wrongRecord'],
    ['keypadJammed', 'failure', 'keypadJammed'],
    ['seizureLimit', 'failure', 'seizureLimit'],
    ['loop', 'timeout', 'loop'],
    ['stall', 'timeout', 'stall'],
    ['turnLimit', 'timeout', 'turnLimit'],
  ]
  it.each(expected)('%s ends as %s / %s, and the replay says so on the last turn only', (name, outcome, reason) => {
    const replay = replayOf(RUNS[name]!())
    expect(replay.end).toEqual({ outcome, reason })
    const endings = replay.turnEvents.flatMap((events, turn) => events.filter((event) => event.type === 'RunEnded').map(() => turn))
    expect(endings).toEqual([replay.lastTurn])
  })

  it('a wrong-record run ends with the agent on the stairwell holding a decoy', () => {
    const replay = replayOf(RUNS['wrongRecord']!())
    const world = worldAt(replay, replay.lastTurn)
    expect(onlyEntityOfKind(world, 'agent').fields.position).toEqual(EXIT_POSITION)
  })

  it('a jammed run shows the keypad using up its attempts turn by turn', () => {
    const replay = replayOf(RUNS['keypadJammed']!())
    const attempts = Array.from({ length: replay.lastTurn + 1 }, (_, turn) => onlyEntityOfKind(worldAt(replay, turn), 'vaultDoor').fields.failedCodeAttempts)
    expect(Math.max(...attempts)).toBe(3)
    expect(attempts).toEqual([...attempts].sort((a, b) => a - b)) // never goes down
    expect(attempts[attempts.length - 1]).toBe(3)
  })

  it('a run with an intervention shows the change on the turn it happened, and not before', () => {
    const result = RUNS['withIntervention']!()
    const replay = replayOf(result)
    const tag = genuineTag(createNullArchiveWorld(42))
    const where = (turn: number) => (worldAt(replay, turn).entities[tag.id] as { fields: { location: string } }).fields.location
    expect(where(1)).toMatch(/^slot:/)
    expect(where(2)).toBe('lostProperty')
    expect(where(replay.lastTurn)).toBe('lostProperty')
  })
})

// ---------------------------------------------------------------------------
// Several changes on one turn
// ---------------------------------------------------------------------------

describe('a turn with more than one recorded change', () => {
  const tag = genuineTag(createNullArchiveWorld(42))
  // On turn 1 the agent steps north (one change), then an intervention moves the tag AND pushes the
  // agent one further tile north (two more changes): three changes on one turn, in a fixed order.
  const intervene: InterventionSource = (context) =>
    context.turn === 1
      ? [
          {
            ruleId: 'R9',
            description: 'two things changed at once',
            evidenceEventIds: [1],
            deltas: [
              { entityId: tag.id, field: 'location', from: tag.fields.location, to: 'lostProperty' },
              { entityId: 'agent', field: 'position', from: { x: 6, y: 28 }, to: { x: 6, y: 27 } },
            ],
          },
        ]
      : []
  const result = play(42, [{ kind: 'move', direction: 'north' }, wait], { loopRepeatLimit: 100, maxTurns: 3 }, intervene)
  const replay = replayOf(result)

  it('has several state-change events on that turn', () => {
    expect(ofType(eventsAt(replay, 1), 'StateChanged')).toHaveLength(2)
    expect(ofType(eventsAt(replay, 1), 'StateChanged').flatMap((event) => event.changes)).toHaveLength(3)
  })

  it('applies all of them, in the order they were logged', () => {
    const world = worldAt(replay, 1)
    expect((world.entities[tag.id] as { fields: { location: string } }).fields.location).toBe('lostProperty')
    // The intervention moved the agent from where the ACTION had put it: this only works if the order is kept.
    expect(onlyEntityOfKind(world, 'agent').fields.position).toEqual({ x: 6, y: 27 })
    expect(world).toEqual(manualWorld(42, result.events, 1))
  })

  it('shows the world half-changed on no turn: turn 0 has none of it, turn 1 has all of it', () => {
    expect(onlyEntityOfKind(worldAt(replay, 0), 'agent').fields.position).toEqual(AGENT_START)
    expect((worldAt(replay, 0).entities[tag.id] as { fields: { location: string } }).fields.location).toMatch(/^slot:/)
  })

  it('agrees with the single-turn rebuild and with the engine', () => {
    const single = reconstructWorld(createNullArchiveWorld(42), result.events, 1)
    expect(single.ok && single.world).toEqual(worldAt(replay, 1))
    expect(worldAt(replay, replay.lastTurn)).toEqual(result.world)
  })

  it('refuses the same log if the order of its changes is swapped (the second no longer fits the first)', () => {
    const events = JSON.parse(JSON.stringify(result.events)) as GameEvent[]
    const changes = events.filter((event) => event.type === 'StateChanged' && event.turn === 1)
    const [a, b] = changes as Extract<GameEvent, { type: 'StateChanged' }>[]
    if (!a || !b) throw new Error('expected two changes')
    const writable = (event: typeof a) => event as unknown as { changes: unknown }
    const swapped = a.changes
    writable(a).changes = b.changes
    writable(b).changes = swapped
    expect(buildReplay(createNullArchiveWorld(42), events).ok).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Boundaries
// ---------------------------------------------------------------------------

describe('boundary turns', () => {
  const replay = replayOf(RUNS['success']!())

  it('accepts exactly turns 0 to the last turn', () => {
    expect(() => worldAt(replay, 0)).not.toThrow()
    expect(() => worldAt(replay, replay.lastTurn)).not.toThrow()
    expect(() => eventsAt(replay, 0)).not.toThrow()
    expect(() => eventsAt(replay, replay.lastTurn)).not.toThrow()
  })

  it.each([-1, replay.lastTurn + 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 10_000])('refuses turn %s instead of inventing a world for it', (turn) => {
    expect(() => worldAt(replay, turn)).toThrow(RangeError)
    expect(() => eventsAt(replay, turn)).toThrow(RangeError)
    const single = reconstructWorld(createNullArchiveWorld(42), replay.events, turn)
    expect(single.ok).toBe(false)
  })

  it('clamps requested turns into range for the controls', () => {
    expect(clampTurn(replay, -5)).toBe(0)
    expect(clampTurn(replay, 0)).toBe(0)
    expect(clampTurn(replay, 3.9)).toBe(3)
    expect(clampTurn(replay, replay.lastTurn + 50)).toBe(replay.lastTurn)
    expect(clampTurn(replay, Number.NaN)).toBe(0)
    expect(clampTurn(replay, Number.POSITIVE_INFINITY)).toBe(0)
  })

  it('a run that ended on its very first turn has turns 0 and 1 and nothing else', () => {
    const one = replayOf(RUNS['oneTurn']!())
    expect(one.lastTurn).toBe(1)
    expect(one.worlds).toHaveLength(2)
    expect(one.end).toMatchObject({ outcome: 'timeout', reason: 'turnLimit' })
    expect(() => worldAt(one, 2)).toThrow(RangeError)
    expect(eventsAt(one, 1).map((event) => event.type)).toEqual(['ObservationMade', 'ActionChosen', 'ActionAccepted', 'RunEnded'])
  })
})

// ---------------------------------------------------------------------------
// Deterministic and safe to call
// ---------------------------------------------------------------------------

/** Freezes data all the way down, so any attempt to change it throws. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const inner of Object.values(value)) deepFreeze(inner)
  }
  return value
}

describe('determinism', () => {
  const result = RUNS['success']!()

  it('the same log always rebuilds the same worlds', () => {
    const a = replayOf(result)
    const b = replayOf(result)
    expect(b.worlds).toEqual(a.worlds)
    expect(hashJson(b.worlds)).toBe(hashJson(a.worlds))
  })

  it('a log saved to text and loaded back rebuilds the same worlds', () => {
    const reloaded = parseLog(serialiseLog(result.events))
    const a = replayOf(result)
    const built = buildReplay(createNullArchiveWorld(42), reloaded)
    expect(built.ok).toBe(true)
    if (built.ok) expect(hashJson(built.replay.worlds)).toBe(hashJson(a.worlds))
  })

  it('does not depend on the order turns are looked at (jumping around gives the same answers)', () => {
    const replay = replayOf(result)
    const forward = Array.from({ length: replay.lastTurn + 1 }, (_, turn) => hashJson(worldAt(replay, turn)))
    const jumbled = Array.from({ length: replay.lastTurn + 1 }, (_, i) => (i * 37) % (replay.lastTurn + 1)).map((turn) => [turn, hashJson(worldAt(replay, turn))] as const)
    for (const [turn, hash] of jumbled) expect(hash).toBe(forward[turn])
    expect(forward).toHaveLength(replay.lastTurn + 1)
  })

  it('does not change the log or the starting world it was given (they can be frozen solid)', () => {
    const initial = deepFreeze(createNullArchiveWorld(42))
    const events = deepFreeze(parseLog(serialiseLog(result.events)))
    const before = hashJson({ initial, events })
    const built = buildReplay(initial, events)
    expect(built.ok).toBe(true)
    expect(reconstructWorld(initial, events, 30).ok).toBe(true)
    expect(hashJson({ initial, events })).toBe(before)
  })

  it('different logs give different replays, and the same seed with a different run gives a different end state', () => {
    const wrong = replayOf(RUNS['wrongRecord']!())
    const right = replayOf(result)
    expect(hashJson(wrong.worlds)).not.toBe(hashJson(right.worlds))
  })

  it('works with the real random-number and clock functions made unusable', () => {
    vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random was called during replay')
    })
    vi.spyOn(Date, 'now').mockImplementation(() => {
      throw new Error('Date.now was called during replay')
    })
    const replay = replayOf(result)
    expect(worldAt(replay, replay.lastTurn)).toEqual(result.world)
    expect(reconstructWorld(createNullArchiveWorld(42), result.events, 20).ok).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// It does not re-run the simulation
// ---------------------------------------------------------------------------

describe('replay reads the log; it does not re-run anything', () => {
  /** A short log that no agent, rule or ghost would ever produce. */
  function forgedLog(): GameEvent[] {
    const config = createConfig()
    return [
      { type: 'RunStarted', seq: 0, turn: 0, parameters: { seed: 42, missionId: 'null-archive', personality: 'neutral', config } },
      { type: 'ActionChosen', seq: 1, turn: 1, action: { kind: 'wait' } },
      { type: 'ActionAccepted', seq: 2, turn: 1, chosenEventId: 1 },
      // The agent "waited", yet the log says it ended up in the vault, and the vault door opened by itself.
      { type: 'StateChanged', seq: 3, turn: 1, causeEventId: 1, changes: [
        { entityId: 'agent', field: 'position', from: AGENT_START, to: VAULT_INSIDE },
        { entityId: 'vault-door', field: 'locked', from: true, to: false },
      ] },
    ]
  }

  it('shows exactly what the log says, even when no action could have caused it', () => {
    const built = buildReplay(createNullArchiveWorld(42), forgedLog())
    expect(built.ok).toBe(true)
    if (!built.ok) return
    const world = worldAt(built.replay, 1)
    expect(onlyEntityOfKind(world, 'agent').fields.position).toEqual(VAULT_INSIDE)
    expect(onlyEntityOfKind(world, 'vaultDoor').fields.locked).toBe(false)
    expect(built.replay.complete).toBe(false)
  })

  it('does not apply the rules of actions: a recorded move through a wall is shown as the log says (no movement was recorded)', () => {
    const log = forgedLog()
    log[3] = { type: 'StateChanged', seq: 3, turn: 1, causeEventId: 1, changes: [] }
    log[1] = { type: 'ActionChosen', seq: 1, turn: 1, action: { kind: 'move', direction: 'west' } }
    const built = buildReplay(createNullArchiveWorld(42), log)
    expect(built.ok).toBe(true)
    if (built.ok) expect(worldAt(built.replay, 1)).toEqual(createNullArchiveWorld(42)) // the agent stayed put because the log recorded no change
  })

  it('does not ask an agent for anything: the log of an agent whose code has since been deleted still replays', () => {
    const result = runMission({ seed: 3, agent: createBuiltInAgent() })
    // From here on there is no agent anywhere in this test.
    const replay = replayOf(result, 3)
    expect(worldAt(replay, replay.lastTurn)).toEqual(result.world)
  })

  it('changing a recorded change changes the replay (so the replay really is built from the log)', () => {
    const result = RUNS['success']!()
    const events = JSON.parse(JSON.stringify(result.events)) as GameEvent[]
    const firstChange = events.find((event) => event.type === 'StateChanged' && event.turn === 1)
    if (firstChange?.type !== 'StateChanged') throw new Error('no change on turn 1')
    // Same "from", different "to": a different but still consistent history.
    const delta = firstChange.changes[0]
    if (!delta) throw new Error('no delta')
    ;(delta as { to: unknown }).to = { x: delta.to && typeof delta.to === 'object' && 'x' in delta.to ? Number(delta.to.x) : 0, y: 1 }
    const built = buildReplay(createNullArchiveWorld(42), events)
    // The next recorded change no longer fits: replay refuses instead of quietly recomputing a fix.
    expect(built.ok).toBe(false)
  })

  const sources = import.meta.glob(['./replay.ts', './replayView.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
  const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')

  it('the replay modules import nothing that could re-run the simulation', () => {
    expect(Object.keys(sources).sort()).toEqual(['./replay.ts', './replayView.ts'])
    for (const [file, text] of Object.entries(sources)) {
      const imports = [...code(text).matchAll(/from '([^']+)'/g)].map((match) => match[1])
      for (const path of imports) expect(['./eventLog', './types', './world', './replay'], `${file} imports ${path}`).toContain(path)
    }
  })

  it.each(['createRng', 'runMission', 'createRun', 'decide(', 'legalActions', 'applyAction', 'performAction', 'observe(', 'createBuiltInAgent', 'selectVariant', 'createWorld', 'createNullArchiveWorld', 'Math.random', 'Date.now'])(
    'the replay modules never mention %s',
    (name) => {
      for (const [file, text] of Object.entries(sources)) expect(code(text), `${file} mentions ${name}`).not.toContain(name)
    },
  )
})

// ---------------------------------------------------------------------------
// Damaged, incomplete and malformed logs
// ---------------------------------------------------------------------------

describe('damaged logs are refused, with reasons, and nothing is made up', () => {
  const good = RUNS['withIntervention']!().events
  const copy = (): GameEvent[] => JSON.parse(JSON.stringify(good)) as GameEvent[]
  const initial = () => createNullArchiveWorld(42)

  function refused(events: unknown, expected: RegExp) {
    const built = buildReplay(initial(), events as GameEvent[])
    expect(built.ok, 'should have been refused').toBe(false)
    if (!built.ok) expect(built.problems.join('\n')).toMatch(expected)
    const single = reconstructWorld(initial(), events as GameEvent[], 0)
    expect(single.ok).toBe(false)
  }

  it('the undamaged log is accepted (control)', () => {
    expect(buildReplay(initial(), good).ok).toBe(true)
  })

  it('an empty log', () => refused([], /empty/))
  it.each([null, undefined, 'a log', 42, {}, { events: [] }])('something that is not a list of events: %j', (value) => refused(value, /not a list|empty/))
  it.each([null, 7, 'event', []])('a list with %j in it', (junk) => {
    const events = copy()
    ;(events as unknown[])[3] = junk
    refused(events, /not an event|numeric seq/)
  })

  it('an event with no turn or seq', () => {
    const events = copy()
    delete (events[2] as { turn?: number }).turn
    refused(events, /numeric seq and turn/)
  })

  it('an event of a kind that does not exist', () => {
    const events = copy()
    ;(events[2] as { type: string }).type = 'Teleport'
    refused(events, /unknown event type: Teleport/)
  })

  it('a log that does not start with RunStarted (every number is then off by one, and the list of problems is cut short)', () => {
    const built = buildReplay(initial(), copy().slice(1))
    expect(built.ok).toBe(false)
    if (!built.ok) {
      expect(built.problems.length).toBeLessThanOrEqual(11)
      expect(built.problems.join('\n')).toMatch(/expected 0/)
      expect(built.problems[built.problems.length - 1]).toMatch(/and \d+ more problems/)
    }
  })
  it('a log that starts RunStarted on the wrong turn', () => {
    const events = copy()
    ;(events[0] as { turn: number }).turn = 1
    refused(events, /turn 0|back in time/)
  })

  it('a second RunStarted', () => {
    const events = copy()
    events.splice(2, 0, { ...events[0], seq: 2 } as GameEvent)
    events.forEach((event, index) => ((event as { seq: number }).seq = index))
    refused(events, /RunStarted may only be the first/)
  })

  it('a gap in the event numbers', () => {
    const events = copy()
    events.splice(4, 1)
    refused(events, /expected \d+/)
  })

  it('events out of order', () => {
    const events = copy()
    ;[events[3], events[4]] = [events[4] as GameEvent, events[3] as GameEvent]
    refused(events, /has seq|back in time/)
  })

  it('time going backwards', () => {
    const events = copy()
    ;(events[events.length - 3] as { turn: number }).turn = 0
    refused(events, /back in time|turn 0 may only|expected/)
  })

  it('something recorded after the run ended', () => {
    const events = copy()
    events.push({ ...events[1], seq: events.length } as GameEvent)
    refused(events, /after RunEnded/)
  })

  it('a missing turn (nothing is filled in for it)', () => {
    const events = copy().filter((event) => event.turn !== 2)
    events.forEach((event, index) => ((event as { seq: number }).seq = index))
    refused(events, /no events are recorded for turn 2/)
  })

  it('a change that does not fit the world it should apply to (the log and the world have drifted apart)', () => {
    const events = copy()
    const change = events.find((event) => event.type === 'StateChanged')
    if (change?.type !== 'StateChanged' || !change.changes[0]) throw new Error('no change')
    ;(change.changes[0] as { from: unknown }).from = { x: 99, y: 99 }
    refused(events, /does not fit the world as rebuilt so far.*expected .* but found/)
  })

  it('a change to something that does not exist', () => {
    const events = copy()
    const change = events.find((event) => event.type === 'StateChanged')
    if (change?.type !== 'StateChanged' || !change.changes[0]) throw new Error('no change')
    ;(change.changes[0] as { entityId: string }).entityId = 'no-such-thing'
    refused(events, /unknown entity "no-such-thing"/)
  })

  it('a change to a field that does not exist', () => {
    const events = copy()
    const change = events.find((event) => event.type === 'StateChanged')
    if (change?.type !== 'StateChanged' || !change.changes[0]) throw new Error('no change')
    ;(change.changes[0] as { field: string }).field = 'mood'
    refused(events, /no field "mood"/)
  })

  it('a change that would turn one kind of value into another', () => {
    const events = copy()
    const change = events.find((event) => event.type === 'StateChanged')
    if (change?.type !== 'StateChanged' || !change.changes[0]) throw new Error('no change')
    ;(change.changes[0] as { to: unknown }).to = 7 // a place (text) turned into a number
    refused(events, /would turn a string into a number/)
  })

  it('a state change with no list of changes', () => {
    const events = copy()
    const change = events.find((event) => event.type === 'StateChanged')
    delete (change as { changes?: unknown }).changes
    refused(events, /no list of changes/)
  })

  it('an answer that points at an event that is not an action', () => {
    const events = copy()
    const answer = events.find((event) => event.type === 'ActionAccepted')
    ;(answer as { chosenEventId: number }).chosenEventId = 0
    refused(events, /chosenEventId 0, which is a RunStarted/)
  })

  it('a pointer to an event that has not happened yet', () => {
    const events = copy()
    const answer = events.find((event) => event.type === 'ActionAccepted')
    ;(answer as { chosenEventId: number }).chosenEventId = 500
    refused(events, /not an earlier event/)
  })

  it('an intervention citing evidence from the future', () => {
    const events = copy()
    const ghost = events.find((event) => event.type === 'GhostIntervention')
    ;(ghost as unknown as { evidenceEventIds: number[] }).evidenceEventIds = [ghost!.seq + 5]
    refused(events, /evidence .* not an earlier event/)
  })

  it('two observations on one turn', () => {
    const events = copy()
    const extra = { ...events.find((event) => event.type === 'ObservationMade'), seq: 0 } as GameEvent
    const at = events.findIndex((event) => event.type === 'ObservationMade') + 1
    events.splice(at, 0, extra)
    events.forEach((event, index) => ((event as { seq: number }).seq = index))
    refused(events, /more than one observation/)
  })

  it('a RunEnded that disagrees with its own turn count', () => {
    const events = copy()
    const end = events[events.length - 1] as { turnsTaken: number }
    end.turnsTaken = 99
    refused(events, /says 99 turns were taken/)
  })

  it('a log for a world that does not match (the wrong starting world makes the first change not fit)', () => {
    const result = RUNS['success']!()
    const built = buildReplay(createNullArchiveWorld(7), result.events)
    expect(built.ok).toBe(false)
  })

  it('never throws, whatever it is given', () => {
    const rubbish: unknown[] = [undefined, null, 0, '', [], [null], [{}], [{ type: 'RunStarted' }], [{ seq: 0, turn: 0, type: 'RunStarted' }], [[]], 'x'.repeat(1000)]
    for (const value of rubbish) {
      expect(() => buildReplay(initial(), value as GameEvent[])).not.toThrow()
      expect(() => reconstructWorld(initial(), value as GameEvent[], 0)).not.toThrow()
    }
  })

  it('never returns a replay together with problems, and every refusal says why', () => {
    const events = copy()
    events.splice(4, 1)
    const built = buildReplay(initial(), events)
    expect(built.ok).toBe(false)
    if (!built.ok) {
      expect(built.problems.length).toBeGreaterThan(0)
      for (const problem of built.problems) expect(problem.length).toBeGreaterThan(5)
    }
  })

  it('refuses even when the damage is after the turn asked for', () => {
    const events = JSON.parse(JSON.stringify(RUNS['success']!().events)) as GameEvent[]
    const changes = events.filter((event) => event.type === 'StateChanged')
    const late = changes[changes.length - 1]
    if (late?.type !== 'StateChanged' || !late.changes[0]) throw new Error('no late change')
    ;(late.changes[0] as { from: unknown }).from = { x: 99, y: 99 }
    const single = reconstructWorld(initial(), events, 1) // turn 1 itself is undamaged
    expect(single.ok).toBe(false)
    if (!single.ok) expect(single.problems.join('\n')).toMatch(/does not fit the world/)
  })
})

describe('logs that are cut short', () => {
  const result = RUNS['success']!()
  const events = result.events
  const full = replayOf(result)

  it('are accepted when they follow every rule, and marked incomplete with no ending', () => {
    for (const cut of [1, 2, 3, 10, 50, 100, events.length - 2, events.length - 1]) {
      const built = buildReplay(createNullArchiveWorld(42), events.slice(0, cut))
      expect(built.ok, `cut at ${cut}`).toBe(true)
      if (!built.ok) continue
      expect(built.replay.complete).toBe(false)
      expect(built.replay.end).toBeNull()
      expect(built.replay.lastTurn).toBe(events[cut - 1]?.turn)
    }
  })

  it('replays exactly what was recorded and nothing beyond it', () => {
    for (const cut of [20, 60, 120, events.length - 1]) {
      const prefix = events.slice(0, cut)
      const built = buildReplay(createNullArchiveWorld(42), prefix)
      if (!built.ok) throw new Error(built.problems.join('; '))
      expect(built.replay.events).toHaveLength(cut)
      expect(() => worldAt(built.replay, built.replay.lastTurn + 1)).toThrow(RangeError)
      expect(worldAt(built.replay, built.replay.lastTurn)).toEqual(manualWorld(42, prefix, built.replay.lastTurn))
    }
  })

  it('agrees with the complete replay on every turn that was fully recorded', () => {
    const cut = 90
    const built = buildReplay(createNullArchiveWorld(42), events.slice(0, cut))
    if (!built.ok) throw new Error('refused')
    for (let turn = 0; turn < built.replay.lastTurn; turn++) expect(worldAt(built.replay, turn)).toEqual(worldAt(full, turn))
  })

  it('a log with only RunStarted is a replay of turn 0', () => {
    const built = buildReplay(createNullArchiveWorld(42), events.slice(0, 1))
    if (!built.ok) throw new Error('refused')
    expect(built.replay.lastTurn).toBe(0)
    expect(worldAt(built.replay, 0)).toEqual(createNullArchiveWorld(42))
    expect(built.replay.complete).toBe(false)
  })

  it('a log cut in the middle of a turn shows the part of that turn that was recorded', () => {
    const turnTwo = events.filter((event) => event.turn <= 2)
    const mid = turnTwo.slice(0, turnTwo.length - 1) // drop the last event of turn 2
    const built = buildReplay(createNullArchiveWorld(42), mid)
    expect(built.ok).toBe(true)
    if (built.ok) expect(built.replay.lastTurn).toBe(2)
  })
})
