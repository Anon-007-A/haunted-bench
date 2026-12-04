// Getting a finished run ready to show: play one through the engine, or read a saved log, then replay and score it.
//
// No React here and no rules of its own. Playing a run is the engine's runMission; the replay is the engine's
// loader; the assessment is the engine's scorer. Every screen that shows a run (the developer results tab, and
// later the client flow) gets it from here, so there is one way to make and read a run.
import { createBuiltInAgent, createGhost, evaluateRun, loadReplay, loadReplayFromText, resimulate, runExperiment, runMission } from '../engine'
import type { AssessmentResult, Experiment, ExperimentPlan, GameEvent, LiveRules, PersonalityId, Replay, TimedCommand } from '../engine'

/**
 * Plays one complete run with the built-in agent, and returns its event log. The ghost, when on, uses every rule at
 * default settings. Given an experiment, the run is played under it instead (its plan and the Director's requests).
 */
export function playRun(seed: number, personality: PersonalityId, ghost: boolean, experiment?: Experiment): readonly GameEvent[] {
  if (experiment) return runExperiment({ seed, personality, agent: createBuiltInAgent({ personality }), experiment }).events
  const g = ghost ? createGhost() : undefined
  return runMission({ seed, personality, agent: createBuiltInAgent({ personality }), ...(g ? { interventions: g.afterAction, preActionInterventions: g.beforeAction } : {}) }).events
}

/** Rebuilds a live experiment's finished log from its seed, plan and the Director's commands (liveExperiment.ts). */
export function playLiveAgain(seed: number, personality: PersonalityId, plan: ExperimentPlan, commands: readonly TimedCommand[], rules: LiveRules = 'once-v1'): readonly GameEvent[] {
  return resimulate({ seed, personality, agent: createBuiltInAgent({ personality }), plan, commands, rules }).events()
}

/** A run ready to show: its log, its replay (or why it cannot be replayed), and the scorer's assessment. */
export interface PreparedRun {
  readonly ok: true
  readonly events: readonly GameEvent[]
  readonly replay: Replay | null
  /** Why the run cannot be replayed (empty when it can). */
  readonly replayProblems: readonly string[]
  readonly scored: AssessmentResult
}
/** A saved log that could not be read. Nothing was replayed or scored. */
export interface UnreadableLog {
  readonly ok: false
  readonly problems: readonly string[]
}

/** Replays and scores a log the caller already has (for example one just played). */
export function prepareRun(events: readonly GameEvent[]): PreparedRun {
  const replay = loadReplay(events)
  return { ok: true, events, replay: replay.ok ? replay.replay : null, replayProblems: replay.ok ? [] : replay.problems, scored: evaluateRun(events) }
}

/** Reads, replays and scores the text of a saved log. A log that cannot be read safely is not scored either: nothing is guessed. */
export function prepareRunFromText(text: string): PreparedRun | UnreadableLog {
  const loaded = loadReplayFromText(text)
  if (!loaded.ok) return { ok: false, problems: loaded.problems }
  return { ok: true, events: loaded.replay.events, replay: loaded.replay, replayProblems: [], scored: evaluateRun(loaded.replay.events) }
}
