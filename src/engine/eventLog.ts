// The event log: the single source of truth for what happened in a run.
//
// How to think about it: it is a diary the engine writes as it goes and never
// edits afterwards. Replay, scoring and the results screen all read this diary.
// Nothing else is allowed to be a second source of truth.
//
// The log enforces its own rules, so mistakes show up immediately:
//   - the first event is RunStarted
//   - events are numbered 0, 1, 2, ... with no gaps (the number is the event's ID)
//   - time (the turn number) never goes backwards
//   - nothing is written after RunEnded, and a run ends exactly once

import { canonicalStringify, hashString } from './hash'
import type { EventType, GameEvent, NewEvent } from './types'

export const LOG_FORMAT_VERSION = 1

export class EventLogError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EventLogError'
  }
}

/**
 * A list of every event type. Because it is typed as Record<EventType, true>,
 * TypeScript refuses to compile if someone adds a new event type to types.ts
 * and forgets to add it here. That keeps loading saved logs honest.
 */
const KNOWN_EVENT_TYPES: Record<EventType, true> = {
  RunStarted: true,
  ObservationMade: true,
  ActionChosen: true,
  ActionAccepted: true,
  ActionRejected: true,
  StateChanged: true,
  FeedbackGiven: true,
  ObjectiveCompleted: true,
  GhostIntervention: true,
  InterventionSuppressed: true,
  LoopDetected: true,
  RunEnded: true,
}

function isKnownEventType(type: unknown): type is EventType {
  return typeof type === 'string' && Object.hasOwn(KNOWN_EVENT_TYPES, type)
}

// ---------------------------------------------------------------------------
// Rules for what may come next (shared by the recorder and validateLog)
// ---------------------------------------------------------------------------

function problemWithNext(index: number, previous: GameEvent | undefined, candidate: GameEvent): string | undefined {
  if (candidate.seq !== index) {
    return `event at position ${index} has seq ${candidate.seq} (expected ${index})`
  }
  if (index === 0 && candidate.type !== 'RunStarted') {
    return `the first event must be RunStarted, got ${candidate.type}`
  }
  if (index > 0 && candidate.type === 'RunStarted') {
    return `RunStarted may only be the first event (found at position ${index})`
  }
  if (previous?.type === 'RunEnded') {
    return `event ${index} (${candidate.type}) comes after RunEnded`
  }
  if (!Number.isInteger(candidate.turn) || candidate.turn < 0) {
    return `event ${index} has an invalid turn (${String(candidate.turn)})`
  }
  if (previous && candidate.turn < previous.turn) {
    return `event ${index} goes back in time (turn ${candidate.turn} after turn ${previous.turn})`
  }
  return undefined
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

export interface EventRecorder {
  /** Adds an event to the end of the log, assigns its seq/ID and returns the stored event. */
  append(event: NewEvent): GameEvent
  /** How many events have been recorded so far. */
  readonly size: number
  /** True once RunEnded has been recorded. */
  readonly ended: boolean
  /** A copy of the events so far. Changing the copy does not change the log. */
  snapshot(): readonly GameEvent[]
}

export function createEventRecorder(): EventRecorder {
  const events: GameEvent[] = []

  return {
    append(event: NewEvent): GameEvent {
      const stored = { ...event, seq: events.length } as GameEvent
      const problem = problemWithNext(events.length, events[events.length - 1], stored)
      if (problem) throw new EventLogError(problem)
      events.push(stored)
      return stored
    },
    get size() {
      return events.length
    },
    get ended() {
      return events[events.length - 1]?.type === 'RunEnded'
    },
    snapshot() {
      return [...events]
    },
  }
}

// ---------------------------------------------------------------------------
// Checking a finished (or loaded) log
// ---------------------------------------------------------------------------

export interface ValidateOptions {
  /** If true (the default) the log must end with RunEnded, as every finished run does. */
  readonly requireComplete?: boolean
}

/** Returns a list of problems. An empty list means the log follows all the rules. */
export function validateLog(events: readonly GameEvent[], options: ValidateOptions = {}): string[] {
  const requireComplete = options.requireComplete ?? true
  const problems: string[] = []

  events.forEach((event, index) => {
    const problem = problemWithNext(index, events[index - 1], event)
    if (problem) problems.push(problem)
  })

  if (requireComplete) {
    if (events.length === 0) {
      problems.push('the log is empty')
    } else if (events[events.length - 1]?.type !== 'RunEnded') {
      problems.push('the log does not end with RunEnded')
    }
  }
  return problems
}

// ---------------------------------------------------------------------------
// Fingerprint, saving and loading
// ---------------------------------------------------------------------------

/**
 * A short fingerprint of the whole log. Two runs are "identical" exactly when
 * their fingerprints match. Key order inside events does not affect it.
 */
export function hashLog(events: readonly GameEvent[]): string {
  return hashString(canonicalStringify(events))
}

/** Turns a log into text that can be saved. */
export function serialiseLog(events: readonly GameEvent[]): string {
  return canonicalStringify({ formatVersion: LOG_FORMAT_VERSION, events })
}

/**
 * Loads a saved log. Throws EventLogError if it is not valid.
 *
 * Honest limit: this checks the log's structure and ordering rules, and that
 * every event type is known. It does not check every field inside every event.
 * Only trust logs this program wrote itself.
 */
export function parseLog(text: string, options: ValidateOptions = {}): GameEvent[] {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new EventLogError('The log is not valid JSON')
  }

  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new EventLogError('The log must be an object with a formatVersion and an events list')
  }
  const { formatVersion, events } = data as { formatVersion?: unknown; events?: unknown }
  if (formatVersion !== LOG_FORMAT_VERSION) {
    throw new EventLogError(`Unsupported log format version ${String(formatVersion)} (expected ${LOG_FORMAT_VERSION})`)
  }
  if (!Array.isArray(events)) {
    throw new EventLogError('The log "events" must be a list')
  }

  events.forEach((event: unknown, index) => {
    if (typeof event !== 'object' || event === null) {
      throw new EventLogError(`Event ${index} is not an object`)
    }
    const { seq, turn, type } = event as { seq?: unknown; turn?: unknown; type?: unknown }
    if (typeof seq !== 'number' || typeof turn !== 'number') {
      throw new EventLogError(`Event ${index} must have numeric seq and turn`)
    }
    if (!isKnownEventType(type)) {
      throw new EventLogError(`Event ${index} has an unknown type: ${String(type)}`)
    }
  })

  const typed = events as GameEvent[]
  const problems = validateLog(typed, options)
  if (problems.length > 0) {
    throw new EventLogError(`The log breaks the rules: ${problems.join('; ')}`)
  }
  return typed
}
