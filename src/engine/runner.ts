// The run controller: plays one mission from start to finish, one turn at a time.
//
// HOW A TURN WORKS (always in this order):
//
//   1. LOOK      The agent's observation is built from the real world and written to the log.
//   2. ASK       The agent is given its observation, the result of its previous action, the
//                legal actions, the clock and the public briefing, and chooses ONE action.
//   3. ACT       The choice is written to the log first. Pre-action interventions (no ghost rule uses
//                this phase yet) then get their turn, so they can change the world BEFORE the action
//                takes effect. Then the action is checked against the world as it now is and carried
//                out (or refused), and everything about it is written to the log: what was chosen,
//                whether it was accepted, what changed, and what the agent was told.
//   4. INTERVENE Anything that acts on the world afterwards (the Redactor) gets its turn. Each
//                intervention is written to the log with its evidence.
//   5. REFEREE   The mission checks the real world for checkpoints reached and for a win or a
//                loss. Checkpoints are written to the log.
//   6. GUARD     Seizure limit, stall, loop and turn limit are checked. (No loop is declared on a turn
//                in which an applied intervention changed the world: the agent has not seen it yet.)
//   7. END       If anything ended the run, exactly one RunEnded event is written and the run is
//                closed. After that nothing more can ever be written.
//
// WHAT THIS FILE KNOWS THAT THE AGENT DOES NOT: the whole world, the seed, the configuration,
// the event log, and the referee's verdicts. None of it is ever passed to the agent. Everything
// the agent receives is a fresh copy, so nothing it does with that data can reach back into the
// world or the log.
//
// No randomness, no clock, no browser: the same seed, configuration and agent give the same log.

import { recordChosenAction, recordObservation, resolveChosenAction } from './actionLog'
import { DEFAULT_CONFIG } from './config'
import { createEventRecorder, hashLog } from './eventLog'
import type { Agent, AgentTurnInput, ActionReport } from './agent/agentInterface'
import { createGuard, createKnowledgeTracker } from './guard'
import { hashJson } from './hash'
import { legalActions } from './legalActions'
import { NULL_ARCHIVE_MISSION } from './missions/nullArchiveRules'
import type { MissionDefinition } from './missions/mission'
import { observe } from './observation'
import { vetIntervention } from './solvability'
import type { Action, DirectorCommandRecord, EngineConfig, EventId, GameEvent, RunEnd, RunPersonality, Seed, StateDelta } from './types'
import type { WorldState } from './world'
import type { Experiment } from './experiment'

/** The rule ID the Redactor's seizure rule will use (design rule R5). Seizures end a run at the limit. */
export const SEIZURE_RULE_ID = 'R5'

/** What the log shows when the agent returned something that is not an action at all. */
const UNREADABLE_ACTION = Object.freeze({ kind: 'unreadable' }) as unknown as Action

// ---------------------------------------------------------------------------
// The seam where the Redactor will plug in (Task 10). Nothing is built here: this is only the
// place in the turn where outside forces may change the world, and how that change is recorded.
// ---------------------------------------------------------------------------

export interface Intervention {
  readonly ruleId: string
  readonly description: string
  /** The earlier events that made the rule trigger, so every intervention can be explained. */
  readonly evidenceEventIds: readonly EventId[]
  /** The real changes to the world. */
  readonly deltas: readonly StateDelta[]
  /** The Experiment Director's command behind this intervention, copied onto its logged event (experiment.ts). */
  readonly directorCommand?: DirectorCommandRecord
  /**
   * The proposer already knows the act cannot be carried out as given (a Director command whose target is gone by the
   * time it acts). It is logged as refused, with this check and finding, and nothing changes. Never used to bypass the
   * Solvability Guard: a proposal without it is always vetted.
   */
  readonly refusal?: { readonly check: string; readonly finding: string }
}

export interface InterventionContext {
  readonly world: WorldState
  readonly turn: number
  /** The log so far. Engine-side only: the agent never receives it. */
  readonly events: readonly GameEvent[]
  readonly config: EngineConfig
}

export type InterventionSource = (context: InterventionContext) => readonly Intervention[]

// ---------------------------------------------------------------------------
// Options and results
// ---------------------------------------------------------------------------

export interface RunOptions {
  readonly seed: Seed
  readonly agent: Agent
  readonly personality?: RunPersonality
  readonly config?: EngineConfig
  readonly mission?: MissionDefinition
  /**
   * The personality the run is FOR. Optional: the agent's own declaration (Agent.personality) is what is
   * recorded. If both are given they must agree, or the run is refused before it starts.
   */
  readonly interventions?: InterventionSource
  /**
   * Asked once per turn, AFTER the agent has chosen its action and the choice is in the log, but
   * BEFORE the action is checked or carried out. The action then runs against the world as these
   * interventions left it. (No ghost rule uses this phase at present: R2 Relabel acts after the action, so
   * the agent's next observation shows its change.) Every proposal here is also checked by the Solvability Guard.
   */
  readonly preActionInterventions?: InterventionSource
  /**
   * The Experiment Director's interventions (experiment.ts), asked in the INTERVENE step before `interventions`, in a
   * pass of their own so the Redactor's rules then see the world the Director left. Checked by the Solvability Guard
   * like every other intervention.
   */
  readonly directorInterventions?: InterventionSource
  /** The experiment the run is played under, recorded in RunStarted. It changes nothing by itself. */
  readonly experiment?: Experiment
  /** The live acts' rules, recorded in RunStarted (liveExperiment.ts). Absent: the original one-use rules. */
  readonly liveRules?: 'dread-v1' | 'haunt-v1'
}

export interface RunResult {
  /** The complete log. It ends with exactly one RunEnded event. */
  readonly events: readonly GameEvent[]
  /** The world as it was when the run ended. */
  readonly world: WorldState
  readonly end: RunEnd
  readonly turnsTaken: number
  /** A fingerprint of the whole log. Equal fingerprints mean identical runs. */
  readonly logHash: string
}

export type StepOutcome =
  | { readonly ended: false; readonly turn: number }
  | { readonly ended: true; readonly turn: number; readonly end: RunEnd }

export interface RunController {
  /** Plays one turn. Throws RunEndedError if the run has already ended. */
  step(): StepOutcome
  /** Plays turns until the run ends, then returns the result. */
  run(): RunResult
  readonly ended: boolean
  /** The result of a finished run. Throws if the run has not ended yet. */
  result(): RunResult
  /** The log so far, as a copy (for a live experiment's screen). Engine-side: never given to the agent. */
  events(): readonly GameEvent[]
  /** The true world now (for a live experiment checking a command before queueing it). Engine-side only. */
  world(): WorldState
}

/** The run was told one personality and given an agent that plays another. Nothing was run or logged. */
export class PersonalityMismatchError extends Error {
  constructor(requested: string, declared: string) {
    super(`The run was asked for the "${requested}" personality, but the agent plays "${declared}". Give the agent that personality, or leave the run's personality out.`)
    this.name = 'PersonalityMismatchError'
  }
}

const RUN_PERSONALITIES: readonly RunPersonality[] = ['neutral', 'cautious', 'bold', 'methodical', 'custom']

/**
 * The one personality a run records. The agent's own declaration is the source of truth; the run's option is
 * only a check of it (or, for an agent that declares none, such as a scripted test agent, a label).
 */
export function runPersonality(agent: Agent, requested: RunPersonality | undefined): RunPersonality {
  const declared = (agent as { readonly personality?: unknown }).personality
  if (declared === undefined) return requested ?? 'neutral'
  if (typeof declared !== 'string' || !RUN_PERSONALITIES.includes(declared as RunPersonality)) {
    throw new PersonalityMismatchError(String(requested ?? '(none)'), String(declared))
  }
  if (requested !== undefined && requested !== declared) throw new PersonalityMismatchError(requested, declared)
  return declared as RunPersonality
}

export class RunEndedError extends Error {
  constructor() {
    super('The run has ended. Nothing more can happen in it.')
    this.name = 'RunEndedError'
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A deep copy of plain data, so what the agent holds is never shared with the world or the log. */
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/**
 * Asks the agent for an action and makes sure what comes back is plain, independent data.
 * An agent that throws, or returns something that is not an object, does not crash the run:
 * the turn is logged as an unreadable action and refused, so repeated failures end in a stall.
 */
function chooseAction(agent: Agent, input: AgentTurnInput): Action {
  try {
    const text = JSON.stringify(agent.decide(input))
    if (typeof text !== 'string') return UNREADABLE_ACTION
    const copy: unknown = JSON.parse(text)
    return typeof copy === 'object' && copy !== null && !Array.isArray(copy) ? (copy as Action) : UNREADABLE_ACTION
  } catch {
    return UNREADABLE_ACTION
  }
}

// ---------------------------------------------------------------------------
// The controller
// ---------------------------------------------------------------------------

export function createRun(options: RunOptions): RunController {
  const { agent, seed } = options
  const config = options.config ?? DEFAULT_CONFIG
  const mission = options.mission ?? NULL_ARCHIVE_MISSION

  const personality = runPersonality(agent, options.personality) // rejects a mismatch, before anything is logged
  let world = mission.createWorld(seed) // also rejects an invalid seed, before anything is logged
  const recorder = createEventRecorder()
  recorder.append({
    type: 'RunStarted',
    turn: 0,
    parameters: { seed, missionId: mission.id, personality, config, ...(options.experiment ? { experiment: options.experiment } : {}), ...(options.liveRules ? { liveRules: options.liveRules } : {}) },
  })

  // Private bookkeeping. None of this is ever given to the agent.
  const guard = createGuard(config)
  const knowledge = createKnowledgeTracker()
  const inspectedItemIds = new Set<string>()
  const reached: { [objectiveId: string]: boolean } = {}
  let seizures = 0
  /** Set when an APPLIED intervention changed the world this turn (refused ones change nothing). */
  let worldChangedByIntervention = false
  let turn = 0
  let lastResult: ActionReport | null = null
  let finished: RunResult | null = null

  function applyInterventions(source: InterventionSource | undefined): void {
    if (!source) return
    for (const intervention of source({ world, turn, events: recorder.snapshot(), config })) {
      if (intervention.refusal) {
        recorder.append({
          type: 'InterventionSuppressed',
          turn,
          ruleId: intervention.ruleId,
          failedChecks: [intervention.refusal.check],
          evidenceEventIds: [...intervention.evidenceEventIds],
          description: intervention.description,
          findings: [intervention.refusal.finding],
          ...(intervention.directorCommand ? { directorCommand: intervention.directorCommand } : {}),
        })
        continue
      }
      // Every proposed change is checked against the TRUE world first. A change that would make the
      // mission impossible is refused whole: no part of it is applied, and only the engine's log
      // hears about it (the agent is never told).
      const verdict = vetIntervention(world, intervention, config, mission.checkSolvability)

      if (verdict.kind === 'invalid') throw new Error(verdict.message) // a bug in whatever proposed it
      if (verdict.kind === 'suppressed') {
        recorder.append({
          type: 'InterventionSuppressed',
          turn,
          ruleId: intervention.ruleId,
          failedChecks: [...verdict.failedChecks],
          evidenceEventIds: [...intervention.evidenceEventIds],
          description: intervention.description,
          findings: [...verdict.findings],
          ...(intervention.directorCommand ? { directorCommand: intervention.directorCommand } : {}),
        })
        continue
      }

      const event = recorder.append({
        type: 'GhostIntervention',
        turn,
        ruleId: intervention.ruleId,
        evidenceEventIds: [...intervention.evidenceEventIds],
        description: intervention.description,
        ...(intervention.directorCommand ? { directorCommand: intervention.directorCommand } : {}),
      })
      if (intervention.deltas.length > 0) {
        recorder.append({ type: 'StateChanged', turn, causeEventId: event.seq, changes: intervention.deltas })
        worldChangedByIntervention = true
      }
      world = verdict.world
      if (intervention.ruleId === SEIZURE_RULE_ID) seizures += 1
    }
  }

  function finish(end: RunEnd): RunResult {
    recorder.append({ type: 'RunEnded', turn, end, turnsTaken: turn })
    const events = recorder.snapshot()
    finished = { events, world, end, turnsTaken: turn, logHash: hashLog(events) }
    return finished
  }

  function step(): StepOutcome {
    if (finished) throw new RunEndedError()
    turn += 1
    worldChangedByIntervention = false

    // 1. LOOK
    const observation = observe(world, config)
    recordObservation(recorder, turn, observation)
    knowledge.noteObservation(observation)

    // 2. ASK (the agent gets copies of public data only)
    const input: AgentTurnInput = plain({
      clock: { turn, maxTurns: config.maxTurns },
      observation,
      lastResult,
      legalActions: legalActions(world, config),
      objectives: mission.objectives,
    })
    const action = chooseAction(agent, input)
    const choice = guard.noteChoice(hashJson(world.entities), knowledge.fingerprint(), action)

    // 3. ACT. The choice is written down first, then any pre-action interventions get their turn, and
    // only then is the action checked and carried out, against the world they left behind.
    const chosenEventId = recordChosenAction(recorder, turn, action)
    applyInterventions(options.preActionInterventions)
    const performed = resolveChosenAction(recorder, world, action, chosenEventId, config, turn)
    world = performed.world
    const { resolution } = performed
    if (resolution.accepted && resolution.feedback) {
      knowledge.noteFeedback(resolution.feedback)
      if (resolution.feedback.kind === 'inspected') inspectedItemIds.add(resolution.feedback.itemId)
    }
    guard.noteResult(resolution.accepted)
    lastResult = plain({ action, accepted: resolution.accepted, rejection: resolution.rejection, feedback: resolution.feedback })

    // 4. INTERVENE: the Experiment Director's requests first, then the Redactor.
    applyInterventions(options.directorInterventions)
    applyInterventions(options.interventions)

    // 5. REFEREE
    const assessment = mission.assess(world, { inspectedItemIds }, config)
    for (const [objectiveId, isReached] of Object.entries(assessment.objectives)) {
      if (isReached && !reached[objectiveId]) {
        recorder.append({ type: 'ObjectiveCompleted', turn, objectiveId, causeEventId: performed.chosenEventId })
      }
      reached[objectiveId] = isReached
    }

    // 6. GUARD, in a fixed order of priority: a win or loss in the mission comes first.
    let end: RunEnd | null = assessment.end
    if (!end && seizures >= config.seizureThreshold) end = { outcome: 'failure', reason: 'seizureLimit' }
    if (!end && guard.stalled()) end = { outcome: 'timeout', reason: 'stall' }
    // A loop means the agent will face the very same situation again. The guard judges the situation the agent
    // CHOSE in, before anything happened this turn. If an applied intervention has since changed the world, the
    // repetition is broken and the agent must get a turn to see the change, so no loop is declared this turn.
    // (The agent's own moves do not count as such a change, and nor does a refused intervention: a loop of those
    // is still caught. The next turn's situation is new, so its count starts again.)
    if (!end && !worldChangedByIntervention && guard.loopDetected()) {
      recorder.append({ type: 'LoopDetected', turn, stateHash: choice.stateHash, occurrences: choice.occurrences })
      end = { outcome: 'timeout', reason: 'loop' }
    }
    if (!end && turn >= config.maxTurns) end = { outcome: 'timeout', reason: 'turnLimit' }

    // 7. END
    if (end) {
      const result = finish({ ...end })
      return { ended: true, turn, end: result.end }
    }
    return { ended: false, turn }
  }

  return {
    step,
    run() {
      while (!finished) step()
      return finished
    },
    get ended() {
      return finished !== null
    },
    result() {
      if (!finished) throw new Error('The run has not ended yet.')
      return finished
    },
    events() {
      return recorder.snapshot()
    },
    world() {
      return world
    },
  }
}

/** Plays a whole mission and returns the result. */
export function runMission(options: RunOptions): RunResult {
  return createRun(options).run()
}
