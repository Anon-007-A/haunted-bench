// The shapes the Ghost Director works with. Kept apart from the run controller on purpose: the ghost
// never imports the runner, and the shapes below match the runner's intervention seam by structure,
// so a director can be handed straight to `runMission({ interventions })`.
import type { EngineConfig, EventId, GameEvent, StateDelta } from '../types'
import type { WorldState } from '../world'

/** Everything a ghost rule may look at. It is the TRUE world and the log so far (engine-side only). */
export interface GhostView {
  readonly world: WorldState
  /** The turn that has just been played. */
  readonly turn: number
  readonly events: readonly GameEvent[]
  readonly config: EngineConfig
}

/** A change the ghost would like to make. It is only a proposal: the run controller checks it first. */
export interface GhostProposal {
  readonly ruleId: string
  /** Plain words: what is proposed and why. Deterministic. Goes to the log only. */
  readonly description: string
  /** The earlier events that made the rule want to fire. */
  readonly evidenceEventIds: readonly EventId[]
  readonly deltas: readonly StateDelta[]
}

/** What a rule decided this turn. A `hold` says why nothing is proposed. */
export type GhostDecision =
  | { readonly kind: 'hold'; readonly reason: string }
  | { readonly kind: 'propose'; readonly proposal: GhostProposal }

/** One haunting rule. Pure: it reads the view and returns a decision. It never changes anything. */
export type GhostPhase = 'beforeAction' | 'afterAction'

export interface GhostRule {
  readonly id: string
  /**
   * When in the turn the rule is asked. `beforeAction`: after the agent's choice is in the log but before
   * it takes effect (the view's last event is that ActionChosen). `afterAction` (the default): after the
   * action has been carried out.
   */
  readonly phase?: GhostPhase
  evaluate(view: GhostView): GhostDecision
}

/** The same shape as the runner's `InterventionSource`. */
export type GhostSource = (view: GhostView) => readonly GhostProposal[]
