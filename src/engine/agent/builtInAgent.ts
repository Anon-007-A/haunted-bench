// The built-in agent: a deterministic, goal-directed prototype for THE NULL ARCHIVE.
//
// It is NOT a general-purpose AI agent. It understands the archive's vocabulary (what a terminal
// is, what a header claim means, what the objectives are called) and reasons from that to what it
// should do next, using only what the run hands it each turn: its observation, the result of its
// last action, the engine's list of legal actions, the clock and the public briefing.
//
// It owns its memory, builds it from those inputs alone, and plans from memory every turn instead of
// following a stored script. So when the world changes behind its back it simply notices the
// difference the next time it looks, and its plans change with it.
//
// Same inputs always give the same choice: no randomness, no clock.

import type { Action, PersonalityId } from '../types'
import type { Agent, AgentTurnInput } from './agentInterface'
import { buildBeliefs } from './beliefs'
import { createMemory, rememberFeedback, rememberObservation } from './memory'
import type { AgentMemory } from './memory'
import type { PolicyWeights } from './personalities'
import { weightsFor } from './personalities'
import { decide, situationKey } from './policy'
import type { Decision } from './policy'
import { explainDecision } from './trace'
import type { DecisionTrace } from './trace'
import { KIND } from './vocabulary'

export interface BuiltInAgentOptions {
  /** neutral (the default), cautious, bold or methodical. */
  readonly personality?: PersonalityId
  /** Tuning hook: use these weights instead of a personality's. The trace then names the personality "custom". */
  readonly weights?: PolicyWeights
  /** Build a decision trace every turn (default true). Off or on, the agent decides exactly the same. */
  readonly traces?: boolean
  /** Called with a copy of each turn's trace, for evaluation or replay tools. What it does with it cannot reach the agent. */
  readonly onTrace?: (trace: DecisionTrace) => void
}

export interface BuiltInAgent extends Agent {
  /** What the agent decided last turn and why. For tests and debugging; it is the agent's own reasoning. */
  readonly lastDecision: Decision | undefined
  /** The decision trace of the last turn (undefined if traces are off). */
  readonly lastTrace: DecisionTrace | undefined
  /** The personality the agent plays ("custom" if hand-set weights were given). */
  readonly personality: PersonalityId | 'custom'
}

interface State {
  memory: AgentMemory
  previousIntentId: string | undefined
  refused: Map<string, number>
  rejectedTagIds: Set<string>
  cabinetCheckedTurn: Map<string, number>
  lastDecision: Decision | undefined
  lastTrace: DecisionTrace | undefined
}

function freshState(): State {
  return {
    memory: createMemory(),
    previousIntentId: undefined,
    refused: new Map(),
    rejectedTagIds: new Set(),
    cabinetCheckedTurn: new Map(),
    lastDecision: undefined,
    lastTrace: undefined,
  }
}

export function createBuiltInAgent(options: BuiltInAgentOptions = {}): BuiltInAgent {
  const weights = options.weights ?? weightsFor(options.personality ?? 'neutral')
  const personality: PersonalityId | 'custom' = options.weights ? 'custom' : (options.personality ?? 'neutral')
  const tracing = options.traces ?? true
  let state = freshState()

  function learnFromLastResult(input: AgentTurnInput): void {
    const result = input.lastResult
    if (!result) return
    const turn = input.clock.turn

    if (result.feedback) {
      state.memory = rememberFeedback(state.memory, result.feedback, turn - 1)
      // The reader refused the tag(s) the agent held: none of them is the genuine one.
      if (result.feedback.kind === 'clearanceRejected') {
        for (const item of input.observation.inventory) if (item.kind === KIND.tag) state.rejectedTagIds.add(item.id)
      }
    }
  }

  return {
    decide(input: AgentTurnInput): Action {
      if (input.clock.turn <= 1) state = freshState() // a new run starts from a clear head

      learnFromLastResult(input)
      state.memory = rememberObservation(state.memory, input.observation, input.clock.turn)

      // Lost Property contents can only be seen from right beside it.
      for (const entity of Object.values(state.memory.entities)) {
        if (entity.kind !== KIND.cabinet) continue
        const near = Math.abs(entity.position.x - input.observation.agentPosition.x) + Math.abs(entity.position.y - input.observation.agentPosition.y) === 1
        if (near) state.cabinetCheckedTurn.set(entity.id, input.clock.turn)
      }

      const beliefs = buildBeliefs(input, state.memory, { rejectedTagIds: state.rejectedTagIds, cabinetCheckedTurn: state.cabinetCheckedTurn })

      // An action the engine refused is not tried again in the same situation for a while.
      if (input.lastResult && !input.lastResult.accepted && input.lastResult.rejection) {
        state.refused.set(situationKey(beliefs, input.lastResult.action), input.clock.turn - 1)
      }

      const decision = decide(beliefs, weights, { previousIntentId: state.previousIntentId, refused: state.refused })
      state.previousIntentId = decision.intent?.id
      state.lastDecision = decision
      // The trace is built after the choice and is not used by it.
      if (tracing) {
        const trace = explainDecision(beliefs, decision, weights, personality)
        state.lastTrace = trace
        if (options.onTrace) options.onTrace(JSON.parse(JSON.stringify(trace)) as DecisionTrace)
      }
      return decision.action
    },
    get lastDecision() {
      return state.lastDecision
    },
    get lastTrace() {
      return state.lastTrace
    },
    personality,
  }
}
