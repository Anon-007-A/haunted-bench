// What the run controller needs to know about a mission, without knowing which mission it is.
//
// A mission supplies its starting world, the briefing shown to the agent, and a referee:
// `assess` looks at the REAL world (hidden roles and all) and says which checkpoints have been
// reached and whether the mission has been won or lost. The referee's answer goes to the event
// log only. It is never shown to the agent.

import type { SolvabilityChecker } from '../solvability'
import type { EngineConfig, Objective, RunEnd, Seed } from '../types'
import type { WorldState } from '../world'

/** Facts the controller keeps about the run that the world itself does not store. */
export interface MissionProgress {
  /** Items the agent has successfully inspected at some point in this run. */
  readonly inspectedItemIds: ReadonlySet<string>
}

export interface MissionAssessment {
  /** For each checkpoint the mission tracks: is it reached right now? */
  readonly objectives: { readonly [objectiveId: string]: boolean }
  /** Set when the mission is won or lost right now, otherwise null. */
  readonly end: RunEnd | null
}

export interface MissionDefinition {
  readonly id: string
  /** The briefing the agent sees. */
  readonly objectives: readonly Objective[]
  /** Builds the starting world for a seed. Must be deterministic. */
  createWorld(seed: Seed): WorldState
  /** The referee. Reads the whole world; must not change anything. */
  assess(world: WorldState, progress: MissionProgress, config: EngineConfig): MissionAssessment
  /**
   * The solvability checker: "can this mission still be completed from this world?" Reads the true
   * state, changes nothing. Every proposed intervention is checked with it before it is applied.
   * A mission cannot opt out: without a checker nothing could stop the world being made impossible.
   */
  readonly checkSolvability: SolvabilityChecker
}
