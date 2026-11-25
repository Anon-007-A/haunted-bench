// Replay: rebuilding a finished run from its event log, turn by turn.
//
// The event log is the source of truth. It records every change to the world as a small
// "this field went from A to B" step. So to see the world as it was at any turn we only need the
// starting world and the log: start from the starting world and apply the recorded changes in
// order. Nothing is re-decided, nothing is re-simulated.
//
// WHAT THIS FILE NEVER DOES (and may not import anything that could):
//   - ask an agent what to do         - run the ghost            - apply the rules of an action
//   - build observations              - draw random numbers      - read the clock
// It reads the log, checks it, and applies the changes the log recorded. Lint enforces this (see
// eslint.config.js), and tests replay logs that no simulation could have produced to prove it.
//
// WHAT HAPPENS TO BAD LOGS: they are refused with a list of plain-English problems. Nothing is
// guessed, repaired or filled in. A log that is simply cut short (it follows every rule but has no
// RunEnded) is accepted and clearly marked incomplete, and replay stops where the log stops.
//
// TURN NUMBERS: turn 0 is the starting world (only RunStarted happened). Turn T is the world after
// everything recorded on turns 1..T. The observation the agent had at the start of turn T is in
// that turn's events too (it was taken before the action).

import { validateLog } from './eventLog'
import type { EventType, GameEvent, RunEnd, RunParameters } from './types'
import { applyDeltas } from './world'
import type { WorldState } from './world'

export interface Replay {
  readonly events: readonly GameEvent[]
  readonly parameters: RunParameters
  readonly initialWorld: WorldState
  /** The last turn that has any events (0 if only RunStarted). */
  readonly lastTurn: number
  /** True when the log ends with RunEnded. False means the log was cut short. */
  readonly complete: boolean
  /** How the run ended, or null if the log has no RunEnded. */
  readonly end: RunEnd | null
  /** The world after each turn: worlds[0] is the starting world. */
  readonly worlds: readonly WorldState[]
  /** The events recorded on each turn: turnEvents[0] is [RunStarted]. */
  readonly turnEvents: readonly (readonly GameEvent[])[]
}

export type ReplayResult =
  | { readonly ok: true; readonly replay: Replay }
  | { readonly ok: false; readonly problems: readonly string[] }

export type WorldAtResult =
  | { readonly ok: true; readonly world: WorldState; readonly turn: number; readonly lastTurn: number; readonly complete: boolean }
  | { readonly ok: false; readonly problems: readonly string[] }

/** Every event type, so a new one cannot be added without deciding how replay treats it. */
const KNOWN_TYPES: Record<EventType, true> = {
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

// ---------------------------------------------------------------------------
// Checking the log (without trusting it)
// ---------------------------------------------------------------------------

function describe(event: GameEvent): string {
  return `event ${event.seq} (${event.type}, turn ${event.turn})`
}

/** Which kind of earlier event each pointer-to-an-earlier-event must name. */
function pointerProblems(events: readonly GameEvent[]): string[] {
  const problems: string[] = []
  const expect = (event: GameEvent, field: string, id: unknown, allowed: readonly EventType[]) => {
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= event.seq) {
      problems.push(`${describe(event)} has ${field} ${String(id)}, which is not an earlier event`)
      return
    }
    const target = events[id]
    if (!target || !allowed.includes(target.type)) {
      problems.push(`${describe(event)} has ${field} ${id}, which is a ${target?.type ?? 'missing event'} (expected ${allowed.join(' or ')})`)
    }
  }

  for (const event of events) {
    switch (event.type) {
      case 'ActionAccepted':
      case 'ActionRejected':
        expect(event, 'chosenEventId', event.chosenEventId, ['ActionChosen'])
        break
      case 'StateChanged':
        expect(event, 'causeEventId', event.causeEventId, ['ActionChosen', 'GhostIntervention'])
        break
      case 'FeedbackGiven':
      case 'ObjectiveCompleted':
        expect(event, 'causeEventId', event.causeEventId, ['ActionChosen'])
        break
      case 'GhostIntervention':
      case 'InterventionSuppressed':
        if (!Array.isArray(event.evidenceEventIds)) problems.push(`${describe(event)} has no list of evidence`)
        else for (const id of event.evidenceEventIds) expect(event, 'evidence', id, Object.keys(KNOWN_TYPES) as EventType[])
        break
      default:
        break
    }
  }
  return problems
}

function shapeProblems(events: readonly GameEvent[]): string[] {
  const problems: string[] = []
  events.forEach((event, index) => {
    if (typeof event !== 'object' || event === null) {
      problems.push(`item ${index} of the log is not an event`)
      return
    }
    if (typeof event.seq !== 'number' || typeof event.turn !== 'number') problems.push(`item ${index} of the log has no numeric seq and turn`)
    if (typeof event.type !== 'string' || !Object.hasOwn(KNOWN_TYPES, event.type)) problems.push(`item ${index} of the log has an unknown event type: ${String(event.type)}`)
  })
  if (problems.length > 0) return problems

  for (const event of events) {
    if (event.type === 'StateChanged' && !Array.isArray(event.changes)) problems.push(`${describe(event)} has no list of changes`)
    if (event.type === 'RunStarted' && (typeof event.parameters !== 'object' || event.parameters === null)) problems.push(`${describe(event)} has no run parameters`)
    if (event.type === 'ObservationMade' && (typeof event.observation !== 'object' || event.observation === null)) problems.push(`${describe(event)} has no observation`)
  }
  return problems
}

const MAX_PROBLEMS_SHOWN = 10

/** One broken event number makes every later event look wrong, so long lists are cut short. */
function capped(problems: readonly string[]): string[] {
  if (problems.length <= MAX_PROBLEMS_SHOWN) return [...problems]
  return [...problems.slice(0, MAX_PROBLEMS_SHOWN), `... and ${problems.length - MAX_PROBLEMS_SHOWN} more problems like these`]
}

/** Everything about the log's structure that can be checked without the starting world. */
function logProblems(events: readonly GameEvent[]): string[] {
  if (!Array.isArray(events)) return ['the log is not a list of events']
  if (events.length === 0) return ['the log is empty']

  const shape = shapeProblems(events)
  if (shape.length > 0) return shape

  // The log's own rules: first event RunStarted, numbering, time order, nothing after RunEnded.
  const rules = validateLog(events, { requireComplete: false })
  if (rules.length > 0) return capped(rules)

  const problems: string[] = []
  if (events[0]?.turn !== 0) problems.push('RunStarted must be on turn 0')

  const byTurn = new Map<number, GameEvent[]>()
  for (const event of events) byTurn.set(event.turn, [...(byTurn.get(event.turn) ?? []), event])

  const lastTurn = events[events.length - 1]?.turn ?? 0
  for (let turn = 0; turn <= lastTurn; turn++) {
    if (!byTurn.has(turn)) problems.push(`no events are recorded for turn ${turn}, so the run cannot be replayed through it (nothing is filled in)`)
  }
  const turnZero = byTurn.get(0) ?? []
  if (turnZero.some((event) => event.type !== 'RunStarted')) problems.push('turn 0 may only contain RunStarted')

  for (const [turn, list] of byTurn) {
    if (turn === 0) continue
    const count = (type: EventType) => list.filter((event) => event.type === type).length
    if (count('ObservationMade') > 1) problems.push(`turn ${turn} has more than one observation`)
    if (count('ActionChosen') > 1) problems.push(`turn ${turn} has more than one chosen action`)
    if (count('ActionAccepted') + count('ActionRejected') > 1) problems.push(`turn ${turn} has more than one answer to its action`)
  }

  const end = events.find((event) => event.type === 'RunEnded')
  if (end && end.type === 'RunEnded' && end.turnsTaken !== end.turn) problems.push(`${describe(end)} says ${end.turnsTaken} turns were taken`)

  return capped([...problems, ...pointerProblems(events)])
}

// ---------------------------------------------------------------------------
// Rebuilding
// ---------------------------------------------------------------------------

interface Folded {
  readonly worlds: WorldState[]
  readonly lastTurn: number
}

/** Applies the recorded changes turn by turn, up to and including `upTo`. Returns problems instead of throwing. */
function fold(initialWorld: WorldState, events: readonly GameEvent[], upTo: number): Folded | readonly string[] {
  let world = initialWorld
  const worlds: WorldState[] = [initialWorld]
  const lastTurn = Math.min(upTo, events[events.length - 1]?.turn ?? 0)

  for (let turn = 1; turn <= lastTurn; turn++) {
    for (const event of events) {
      if (event.turn !== turn || event.type !== 'StateChanged') continue
      try {
        world = applyDeltas(world, event.changes)
      } catch (error) {
        return [`${describe(event)} does not fit the world as rebuilt so far: ${error instanceof Error ? error.message : String(error)}`]
      }
    }
    worlds.push(world)
  }
  return { worlds, lastTurn }
}

function startedParameters(events: readonly GameEvent[]): RunParameters {
  const first = events[0]
  if (first?.type !== 'RunStarted') throw new Error('unreachable: the log was checked to start with RunStarted')
  return first.parameters
}

/**
 * Builds a full replay: the world after every turn, and the events of every turn.
 * Pure: the same starting world and log always give the same result, and neither is changed.
 */
export function buildReplay(initialWorld: WorldState, events: readonly GameEvent[]): ReplayResult {
  const problems = logProblems(events)
  if (problems.length > 0) return { ok: false, problems }

  const folded = fold(initialWorld, events, Number.POSITIVE_INFINITY)
  if (Array.isArray(folded)) return { ok: false, problems: folded as readonly string[] }
  const { worlds, lastTurn } = folded as Folded

  const turnEvents: GameEvent[][] = Array.from({ length: lastTurn + 1 }, () => [])
  for (const event of events) turnEvents[event.turn]?.push(event)

  const last = events[events.length - 1]
  const end = last?.type === 'RunEnded' ? last.end : null
  return {
    ok: true,
    replay: { events, parameters: startedParameters(events), initialWorld, lastTurn, complete: end !== null, end, worlds, turnEvents },
  }
}

/**
 * The world at one turn, rebuilt from the starting world and the log.
 * The WHOLE log is checked, including that every recorded change fits, so a damaged log is refused
 * even if the damage comes after `turn`. Only the requested world is returned.
 */
export function reconstructWorld(initialWorld: WorldState, events: readonly GameEvent[], turn: number): WorldAtResult {
  const problems = logProblems(events)
  if (problems.length > 0) return { ok: false, problems }

  const lastTurn = events[events.length - 1]?.turn ?? 0
  if (!Number.isInteger(turn) || turn < 0 || turn > lastTurn) {
    return { ok: false, problems: [`turn ${String(turn)} is not in the log (it runs from turn 0 to turn ${lastTurn})`] }
  }
  const folded = fold(initialWorld, events, Number.POSITIVE_INFINITY)
  if (Array.isArray(folded)) return { ok: false, problems: folded as readonly string[] }
  const { worlds } = folded as Folded
  return { ok: true, world: worlds[turn] as WorldState, turn, lastTurn, complete: events[events.length - 1]?.type === 'RunEnded' }
}

// ---------------------------------------------------------------------------
// Looking things up in a replay
// ---------------------------------------------------------------------------

function checkTurn(replay: Replay, turn: number): void {
  if (!Number.isInteger(turn) || turn < 0 || turn > replay.lastTurn) {
    throw new RangeError(`Turn ${String(turn)} is not in this replay (turns 0 to ${replay.lastTurn})`)
  }
}

/** The world after the given turn. Throws RangeError for a turn the log does not cover. */
export function worldAt(replay: Replay, turn: number): WorldState {
  checkTurn(replay, turn)
  return replay.worlds[turn] as WorldState
}

/** The events recorded on the given turn. Throws RangeError for a turn the log does not cover. */
export function eventsAt(replay: Replay, turn: number): readonly GameEvent[] {
  checkTurn(replay, turn)
  return replay.turnEvents[turn] as readonly GameEvent[]
}

/** Keeps a requested turn inside what the log covers (for controls such as "next"). */
export function clampTurn(replay: Replay, turn: number): number {
  if (!Number.isFinite(turn)) return 0
  return Math.min(Math.max(Math.trunc(turn), 0), replay.lastTurn)
}
