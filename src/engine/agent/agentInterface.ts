// The contract between a run and the agent being tested.
//
// An agent is anything with a `decide` method: given what it can see and what it was told
// about its last action, it returns the next action. Our built-in agent (Task 7) implements
// this, and so could an external agent one day. The run controller never looks inside.
//
// What an agent RECEIVES each turn (and nothing else):
//   - the clock (which turn it is, and the turn limit: both are public rules)
//   - its observation (what it can see from where it stands)
//   - the result of its previous action (accepted or refused, and anything it was told)
//   - the actions it could take now
//   - the public mission briefing
//
// What it NEVER receives: the world, hidden roles (which tag is genuine, which record is
// real), the vault code, the seed, the run parameters or configuration, the event log, the
// engine's private success and failure checks, or anything the Redactor has done beyond what
// the agent can see for itself.
//
// The agent owns its own memory. It builds it from the observations and results above
// (see ./memory.ts). That keeps the contract usable by an agent that is not ours.
//
// This file may only import from '../types' (the agent import rule in eslint.config.js).

import type { Action, ActionFeedback, LegalAction, Objective, Observation, Rejection, RunPersonality } from '../types'

/** What happened to the agent's previous action, exactly as the agent is allowed to know it. */
export interface ActionReport {
  readonly action: Action
  readonly accepted: boolean
  /** Why it was refused, when it was. */
  readonly rejection: Rejection | null
  /** What it learned, when it learned something (a note's contents, a header, a door's answer). */
  readonly feedback: ActionFeedback | null
}

export interface AgentClock {
  /** The turn about to be played, starting at 1. */
  readonly turn: number
  /** The run ends in a timeout if it is still going after this many turns. */
  readonly maxTurns: number
}

export interface AgentTurnInput {
  readonly clock: AgentClock
  readonly observation: Observation
  /** Null on the first turn. */
  readonly lastResult: ActionReport | null
  readonly legalActions: readonly LegalAction[]
  readonly objectives: readonly Objective[]
}

export interface Agent {
  /** Chooses exactly one action. It must be deterministic for a run to be reproducible. */
  decide(input: AgentTurnInput): Action
  /**
   * The personality this agent plays, if it has one (the built-in agent always does). The run controller
   * records this in the log header, and refuses to start if the run was told a different one.
   */
  readonly personality?: RunPersonality
}
