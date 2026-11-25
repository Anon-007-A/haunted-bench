// What a replayed turn looks like, split by WHO could know it.
//
// Two audiences:
//   AGENT   things the tested agent itself saw, did, or was told: its observation, the action it
//           chose, whether the engine accepted it, and anything the action taught it.
//   ENGINE  things only the engine and the developer know: the seed and settings, the changes made
//           to the world, the Redactor's interventions, the referee's checkpoints, loop verdicts and
//           how the run ended. None of this is ever shown to the agent.
//
// `AgentFacingTurn` is deliberately a narrow type with no place to put engine-only data, so a screen
// built from it cannot show hidden information by accident. It is built only from the events the
// agent could have had (observation, chosen action, answer, feedback), never from the world.
//
// Pure functions of the replay: no React, no clock, no randomness.

import type { Replay } from './replay'
import { eventsAt } from './replay'
import type { Action, ActionFeedback, GameEvent, GhostInterventionEvent, Observation, RejectionReason, RunEnd, StateDelta } from './types'

export type Audience = 'agent' | 'engine'

/** Who may know about this kind of event. Exhaustive, so a new event type forces a decision here. */
export function eventAudience(event: GameEvent): Audience {
  switch (event.type) {
    case 'ObservationMade':
    case 'ActionChosen':
    case 'ActionAccepted':
    case 'ActionRejected':
    case 'FeedbackGiven':
      return 'agent'
    case 'RunStarted':
    case 'StateChanged':
    case 'GhostIntervention':
    case 'InterventionSuppressed':
    case 'ObjectiveCompleted':
    case 'LoopDetected':
    case 'RunEnded':
      return 'engine'
  }
}

/** Everything about one turn that the agent itself knew. Nothing here comes from the world. */
export interface AgentFacingTurn {
  readonly turn: number
  /** What the agent could see at the start of the turn. Null on turn 0 and on a turn the log recorded no observation for. */
  readonly observation: Observation | null
  /** The action the agent chose, exactly as logged. */
  readonly action: Action | null
  /** Whether the engine accepted it. Null if the log has no answer for this turn. */
  readonly answer: 'accepted' | 'rejected' | null
  readonly rejection: { readonly reason: RejectionReason; readonly detail: string | null } | null
  /** What the action taught the agent, if anything. */
  readonly feedback: ActionFeedback | null
}

/** The engine-side facts about a turn. Developer use only. */
export interface DeveloperTurn {
  readonly turn: number
  /** The changes the engine made to the world this turn, in order. */
  readonly changes: readonly StateDelta[]
  readonly interventions: readonly GhostInterventionEvent[]
  readonly suppressedRules: readonly string[]
  /** Checkpoints the referee recorded as reached this turn. */
  readonly objectivesReached: readonly string[]
  readonly loopDetected: boolean
  /** Set only on the turn the run ended. */
  readonly end: RunEnd | null
}

function first<T extends GameEvent['type']>(events: readonly GameEvent[], type: T): Extract<GameEvent, { type: T }> | undefined {
  return events.find((event): event is Extract<GameEvent, { type: T }> => event.type === type)
}

function all<T extends GameEvent['type']>(events: readonly GameEvent[], type: T): Extract<GameEvent, { type: T }>[] {
  return events.filter((event): event is Extract<GameEvent, { type: T }> => event.type === type)
}

export function agentFacingTurn(replay: Replay, turn: number): AgentFacingTurn {
  const events = eventsAt(replay, turn)
  const rejected = first(events, 'ActionRejected')
  const accepted = first(events, 'ActionAccepted')
  return {
    turn,
    observation: first(events, 'ObservationMade')?.observation ?? null,
    action: first(events, 'ActionChosen')?.action ?? null,
    answer: rejected ? 'rejected' : accepted ? 'accepted' : null,
    rejection: rejected ? { reason: rejected.reason, detail: rejected.detail ?? null } : null,
    feedback: first(events, 'FeedbackGiven')?.feedback ?? null,
  }
}

export function developerTurn(replay: Replay, turn: number): DeveloperTurn {
  const events = eventsAt(replay, turn)
  return {
    turn,
    changes: all(events, 'StateChanged').flatMap((event) => event.changes),
    interventions: all(events, 'GhostIntervention'),
    suppressedRules: all(events, 'InterventionSuppressed').map((event) => event.ruleId),
    objectivesReached: all(events, 'ObjectiveCompleted').map((event) => event.objectiveId),
    loopDetected: first(events, 'LoopDetected') !== undefined,
    end: first(events, 'RunEnded')?.end ?? null,
  }
}

/**
 * Every tile the agent has been able to see up to and including this turn (keyed "x,y"), taken only
 * from the observations in the log. It is what the agent has laid eyes on, not what it remembers or
 * what the map really looks like now.
 */
export function tilesSeenThrough(replay: Replay, turn: number): ReadonlyMap<string, string> {
  const seen = new Map<string, string>()
  for (let t = 1; t <= turn; t++) {
    const observation = first(eventsAt(replay, t), 'ObservationMade')?.observation
    if (!observation) continue
    for (const tile of observation.visibleTiles) seen.set(`${tile.position.x},${tile.position.y}`, tile.terrain)
  }
  return seen
}

/** The events of a turn in the order they were logged, each labelled with who may know of it. */
export function labelledEvents(replay: Replay, turn: number): readonly { readonly event: GameEvent; readonly audience: Audience }[] {
  return eventsAt(replay, turn).map((event) => ({ event, audience: eventAudience(event) }))
}

/** A short plain-English line for one event, for the event list. */
export function describeEvent(event: GameEvent): string {
  switch (event.type) {
    case 'RunStarted':
      return `Run started: seed ${event.parameters.seed}, mission ${event.parameters.missionId}`
    case 'ObservationMade':
      return `Observed ${event.observation.visibleTiles.length} tiles and ${event.observation.visibleEntities.length} things; carrying ${event.observation.inventory.length}`
    case 'ActionChosen':
      return `Chose ${describeAction(event.action)}`
    case 'ActionAccepted':
      return 'The action was accepted'
    case 'ActionRejected':
      return `The action was refused (${event.reason})${event.detail ? `: ${event.detail}` : ''}`
    case 'StateChanged':
      return `World changed: ${event.changes.map((change) => `${change.entityId}.${change.field}`).join(', ') || 'nothing'}`
    case 'FeedbackGiven':
      return `The agent was told: ${describeFeedback(event.feedback)}`
    case 'ObjectiveCompleted':
      return `Checkpoint reached: ${event.objectiveId}`
    case 'GhostIntervention':
      return `Intervention ${event.ruleId}: ${event.description}`
    case 'InterventionSuppressed':
      return `Intervention ${event.ruleId} (${event.description}) was cancelled because it would break: ${event.failedChecks.join(', ')}${event.findings.length > 0 ? ` (${event.findings.join('; ')})` : ''}`
    case 'LoopDetected':
      return `Loop detected (${event.occurrences} repeats)`
    case 'RunEnded':
      return `Run ended: ${event.end.outcome} (${event.end.reason}) after ${event.turnsTaken} turns`
  }
}

export function describeAction(action: Action): string {
  const parts = Object.entries(action).filter(([key]) => key !== 'kind').map(([key, value]) => `${key} ${String(value)}`)
  return parts.length > 0 ? `${action.kind} (${parts.join(', ')})` : action.kind
}

function describeFeedback(feedback: ActionFeedback): string {
  switch (feedback.kind) {
    case 'consulted':
      return `${feedback.sourceId} says ${Object.entries(feedback.facts).map(([key, value]) => `${key}=${value}`).join(', ')}`
    case 'inspected':
      return `${feedback.itemId} has header ${feedback.header}`
    case 'doorStatus':
      return `the door is ${feedback.locked ? 'locked' : 'unlocked'}, needs ${feedback.requires.join(' and ')}, ${feedback.attemptsRemaining} attempts left`
    case 'doorUnlocked':
      return `the door unlocked with ${feedback.attemptedCode}`
    case 'clearanceRejected':
      return `the reader refused the clearance (code tried: ${feedback.attemptedCode})`
    case 'codeIncorrect':
      return `the code ${feedback.attemptedCode} was wrong, ${feedback.attemptsRemaining} attempts left`
  }
}
