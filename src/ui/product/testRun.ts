// Running a client's test, and finding the last test saved on this device. Plain functions: no React. The engine does
// the work (through playRun and prepareRun, the same pipeline as the developer tools); this file decides only what is
// kept, what is saved, and what may be claimed about a run.
//
// Two kinds of run are kept apart throughout:
//   completed  a test that was just run in this page. It is in memory; it may or may not also be saved.
//   restored   the last test saved on this device, played again from its saved settings and shown only if it matches
//              the saved fingerprint exactly. It is never presented as the test just run.
//
// Only the last-run reference is ever stored (storage/lastRun.ts): seed, personality, ghost setting, the experiment
// (its plan and the Director's requests), fingerprint and agent name. A failed save leaves the previously saved reference as it was.
import { DIRECTOR_TOKENS, MAX_SEED, STANDARD_PLAN, commandsOf } from '../../engine'
import type { DirectorRequest, Experiment, ExperimentPlan, GameEvent, PersonalityId } from '../../engine'
import { checkRegeneratedRun, lastRunFor, loadLastRun, saveLastRun } from '../../storage/lastRun'
import type { LastRun, LastRunSave } from '../../storage/lastRun'
import type { AgentLook, AgentProfile } from '../../storage/agentProfile'
import type { KeyValueStore, RecordProblem } from '../../storage/storage'
import { playLiveAgain, playRun, prepareRun } from '../runs'
import type { PreparedRun } from '../runs'

/** How a run is played: the shared playRun unless a test substitutes one (for example to make it fail). */
export type PlayRun = (seed: number, personality: PersonalityId, ghost: boolean, experiment?: Experiment) => readonly GameEvent[]

/** The client flow always has the Ghost Director on. */
export const CLIENT_GHOST = true

// ---- The seed ----

/** Fills an array with secure random values, as `crypto.getRandomValues` does. */
export type RandomSource = (array: Uint32Array<ArrayBuffer>) => Uint32Array<ArrayBuffer>

/** The browser's secure random source, or null if there is none. */
export function browserRandom(): RandomSource | null {
  const crypto = globalThis.crypto
  if (typeof crypto?.getRandomValues !== 'function') return null
  return (array) => {
    crypto.getRandomValues(array)
    return array
  }
}

export type SeedResult = { readonly ok: true; readonly seed: number } | { readonly ok: false; readonly message: string }

/** A fresh random seed from a secure source. There is no fallback to a weaker source: without one, the test is not run. */
export function freshSeed(source: RandomSource | null = browserRandom()): SeedResult {
  const unavailable = { ok: false as const, message: 'This browser cannot provide the secure random number a new test needs, so the test was not started.' }
  if (!source) return unavailable
  try {
    const seed = source(new Uint32Array(1))[0]
    return typeof seed === 'number' && Number.isInteger(seed) && seed >= 0 && seed <= MAX_SEED ? { ok: true, seed } : unavailable
  } catch {
    return unavailable
  }
}

/** The experiment's reference, as the client sees it: its seed, which makes it repeatable. */
export const experimentReference = (seed: number) => `EXP-${String(seed).padStart(10, '0')}`

// ---- A test, once run ----

/** The agent a run belongs to, as far as is known. `look` is null when it was not recorded (a restored run). */
export interface RunAgent {
  readonly name: string
  readonly personality: PersonalityId
  readonly look: AgentLook | null
}

export type SaveState =
  /** The reference was saved: a reload restores this run. */
  | { readonly status: 'saved' }
  /** The reference was not saved: this run exists only in this page. Any earlier saved reference is untouched. */
  | { readonly status: 'notSaved'; readonly message: string }

export interface CompletedTest {
  readonly origin: 'completed'
  readonly run: PreparedRun
  readonly reference: LastRun
  readonly agent: RunAgent
  readonly save: SaveState
}

export interface RestoredTest {
  readonly origin: 'restored'
  readonly run: PreparedRun
  readonly reference: LastRun
  readonly agent: RunAgent
}

export type ShownTest = CompletedTest | RestoredTest

/** Why saving the reference failed, in plain words. */
export function lastRunSaveFailureText(problem: Exclude<LastRunSave, { ok: true }>['problem']): string {
  switch (problem) {
    case 'unavailable':
    case 'denied':
      return 'This browser is not letting Haunted Bench keep anything on this device, so this test was not saved.'
    case 'quotaExceeded':
      return 'This browser has no room left, so this test was not saved.'
    case 'invalid':
    case 'unserialisable':
      return 'This test could not be saved because its details are not valid.'
    case 'failed':
      return 'Something went wrong while saving, so this test was not saved.'
  }
}

export type StartResult = { readonly ok: true; readonly test: CompletedTest } | { readonly ok: false; readonly message: string }

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Runs THE NULL ARCHIVE for this agent with this seed, start to finish, with the Ghost Director on; then saves only the
 * reference. If the engine fails, nothing is saved and no test is claimed.
 */
export function startTest(store: KeyValueStore | null, profile: AgentProfile, seed: number, play: PlayRun = playRun, experiment?: Experiment): StartResult {
  return runAndSave(store, { name: profile.name, personality: profile.personality, look: profile.look }, seed, play, experiment)
}

/** Plays a run for this agent, saves only its reference, and returns it as the test just run. */
function runAndSave(store: KeyValueStore | null, agent: RunAgent, seed: number, play: PlayRun, experiment?: Experiment): StartResult {
  let events: readonly GameEvent[]
  let run: PreparedRun
  try {
    events = experiment ? play(seed, agent.personality, CLIENT_GHOST, experiment) : play(seed, agent.personality, CLIENT_GHOST)
    run = prepareRun(events)
  } catch (error) {
    return { ok: false, message: `The test could not be completed, so nothing was saved. (${describe(error)})` }
  }
  const reference = lastRunFor(events, { seed, personality: agent.personality, ghost: CLIENT_GHOST, agentName: agent.name, ...(experiment ? { experiment } : {}) })
  const saved = saveLastRun(store, reference)
  return {
    ok: true,
    test: {
      origin: 'completed',
      run,
      reference,
      agent,
      save: saved.ok ? { status: 'saved' } : { status: 'notSaved', message: lastRunSaveFailureText(saved.problem) },
    },
  }
}

/**
 * The Experiment Director's intervention: the same experiment (seed, agent, conditions) played again with the request
 * added. Runs are deterministic and the request acts only on its own turn, so the new run is the old one up to that
 * turn and branches there. The new reference is saved in place of the old. Refused (nothing run) when the token is
 * spent or the turn is not one the recording can still change.
 */
export function interveneInTest(store: KeyValueStore | null, shown: ShownTest, request: DirectorRequest, play: PlayRun = playRun): StartResult {
  const experiment = shown.reference.experiment ?? { plan: STANDARD_PLAN, requests: [] }
  if (experiment.requests.length >= DIRECTOR_TOKENS) return { ok: false, message: 'Your intervention in this experiment has already been used.' }
  const lastTurn = shown.run.replay?.lastTurn ?? 0
  if (!Number.isInteger(request.turn) || request.turn < 1 || request.turn >= lastTurn) return { ok: false, message: 'The recording has ended: there is nothing left to intervene in.' }
  return runAndSave(store, shown.agent, shown.reference.seed, play, { plan: experiment.plan, requests: [...experiment.requests, request] })
}

/**
 * A live experiment that has just finished on the mission screen: kept and saved like any completed test. The saved
 * reference holds the seed, the plan and the Director's commands, so a reload rebuilds the very same run.
 */
export function finishLiveTest(store: KeyValueStore | null, agent: RunAgent, seed: number, plan: ExperimentPlan, events: readonly GameEvent[]): StartResult {
  let run: PreparedRun
  try {
    run = prepareRun(events)
  } catch (error) {
    return { ok: false, message: `The experiment's record could not be read, so nothing was saved. (${describe(error)})` }
  }
  const reference = lastRunFor(events, { seed, personality: agent.personality, ghost: CLIENT_GHOST, agentName: agent.name, experiment: { plan, requests: [] }, commands: commandsOf(events) })
  const saved = saveLastRun(store, reference)
  return { ok: true, test: { origin: 'completed', run, reference, agent, save: saved.ok ? { status: 'saved' } : { status: 'notSaved', message: lastRunSaveFailureText(saved.problem) } } }
}

/** What "Begin the test" does: a fresh secure seed, then the whole test. Nothing is run or saved without a secure seed. */
export function beginClientTest(store: KeyValueStore | null, profile: AgentProfile, random?: RandomSource | null, play: PlayRun = playRun, experiment?: Experiment): StartResult {
  const seed = freshSeed(random === undefined ? browserRandom() : random)
  if (!seed.ok) return { ok: false, message: seed.message }
  return startTest(store, profile, seed.seed, play, experiment)
}

// ---- The last test saved on this device ----

export type RestoreResult =
  | { readonly status: 'restored'; readonly test: RestoredTest }
  /** Nothing is saved. */
  | { readonly status: 'none' }
  /** This browser does not let anything be kept, so there cannot be a saved test. */
  | { readonly status: 'unavailable' }
  /** Something is saved but cannot be read. */
  | { readonly status: 'unreadable'; readonly problem: RecordProblem }
  /** The saved settings no longer reproduce the saved record exactly, so it is not shown. */
  | { readonly status: 'mismatch'; readonly reference: LastRun; readonly expected: string; readonly actual: string }
  /** Playing the saved settings again failed. */
  | { readonly status: 'failed'; readonly reference: LastRun; readonly message: string }

/**
 * Plays the saved reference again and returns it only if its fingerprint matches the saved one. The agent is the one
 * the reference names; its appearance was never saved, so it is unknown (null), never borrowed from the current profile.
 */
export function restoreLastRun(store: KeyValueStore | null, play: PlayRun = playRun): RestoreResult {
  const load = loadLastRun(store)
  if (load.status === 'missing') return { status: 'none' }
  if (load.status === 'rejected') {
    if (load.problem.kind === 'storage' && (load.problem.problem === 'unavailable' || load.problem.problem === 'denied')) return { status: 'unavailable' }
    return { status: 'unreadable', problem: load.problem }
  }
  const reference = load.lastRun
  let events: readonly GameEvent[]
  try {
    events = reference.commands
      ? playLiveAgain(reference.seed, reference.personality, reference.experiment?.plan ?? STANDARD_PLAN, reference.commands)
      : reference.experiment
        ? play(reference.seed, reference.personality, reference.ghost, reference.experiment)
        : play(reference.seed, reference.personality, reference.ghost)
  } catch (error) {
    return { status: 'failed', reference, message: describe(error) }
  }
  const check = checkRegeneratedRun(reference, events)
  if (!check.ok) return { status: 'mismatch', reference, expected: check.expected, actual: check.actual }
  let run: PreparedRun
  try {
    run = prepareRun(events)
  } catch (error) {
    return { status: 'failed', reference, message: describe(error) }
  }
  return { status: 'restored', test: { origin: 'restored', run, reference, agent: { name: reference.agentName, personality: reference.personality, look: null } } }
}
