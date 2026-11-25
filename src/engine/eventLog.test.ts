import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from './config'
import {
  EventLogError,
  LOG_FORMAT_VERSION,
  createEventRecorder,
  hashLog,
  parseLog,
  serialiseLog,
  validateLog,
} from './eventLog'
import type { GameEvent, NewEvent, RunParameters } from './types'

const PARAMETERS: RunParameters = {
  seed: 42,
  missionId: 'null-archive',
  personality: 'neutral',
  config: DEFAULT_CONFIG,
}

const start: NewEvent = { type: 'RunStarted', turn: 0, parameters: PARAMETERS }
const observe = (turn: number): NewEvent => ({
  type: 'ObservationMade',
  turn,
  observation: {
    agentPosition: { x: 1, y: 2 },
    visibleTiles: [{ position: { x: 1, y: 2 }, terrain: 'floor' }],
    visibleEntities: [{ id: 'terminal-1', kind: 'terminal', position: { x: 2, y: 2 }, facts: { label: 'INDEX' } }],
    inventory: [],
  },
})
const choose = (turn: number): NewEvent => ({ type: 'ActionChosen', turn, action: { kind: 'move', direction: 'north' } })
const end = (turn: number): NewEvent => ({
  type: 'RunEnded',
  turn,
  end: { outcome: 'timeout', reason: 'turnLimit' },
  turnsTaken: turn,
})

/** Builds a small but realistic finished log through the real recorder. */
function buildSampleLog(): readonly GameEvent[] {
  const recorder = createEventRecorder()
  recorder.append(start)
  recorder.append(observe(1))
  const chosen = recorder.append(choose(1))
  recorder.append({ type: 'ActionAccepted', turn: 1, chosenEventId: chosen.seq })
  recorder.append({
    type: 'StateChanged',
    turn: 1,
    causeEventId: chosen.seq,
    changes: [{ entityId: 'agent', field: 'position', from: { x: 1, y: 2 }, to: { x: 1, y: 1 } }],
  })
  recorder.append({
    type: 'GhostIntervention',
    turn: 1,
    ruleId: 'R3',
    evidenceEventIds: [chosen.seq],
    description: 'The corridor shifted.',
  })
  recorder.append({ type: 'InterventionSuppressed', turn: 2, ruleId: 'R1', failedChecks: ['tagObtainable'], evidenceEventIds: [1], description: 'proposed change', findings: ['the genuine tag would be locked inside the vault'] })
  recorder.append({ type: 'LoopDetected', turn: 2, stateHash: 'abc', occurrences: 4 })
  const second = recorder.append(choose(2))
  recorder.append({ type: 'ActionRejected', turn: 2, chosenEventId: second.seq, reason: 'blocked', detail: 'a wall' })
  recorder.append(end(2))
  return recorder.snapshot()
}

describe('recording events', () => {
  it('assigns IDs 0, 1, 2, ... in order', () => {
    const recorder = createEventRecorder()
    const first = recorder.append(start)
    const second = recorder.append(observe(1))
    const third = recorder.append(choose(1))
    expect([first.seq, second.seq, third.seq]).toEqual([0, 1, 2])
    expect(recorder.size).toBe(3)
  })

  it('returns the stored event with its type and data intact', () => {
    const recorder = createEventRecorder()
    recorder.append(start)
    const stored = recorder.append(choose(1))
    expect(stored).toEqual({ type: 'ActionChosen', turn: 1, seq: 1, action: { kind: 'move', direction: 'north' } })
  })

  it('lets later events point back at earlier ones by ID', () => {
    const log = buildSampleLog()
    const accepted = log.find((e) => e.type === 'ActionAccepted')
    expect(accepted && log[accepted.chosenEventId]?.type).toBe('ActionChosen')
  })

  it('requires RunStarted first', () => {
    const recorder = createEventRecorder()
    expect(() => recorder.append(observe(0))).toThrow(EventLogError)
    expect(recorder.size).toBe(0)
  })

  it('allows RunStarted only once', () => {
    const recorder = createEventRecorder()
    recorder.append(start)
    expect(() => recorder.append(start)).toThrow(/RunStarted may only be the first/)
  })

  it('does not let time go backwards, but allows several events in one turn', () => {
    const recorder = createEventRecorder()
    recorder.append(start)
    recorder.append(observe(5))
    recorder.append(choose(5))
    expect(() => recorder.append(choose(4))).toThrow(/back in time/)
  })

  it('rejects invalid turn numbers', () => {
    const recorder = createEventRecorder()
    recorder.append(start)
    expect(() => recorder.append(observe(-1))).toThrow(/invalid turn/)
    expect(() => recorder.append(observe(1.5))).toThrow(/invalid turn/)
  })

  it('accepts nothing after RunEnded, so a run ends exactly once', () => {
    const recorder = createEventRecorder()
    recorder.append(start)
    expect(recorder.ended).toBe(false)
    recorder.append(end(1))
    expect(recorder.ended).toBe(true)
    expect(() => recorder.append(observe(2))).toThrow(/after RunEnded/)
    expect(() => recorder.append(end(2))).toThrow(/after RunEnded/)
    expect(recorder.size).toBe(2)
  })

  it('does not record an event that fails the rules', () => {
    const recorder = createEventRecorder()
    recorder.append(start)
    expect(() => recorder.append(observe(-3))).toThrow()
    expect(recorder.snapshot()).toHaveLength(1)
  })

  it('hands out copies, so callers cannot edit the log from outside', () => {
    const recorder = createEventRecorder()
    recorder.append(start)
    const copy = recorder.snapshot() as GameEvent[]
    copy.push({ type: 'LoopDetected', seq: 99, turn: 0, stateHash: 'x', occurrences: 1 })
    copy.length = 0
    expect(recorder.size).toBe(1)
    expect(recorder.snapshot()).toHaveLength(1)
  })
})

describe('validateLog', () => {
  it('accepts a log built by the recorder', () => {
    expect(validateLog(buildSampleLog())).toEqual([])
  })

  it('flags an empty log when completeness is required', () => {
    expect(validateLog([])).toEqual(['the log is empty'])
    expect(validateLog([], { requireComplete: false })).toEqual([])
  })

  it('flags a log that never ended, unless told it may be unfinished', () => {
    const unfinished = buildSampleLog().slice(0, 3)
    expect(validateLog(unfinished)).toContain('the log does not end with RunEnded')
    expect(validateLog(unfinished, { requireComplete: false })).toEqual([])
  })

  it('flags gaps and duplicates in the event numbers', () => {
    const log = [...buildSampleLog()]
    const tampered = [log[0], log[2], ...log.slice(3)] as GameEvent[]
    expect(validateLog(tampered).join('\n')).toMatch(/has seq 2 \(expected 1\)/)
  })

  it('flags events in the wrong order', () => {
    const log = buildSampleLog()
    expect(validateLog([log[1], log[0], ...log.slice(2)] as GameEvent[]).length).toBeGreaterThan(0)
  })

  it('flags time going backwards', () => {
    const log = [...buildSampleLog()]
    log[3] = { ...(log[3] as GameEvent), turn: 0 }
    log[2] = { ...(log[2] as GameEvent), turn: 7 }
    expect(validateLog(log).join('\n')).toMatch(/back in time/)
  })

  it('flags events after RunEnded', () => {
    const recorder = createEventRecorder()
    recorder.append(start)
    recorder.append(end(1))
    const log = [...recorder.snapshot(), { type: 'LoopDetected', seq: 2, turn: 1, stateHash: 'x', occurrences: 1 } as GameEvent]
    expect(validateLog(log).join('\n')).toMatch(/after RunEnded/)
  })
})

describe('fingerprints (hashLog)', () => {
  it('is identical when the same events are built twice', () => {
    expect(hashLog(buildSampleLog())).toBe(hashLog(buildSampleLog()))
  })

  it('changes when any single detail changes', () => {
    const log = [...buildSampleLog()]
    const original = hashLog(log)

    const changedAction = [...log]
    changedAction[2] = { ...(log[2] as GameEvent), action: { kind: 'move', direction: 'south' } } as GameEvent
    expect(hashLog(changedAction)).not.toBe(original)

    const changedTurn = [...log]
    changedTurn[1] = { ...(log[1] as GameEvent), turn: 2 } as GameEvent
    expect(hashLog(changedTurn)).not.toBe(original)

    expect(hashLog(log.slice(0, -1))).not.toBe(original)
  })

  it('does not depend on the order keys were written in', () => {
    const a = createEventRecorder()
    a.append({ type: 'RunStarted', turn: 0, parameters: PARAMETERS })
    const b = createEventRecorder()
    b.append({ parameters: { config: DEFAULT_CONFIG, personality: 'neutral', missionId: 'null-archive', seed: 42 }, turn: 0, type: 'RunStarted' })
    expect(hashLog(a.snapshot())).toBe(hashLog(b.snapshot()))
  })

  it('is not changed by an optional field that is present but undefined', () => {
    const a = createEventRecorder()
    a.append(start)
    a.append({ type: 'ActionRejected', turn: 1, chosenEventId: 0, reason: 'blocked' })
    const b = createEventRecorder()
    b.append(start)
    b.append({ type: 'ActionRejected', turn: 1, chosenEventId: 0, reason: 'blocked', detail: undefined })
    expect(hashLog(a.snapshot())).toBe(hashLog(b.snapshot()))
  })
})

describe('saving and loading', () => {
  it('round-trips a log with an identical fingerprint', () => {
    const log = buildSampleLog()
    const restored = parseLog(serialiseLog(log))
    expect(restored).toEqual(log)
    expect(hashLog(restored)).toBe(hashLog(log))
  })

  it('produces the same text every time', () => {
    expect(serialiseLog(buildSampleLog())).toBe(serialiseLog(buildSampleLog()))
  })

  it('can load an unfinished log when told to', () => {
    const unfinished = buildSampleLog().slice(0, 4)
    expect(() => parseLog(serialiseLog(unfinished))).toThrow(EventLogError)
    expect(parseLog(serialiseLog(unfinished), { requireComplete: false })).toHaveLength(4)
  })

  it('rejects text that is not JSON', () => {
    expect(() => parseLog('not json {')).toThrow(/not valid JSON/)
  })

  it('rejects the wrong shape', () => {
    expect(() => parseLog('[]')).toThrow(EventLogError)
    expect(() => parseLog('null')).toThrow(EventLogError)
    expect(() => parseLog(JSON.stringify({ formatVersion: LOG_FORMAT_VERSION, events: 'nope' }))).toThrow(/must be a list/)
  })

  it('rejects an unsupported format version', () => {
    expect(() => parseLog(JSON.stringify({ formatVersion: 999, events: [] }))).toThrow(/Unsupported log format version 999/)
  })

  it('rejects unknown event types', () => {
    const text = JSON.stringify({ formatVersion: LOG_FORMAT_VERSION, events: [{ seq: 0, turn: 0, type: 'Banana' }] })
    expect(() => parseLog(text)).toThrow(/unknown type: Banana/)
  })

  it('rejects event types that merely inherit from Object (like "toString")', () => {
    const text = JSON.stringify({ formatVersion: LOG_FORMAT_VERSION, events: [{ seq: 0, turn: 0, type: 'toString' }] })
    expect(() => parseLog(text)).toThrow(/unknown type/)
  })

  it('rejects non-object events and missing numbers', () => {
    expect(() => parseLog(JSON.stringify({ formatVersion: LOG_FORMAT_VERSION, events: [5] }))).toThrow(/not an object/)
    expect(() =>
      parseLog(JSON.stringify({ formatVersion: LOG_FORMAT_VERSION, events: [{ type: 'RunStarted' }] })),
    ).toThrow(/numeric seq and turn/)
  })

  it('rejects a loaded log that breaks the ordering rules', () => {
    const log = buildSampleLog()
    const reordered = [log[1], log[0], ...log.slice(2)]
    expect(() => parseLog(JSON.stringify({ formatVersion: LOG_FORMAT_VERSION, events: reordered }))).toThrow(
      /breaks the rules/,
    )
  })
})
