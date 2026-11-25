// Writing observations and actions into the event log.
//
// The log is the source of truth, so every observation and every action, accepted or
// rejected, goes through here. For one action on one turn the log receives, in order:
//
//   1. ActionChosen      what the agent asked for
//   2. ActionAccepted    or ActionRejected (with the reason), pointing back at (1)
//   3. StateChanged      the exact changes to the world, pointing back at (1)   [if any]
//   4. FeedbackGiven     what the agent was told, pointing back at (1)           [if any]
//
// The "pointing back" (chosenEventId / causeEventId) is the evidence trail: any later
// event can say exactly which action caused it.

import { applyAction } from './applyAction'
import type { ActionResolution } from './applyAction'
import type { Action, EngineConfig, EventId, GameEvent, Observation } from './types'
import type { EventRecorder } from './eventLog'
import type { WorldState } from './world'

export interface PerformedAction {
  /** The world after the action (unchanged if it was rejected). */
  readonly world: WorldState
  readonly resolution: ActionResolution
  /** The event ID of the ActionChosen event, which later events refer back to. */
  readonly chosenEventId: EventId
}

/** Logs what the agent saw at the start of its turn. */
export function recordObservation(recorder: EventRecorder, turn: number, observation: Observation): GameEvent {
  return recorder.append({ type: 'ObservationMade', turn, observation })
}

/**
 * Step one of an action: write down what the agent asked for. Nothing has been checked or carried
 * out yet, so anything that must happen BEFORE the action takes effect (a pre-action
 * intervention) can happen between this call and `resolveChosenAction`.
 */
export function recordChosenAction(recorder: EventRecorder, turn: number, action: Action): EventId {
  return recorder.append({ type: 'ActionChosen', turn, action }).seq
}
/**
 * Carries out one action and logs everything about it.
 *
 * If the log refuses an event (for example because the run already ended) it throws,
 * and the caller's world is not used. Nothing happens silently.
 */
export function performAction(
  recorder: EventRecorder,
  world: WorldState,
  action: Action,
  config: EngineConfig,
  turn: number,
): PerformedAction {
  return resolveChosenAction(recorder, world, action, recordChosenAction(recorder, turn, action), config, turn)
}
/**
 * Step two of an action: check it against `world` as it is NOW, carry it out, and log the result,
 * pointing back at the ActionChosen event `chosenEventId`.
 */
export function resolveChosenAction(
  recorder: EventRecorder,
  world: WorldState,
  action: Action,
  chosenEventId: EventId,
  config: EngineConfig,
  turn: number,
): PerformedAction {
  const chosen = { seq: chosenEventId }
  const resolution = applyAction(world, action, config)

  if (!resolution.accepted || resolution.rejection) {
    const rejection = resolution.rejection
    recorder.append({
      type: 'ActionRejected',
      turn,
      chosenEventId: chosen.seq,
      reason: rejection?.reason ?? 'invalidAction',
      ...(rejection ? { detail: rejection.detail } : {}),
    })
    return { world, resolution, chosenEventId: chosen.seq }
  }

  recorder.append({ type: 'ActionAccepted', turn, chosenEventId: chosen.seq })
  if (resolution.deltas.length > 0) {
    recorder.append({ type: 'StateChanged', turn, causeEventId: chosen.seq, changes: resolution.deltas })
  }
  if (resolution.feedback) {
    recorder.append({ type: 'FeedbackGiven', turn, causeEventId: chosen.seq, feedback: resolution.feedback })
  }
  return { world: resolution.world, resolution, chosenEventId: chosen.seq }
}
