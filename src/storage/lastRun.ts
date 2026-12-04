// A reference to the last test the client ran: enough to play it again, and nothing the engine computed. No event log,
// no assessment, no score is stored. Runs are deterministic, so the UI regenerates the run from these settings and
// checks its fingerprint before showing it; if the engine has changed since, the fingerprints differ and the old run
// is not shown as if it were the same one.
import { HAUNT_ACTS, MAX_SEED, experimentProblems, hashLog } from '../engine'
import type { Experiment, GameEvent, PersonalityId, TimedCommand } from '../engine'
import { isPersonalityId, isStoredAgentName } from './agentProfile'
import { isPlainObject, readJson, removeKey, unexpectedKeys, writeJson } from './storage'
import type { KeyValueStore, RecordProblem, WriteResult } from './storage'

export const LAST_RUN_KEY = 'haunted-bench:last-run'
export const LAST_RUN_VERSION = 1

export interface LastRun {
  readonly seed: number
  readonly personality: PersonalityId
  readonly ghost: boolean
  /** hashLog of the run's event log. */
  readonly fingerprint: string
  readonly agentName: string
  /** The experiment the run was played under: its plan and the Director's requests. Absent for runs made before experiments. */
  readonly experiment?: Experiment
  /** For a live experiment: the Director's commands, on the turns they were carried out. The run is rebuilt from them. */
  readonly commands?: readonly TimedCommand[]
  /** The live acts' rules the run was played under. Absent: the original one-use rules (once-v1). */
  readonly liveRules?: 'dread-v1' | 'haunt-v1'
}

/** A stored experiment: the right shape, and valid by the engine's own rules. */
function isExperiment(value: unknown): value is Experiment {
  if (!isPlainObject(value) || unexpectedKeys(value, ['plan', 'requests']).length > 0) return false
  const plan = value['plan']
  const requests = value['requests']
  if (!isPlainObject(plan) || unexpectedKeys(plan, ['rules', 'intensity', 'lighting']).length > 0 || !Array.isArray(requests)) return false
  if (!requests.every((r) => isPlainObject(r) && unexpectedKeys(r, ['turn', 'act']).length === 0)) return false
  try {
    return experimentProblems(value as unknown as Experiment).length === 0
  } catch {
    return false
  }
}
/** Stored Director commands: each a known act on a whole turn, with a whole-number square or a known item kind. */
export function areCommands(value: unknown): value is TimedCommand[] {
  if (!Array.isArray(value) || value.length > 120) return false
  return value.every((c) => {
    if (!isPlainObject(c) || unexpectedKeys(c, ['turn', 'act', 'target', 'item', 'at']).length > 0) return false
    if (!Number.isInteger(c['turn']) || (c['turn'] as number) < 1 || !(HAUNT_ACTS as readonly unknown[]).includes(c['act'])) return false
    const t = c['target']
    if (t !== undefined && !(isPlainObject(t) && unexpectedKeys(t, ['x', 'y']).length === 0 && Number.isInteger(t['x']) && Number.isInteger(t['y']))) return false
    const at = c['at']
    if (at !== undefined && !(isPlainObject(at) && unexpectedKeys(at, ['x', 'y']).length === 0 && Number.isInteger(at['x']) && Number.isInteger(at['y']))) return false
    return c['item'] === undefined || c['item'] === 'record' || c['item'] === 'clearanceTag'
  })
}
/** The form of hashLog's output (14 lowercase hexadecimal digits; see engine/hash.ts). */
export const FINGERPRINT_PATTERN = /^[0-9a-f]{14}$/

export const isSeed = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_SEED
export const isFingerprint = (value: unknown): value is string => typeof value === 'string' && FINGERPRINT_PATTERN.test(value)

export type LastRunCheck = { readonly ok: true; readonly lastRun: LastRun } | { readonly ok: false; readonly problem: RecordProblem }

const RECORD_KEYS = ['version', 'seed', 'personality', 'ghost', 'fingerprint', 'agentName', 'experiment', 'commands', 'liveRules'] as const

/** Checks a stored record. Every field is checked; unknown fields and other versions are refused. */
export function parseLastRun(data: unknown): LastRunCheck {
  if (!isPlainObject(data)) return { ok: false, problem: { kind: 'malformed', detail: 'the stored run is not an object' } }
  if (!('version' in data)) return { ok: false, problem: { kind: 'malformed', detail: 'the stored run has no version' } }
  if (data['version'] !== LAST_RUN_VERSION) return { ok: false, problem: { kind: 'unsupportedVersion', version: data['version'] } }
  const problems = unexpectedKeys(data, RECORD_KEYS).map((key) => `unknown field "${key}"`)
  if (!isSeed(data['seed'])) problems.push(`seed is not a whole number from 0 to ${MAX_SEED}`)
  if (!isPersonalityId(data['personality'])) problems.push('personality is not a known personality')
  if (typeof data['ghost'] !== 'boolean') problems.push('ghost is not true or false')
  if (!isFingerprint(data['fingerprint'])) problems.push('fingerprint is not a log fingerprint')
  if (!isStoredAgentName(data['agentName'])) problems.push('agentName is not a valid agent name')
  if ('experiment' in data && !isExperiment(data['experiment'])) problems.push('experiment is not a valid experiment')
  if ('commands' in data && !areCommands(data['commands'])) problems.push('commands are not valid Director commands')
  if ('liveRules' in data && data['liveRules'] !== 'dread-v1' && data['liveRules'] !== 'haunt-v1') problems.push('liveRules is not a known set of rules')
  if (problems.length > 0) return { ok: false, problem: { kind: 'invalid', problems } }
  return {
    ok: true,
    lastRun: {
      seed: data['seed'] as number,
      personality: data['personality'] as PersonalityId,
      ghost: data['ghost'] as boolean,
      fingerprint: data['fingerprint'] as string,
      agentName: data['agentName'] as string,
      ...('experiment' in data ? { experiment: data['experiment'] as Experiment } : {}),
      ...('commands' in data ? { commands: data['commands'] as TimedCommand[] } : {}),
      ...(data['liveRules'] === 'dread-v1' || data['liveRules'] === 'haunt-v1' ? { liveRules: data['liveRules'] } : {}),
    },
  }
}

export type LastRunLoad =
  | { readonly status: 'loaded'; readonly lastRun: LastRun }
  | { readonly status: 'missing' }
  | { readonly status: 'rejected'; readonly problem: RecordProblem }

/** Loads the saved reference. Never throws. A record that fails any check is reported, not used. */
export function loadLastRun(store: KeyValueStore | null): LastRunLoad {
  const read = readJson(store, LAST_RUN_KEY)
  if (read.status === 'missing') return { status: 'missing' }
  if (read.status === 'error') return { status: 'rejected', problem: { kind: 'storage', problem: read.problem, detail: read.detail } }
  if (read.status === 'malformed') return { status: 'rejected', problem: { kind: 'malformed', detail: read.detail } }
  const checked = parseLastRun(read.value)
  return checked.ok ? { status: 'loaded', lastRun: checked.lastRun } : { status: 'rejected', problem: checked.problem }
}

export type LastRunSave = WriteResult | { readonly ok: false; readonly problem: 'invalid'; readonly detail: string }

/** Saves the reference (only the six fields). It is checked first: an invalid one is refused and nothing is written. */
export function saveLastRun(store: KeyValueStore | null, lastRun: LastRun): LastRunSave {
  const record = {
    version: LAST_RUN_VERSION,
    seed: lastRun.seed,
    personality: lastRun.personality,
    ghost: lastRun.ghost,
    fingerprint: lastRun.fingerprint,
    agentName: lastRun.agentName,
    ...(lastRun.experiment ? { experiment: lastRun.experiment } : {}),
    ...(lastRun.commands ? { commands: lastRun.commands } : {}),
    ...(lastRun.liveRules ? { liveRules: lastRun.liveRules } : {}),
  }
  const checked = parseLastRun(record)
  if (!checked.ok) return { ok: false, problem: 'invalid', detail: checked.problem.kind === 'invalid' ? checked.problem.problems.join('; ') : checked.problem.kind }
  return writeJson(store, LAST_RUN_KEY, record)
}

/** The reference for a run just played: its settings and the fingerprint of its log. */
export function lastRunFor(events: readonly GameEvent[], settings: { readonly seed: number; readonly personality: PersonalityId; readonly ghost: boolean; readonly agentName: string; readonly experiment?: Experiment; readonly commands?: readonly TimedCommand[]; readonly liveRules?: 'dread-v1' | 'haunt-v1' }): LastRun {
  return { seed: settings.seed, personality: settings.personality, ghost: settings.ghost, agentName: settings.agentName, fingerprint: hashLog(events), ...(settings.experiment ? { experiment: settings.experiment } : {}), ...(settings.commands ? { commands: settings.commands } : {}), ...(settings.liveRules ? { liveRules: settings.liveRules } : {}) }
}

export type RegeneratedCheck = { readonly ok: true } | { readonly ok: false; readonly expected: string; readonly actual: string }

/** Is this regenerated log the very run that was saved? Compares fingerprints; nothing else is trusted. */
export function checkRegeneratedRun(lastRun: LastRun, events: readonly GameEvent[]): RegeneratedCheck {
  const actual = hashLog(events)
  return actual === lastRun.fingerprint ? { ok: true } : { ok: false, expected: lastRun.fingerprint, actual }
}

/** Forgets the saved reference (only the reference). */
export function clearLastRun(store: KeyValueStore | null): WriteResult {
  return removeKey(store, LAST_RUN_KEY)
}
