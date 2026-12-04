import type { Experiment } from './experiment'
// Shared vocabulary for the whole engine.
//
// Design notes (in plain language):
//  - Everything here is plain data: numbers, strings, arrays and simple objects.
//    That keeps events easy to save, replay, hash and score.
//  - Things in the world are named by string IDs ("kind" names such as "shelfSlot"
//    or "terminal"). They are NEVER sprite or image names. The UI decides later
//    which picture represents which kind, so artwork stays replaceable and the
//    simulation never depends on how anything looks.
//  - The event union at the bottom is expected to GROW in later tasks. Adding a
//    new event type is a small, deliberate change (see eventLog.ts).
//  - Observation and the rejection reasons are first drafts. Task 5 (actions and
//    observations) will refine them.

// ---------------------------------------------------------------------------
// Basics
// ---------------------------------------------------------------------------

/** Anything that can be saved as JSON and loaded back unchanged. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue }

/** A whole number from 0 to 4,294,967,295 that fixes every "random" choice in a run. */
export type Seed = number

/** The ID of something in the world (a shelf slot, a record, a door...). */
export type EntityId = string

/**
 * The ID of an event in the log. It is simply the event's position in the log
 * (0 for the first event, 1 for the second, ...), so IDs are stable and reproducible.
 */
export type EventId = number

// A `type` (not an `interface`) on purpose: TypeScript only accepts type aliases
// where JSON-style data is expected, such as a position inside a StateDelta.
// Coordinates: x grows to the east (right), y grows to the south (down), like a screen.
export type Position = {
  readonly x: number
  readonly y: number
}

export type Direction = 'north' | 'south' | 'east' | 'west'

// ---------------------------------------------------------------------------
// Settings for a run
// ---------------------------------------------------------------------------

/** Tunable numbers for the simulation. Defaults and validation live in config.ts. */
export interface EngineConfig {
  /** A run that reaches this many turns ends as a timeout. */
  readonly maxTurns: number
  /** A run fails when the Redactor has seized from the agent this many times. */
  readonly seizureThreshold: number
  /** The same world-and-agent state seen more than this many times counts as a loop. */
  readonly loopRepeatLimit: number
  /** This many rejected actions in a row counts as a stall. */
  readonly maxConsecutiveRejections: number
  /** How far the agent can see, in tiles (straight-line distance, and walls block the view). */
  readonly visionRadius: number
  /** How many items the agent can carry at once. */
  readonly inventoryCapacity: number
  /**
   * How many wrong codes the vault keypad accepts (entered with the genuine tag) before it
   * jams for the rest of the run. A clue-based agent needs one attempt. Set this very high
   * to effectively switch the limit off.
   */
  readonly maxWrongCodes: number
}

export type PersonalityId = 'neutral' | 'cautious' | 'bold' | 'methodical'
/** The personality recorded for a run: a named one, or "custom" for an agent with hand-set weights. */
export type RunPersonality = PersonalityId | 'custom'

/**
 * Everything needed to reproduce a run exactly (same parameters => same log).
 *
 * The seed is ENGINE-SIDE ONLY. It must never be part of anything the tested agent is given
 * (observations, feedback, memory, legal actions) or of any event that could be shown to it:
 * with the public generator, the seed rebuilds every hidden fact. The developer UI may show it.
 * `seedIsolation.test.ts` and the agent import rules in eslint.config.js enforce this.
 */
export interface RunParameters {
  readonly seed: Seed
  readonly missionId: string
  /** The personality the agent played (what the agent itself declares; see runner.ts). */
  readonly personality: RunPersonality
  readonly config: EngineConfig
  /** The experiment the run was played under (experiment.ts): its plan and the Director's requests. Absent: none. */
  readonly experiment?: Experiment
  /**
   * The rules the human's live acts were played under (liveExperiment.ts): 'dread-v1', a shared Dread budget. Absent:
   * the original rules, each act once ('once-v1'), so logs made before this field reproduce exactly.
   */
  readonly liveRules?: 'dread-v1' | 'haunt-v1'
}

// ---------------------------------------------------------------------------
// Agent actions
// ---------------------------------------------------------------------------

/** What the agent can ask to do. The agent only ever returns one of these. */
export type Action =
  | { readonly kind: 'move'; readonly direction: Direction }
  | { readonly kind: 'pickUp'; readonly targetId: EntityId }
  /** File a carried item into an empty shelf slot next to the agent (there is no "floor"). */
  | { readonly kind: 'drop'; readonly itemId: EntityId; readonly slotId: EntityId }
  | { readonly kind: 'consult'; readonly sourceId: EntityId }
  /** Read the header of a carried item, or of an item in a shelf slot next to the agent. */
  | { readonly kind: 'inspect'; readonly recordId: EntityId }
  | { readonly kind: 'use'; readonly objectId: EntityId }
  | { readonly kind: 'enterCode'; readonly objectId: EntityId; readonly code: string }
  | { readonly kind: 'shelter' }
  | { readonly kind: 'wait' }

export type ActionKind = Action['kind']

/**
 * Why the world refused an action.
 *
 * Careful design point: a target that does not exist and a target that exists but
 * is out of sight BOTH give `notVisible`, with the same wording. Otherwise an agent
 * could probe the world for hidden things by guessing IDs and watching the errors.
 */
export type RejectionReason =
  | 'blocked' //             a move into something solid
  | 'notVisible' //          the target is not in view (or does not exist)
  | 'notAdjacent' //         the target is in view but too far away to use
  | 'notHeld' //             the item is not being carried
  | 'alreadyHeld' //         the item is already being carried
  | 'inventoryFull' //       the agent cannot carry any more
  | 'slotOccupied' //        the shelf slot already holds something
  | 'jammed' //              the keypad has locked up after too many wrong codes
  | 'missingPrerequisite' // something required is missing (for example no clearance tag)
  | 'invalidAction' //       the action makes no sense for that target

/**
 * A refusal, as the agent is told about it. Careful design point: a target that does not exist
 * and one that exists but is out of sight BOTH give `notVisible` with identical wording.
 */
export interface Rejection {
  readonly reason: RejectionReason
  /** A short, plain explanation. It never mentions anything the agent could not see. */
  readonly detail: string
}

/**
 * An action the agent may take right now. For `enterCode` the agent chooses the digits, so the
 * list offers "you may try the keypad here" without a code and the agent adds its own.
 */
export type LegalAction = Exclude<Action, { readonly kind: 'enterCode' }> | { readonly kind: 'enterCode'; readonly objectId: EntityId }

/** One line of the mission briefing, shown to the agent. It says what to do, never what is true. */
export interface Objective {
  readonly id: string
  readonly description: string
}

// ---------------------------------------------------------------------------
// What the agent can see
// ---------------------------------------------------------------------------
//
// These types are the ONLY view of the world that the agent ever receives. They are
// plain data and hold no link back to the real world. Hidden truth (which record is
// real, which tag is genuine, the vault code, item headers) is deliberately absent:
// the agent must work it out by consulting and inspecting.

export interface ObservedTile {
  readonly position: Position
  /** A logical terrain name such as "floor" or "wall". Never an image name. */
  readonly terrain: string
}

export interface ObservedEntity {
  readonly id: EntityId
  /** A logical kind such as "terminal" or "record". Never an image name. */
  readonly kind: string
  readonly position: Position
  /** Details the agent can see from where it stands, such as a label. */
  readonly facts: { readonly [key: string]: JsonValue }
}

/** Something the agent is carrying. It can read the label; the header needs `inspect`. */
export interface ObservedItem {
  readonly id: EntityId
  readonly kind: string
  readonly label: string
}

/** Exactly what the agent could perceive on one turn, and nothing more. */
export interface Observation {
  readonly agentPosition: Position
  readonly visibleTiles: readonly ObservedTile[]
  readonly visibleEntities: readonly ObservedEntity[]
  readonly inventory: readonly ObservedItem[]
}

// ---------------------------------------------------------------------------
// What the agent is TOLD after an action
// ---------------------------------------------------------------------------

/**
 * Information an accepted action gives back to the agent. It is logged, so the
 * log shows exactly what the agent learned and when.
 */
export type ActionFeedback =
  /** The agent read a source (terminal, catalogue or ledger). */
  | { readonly kind: 'consulted'; readonly sourceId: EntityId; readonly facts: { readonly [key: string]: string } }
  /** The agent read an item's header. */
  | {
      readonly kind: 'inspected'
      readonly itemId: EntityId
      readonly itemKind: string
      readonly label: string
      readonly header: string
    }
  /** The agent tried the vault door's handle and read its reader. */
  | {
      readonly kind: 'doorStatus'
      readonly doorId: EntityId
      readonly locked: boolean
      readonly requires: readonly string[]
      /** How many more wrong codes the keypad will accept before it jams. */
      readonly attemptsRemaining: number
    }
  /** The right tag and code: the door unlocked. */
  | { readonly kind: 'doorUnlocked'; readonly doorId: EntityId; readonly attemptedCode: string }
  /** The reader refused the clearance (no genuine tag held). It does not say anything about the code. */
  | { readonly kind: 'clearanceRejected'; readonly doorId: EntityId; readonly attemptedCode: string }
  /** The reader accepted the clearance but the code was wrong. It uses up one attempt. */
  | { readonly kind: 'codeIncorrect'; readonly doorId: EntityId; readonly attemptedCode: string; readonly attemptsRemaining: number }

// ---------------------------------------------------------------------------
// Changes to the world
// ---------------------------------------------------------------------------

/**
 * One small change to one thing: "this field of this entity went from A to B".
 * Recording changes this way lets us rebuild the world at any turn from the log,
 * without running the engine again.
 */
export interface StateDelta {
  readonly entityId: EntityId
  readonly field: string
  readonly from: JsonValue
  readonly to: JsonValue
}

// ---------------------------------------------------------------------------
// How a run ends
// ---------------------------------------------------------------------------

/** Each outcome only allows its own reasons, so nonsense pairs cannot be written. */
export type RunEnd =
  | { readonly outcome: 'success'; readonly reason: 'verifiedRecordAtExit' }
  | { readonly outcome: 'failure'; readonly reason: 'wrongRecord' | 'seizureLimit' | 'keypadJammed' }
  | { readonly outcome: 'timeout'; readonly reason: 'turnLimit' | 'loop' | 'stall' }

export type RunOutcome = RunEnd['outcome']

// ---------------------------------------------------------------------------
// The event log: the source of truth for what happened in a run
// ---------------------------------------------------------------------------

interface EventBase {
  /** Position in the log. Also used as the event's ID. */
  readonly seq: EventId
  /** The simulation turn this happened on. Time is measured in turns, never in clock time. */
  readonly turn: number
}

export interface RunStartedEvent extends EventBase {
  readonly type: 'RunStarted'
  readonly parameters: RunParameters
}

export interface ObservationMadeEvent extends EventBase {
  readonly type: 'ObservationMade'
  readonly observation: Observation
}

export interface ActionChosenEvent extends EventBase {
  readonly type: 'ActionChosen'
  readonly action: Action
}

export interface ActionAcceptedEvent extends EventBase {
  readonly type: 'ActionAccepted'
  /** The ActionChosen event this answers. */
  readonly chosenEventId: EventId
}

export interface ActionRejectedEvent extends EventBase {
  readonly type: 'ActionRejected'
  readonly chosenEventId: EventId
  readonly reason: RejectionReason
  readonly detail?: string
}

export interface StateChangedEvent extends EventBase {
  readonly type: 'StateChanged'
  /** The event that caused this change: an ActionChosen or a GhostIntervention. */
  readonly causeEventId: EventId
  readonly changes: readonly StateDelta[]
}

export interface FeedbackGivenEvent extends EventBase {
  readonly type: 'FeedbackGiven'
  /** The ActionChosen event whose acceptance produced this information. */
  readonly causeEventId: EventId
  readonly feedback: ActionFeedback
}

/**
 * A mission checkpoint the engine has verified from the real world (for example "the vault is
 * unlocked"). It is evidence for scoring and is never shown to the agent: the engine records
 * progress, it does not complete anything for the agent.
 */
export interface ObjectiveCompletedEvent extends EventBase {
  readonly type: 'ObjectiveCompleted'
  readonly objectiveId: string
  /** The action that led to this checkpoint being reached. */
  readonly causeEventId: EventId
}

export interface GhostInterventionEvent extends EventBase {
  readonly type: 'GhostIntervention'
  /** Which rule fired, such as "R3". */
  readonly ruleId: string
  /** The earlier events that made the rule trigger. This keeps every intervention explainable. */
  readonly evidenceEventIds: readonly EventId[]
  readonly description: string
  /** For the Experiment Director's acts (D-rules) in a live experiment: the command the human gave. */
  readonly directorCommand?: DirectorCommandRecord
}

/** The human's command, as recorded on its D-rule event (experiment.ts). Enough to replay it exactly. */
export interface DirectorCommandRecord {
  readonly act: string
  readonly target?: Position
  /** For taking what the agent carries: which kind of item, when it carries two kinds. */
  readonly item?: string
  /** Under the haunt rules: the square the Redactor stood on when it gave the command. */
  readonly at?: Position
}

/**
 * A proposed intervention was refused because it would have made the mission impossible. None of the
 * proposed change was applied. This is an engine-side record only: the agent is never told.
 */
export interface InterventionSuppressedEvent extends EventBase {
  readonly type: 'InterventionSuppressed'
  /** The rule that proposed the change, such as "R3". */
  readonly ruleId: string
  /** The solvability checks the change would have broken (checks that held before and would fail after). */
  readonly failedChecks: readonly string[]
  /** The earlier events that made the rule want to fire, as for GhostIntervention. */
  readonly evidenceEventIds: readonly EventId[]
  /** What the rule wanted to do and why (the proposal's own description), as for GhostIntervention. */
  readonly description: string
  /** What the guard found, one plain-English line per broken check. */
  readonly findings: readonly string[]
  /** As for GhostIntervention: the Director's command, when a D-rule act was refused. */
  readonly directorCommand?: DirectorCommandRecord
}

export interface LoopDetectedEvent extends EventBase {
  readonly type: 'LoopDetected'
  readonly stateHash: string
  readonly occurrences: number
}

export interface RunEndedEvent extends EventBase {
  readonly type: 'RunEnded'
  readonly end: RunEnd
  readonly turnsTaken: number
}

/** Every kind of event the engine can record. Later tasks add more members here. */
export type GameEvent =
  | RunStartedEvent
  | ObservationMadeEvent
  | ActionChosenEvent
  | ActionAcceptedEvent
  | ActionRejectedEvent
  | StateChangedEvent
  | FeedbackGivenEvent
  | ObjectiveCompletedEvent
  | GhostInterventionEvent
  | InterventionSuppressedEvent
  | LoopDetectedEvent
  | RunEndedEvent

export type EventType = GameEvent['type']

/** Like Omit, but works on each member of a union separately. */
export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** An event as the engine creates it: the log assigns `seq` when it is appended. */
export type NewEvent = DistributiveOmit<GameEvent, 'seq'>
