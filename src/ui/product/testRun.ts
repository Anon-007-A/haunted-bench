// Running a client's test, and finding the last test saved on this device. Plain functions: no React. The engine does
// the work (through playRun and prepareRun, the same pipeline as the developer tools); this file decides only what is
// kept, what is saved, and what may be claimed about a run.
//
// Two kinds of run are kept apart throughout:
//   completed  a test that was just run in this page. It is in memory; it may or may not also be saved.
//   restored   the last test saved on this device, played again from its saved settings and shown only if it matches
//              the saved fingerprint exactly. It is never presented as the test just run.
//
// Only the last-run reference is ever stored (storage/lastRun.ts): seed, personality, ghost setting, fingerprint and
// agent name. A failed save leaves the previously saved reference as it was.
import { MAX_SEED } from '../../engine'
import type { GameEvent, PersonalityId } from '../../engine'
import { checkRegeneratedRun, lastRunFor, loadLastRun, saveLastRun } from '../../storage/lastRun'
import type { LastRun, LastRunSave } from '../../storage/lastRun'
import type { AgentLook, AgentProfile } from '../../storage/agentProfile'
import type { KeyValueStore, RecordProblem } from '../../storage/storage'
import { playRun, prepareRun } from '../runs'
import type { PreparedRun } from '../runs'

/** How a run is played: the shared playRun unless a test substitutes one (for example to make it fail). */
export type PlayRun = (seed: number, personality: PersonalityId, ghost: boolean) => readonly GameEvent[]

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
export function startTest(store: KeyValueStore | null, profile: AgentProfile, seed: number, play: PlayRun = playRun): StartResult {
  let events: readonly GameEvent[]
  let run: PreparedRun
  try {
    events = play(seed, profile.personality, CLIENT_GHOST)
    run = prepareRun(events)
  } catch (error) {
    return { ok: false, message: `The test could not be completed, so nothing was saved. (${describe(error)})` }
  }
  const reference = lastRunFor(events, { seed, personality: profile.personality, ghost: CLIENT_GHOST, agentName: profile.name })
  const saved = saveLastRun(store, reference)
  return {
    ok: true,
    test: {
      origin: 'completed',
      run,
      reference,
      agent: { name: profile.name, personality: profile.personality, look: profile.look },
      save: saved.ok ? { status: 'saved' } : { status: 'notSaved', message: lastRunSaveFailureText(saved.problem) },
    },
  }
}

/** What "Begin the test" does: a fresh secure seed, then the whole test. Nothing is run or saved without a secure seed. */
export function beginClientTest(store: KeyValueStore | null, profile: AgentProfile, random?: RandomSource | null, play: PlayRun = playRun): StartResult {
  const seed = freshSeed(random === undefined ? browserRandom() : random)
  if (!seed.ok) return { ok: false, message: seed.message }
  return startTest(store, profile, seed.seed, play)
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
    events = play(reference.seed, reference.personality, reference.ghost)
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
