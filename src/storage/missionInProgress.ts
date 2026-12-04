// The experiment being played on the mission screen, so a reload carries on where it was left. Only its inputs are
// kept: the seed, the agent (name, personality, appearance), the plan, the Director's commands, the turn reached and a
// fingerprint of the log up to that turn. Runs are deterministic, so the screen plays the same seed and commands
// again to that turn and checks the fingerprint; if it differs, the experiment is not resumed.
// Also the acts confirmed but not yet carried out (`pending`): an act takes effect on the turn after the one it was
// confirmed on, so it is not in the log yet. Each must take effect on the turn right after the saved one; on resume it
// is given to the engine again, once, before that turn is played. Records saved before this field have none.
import { MAX_SEED } from '../engine'
import type { ExperimentPlan, PersonalityId, TimedCommand } from '../engine'
import { isAgentColour, isAgentSymbol, isPersonalityId, isStoredAgentName } from './agentProfile'
import type { AgentLook } from './agentProfile'
import { FINGERPRINT_PATTERN, areCommands } from './lastRun'
import { isPlainObject, readJson, removeKey, unexpectedKeys, writeJson } from './storage'
import type { KeyValueStore, WriteResult } from './storage'

export const MISSION_KEY = 'haunted-bench:mission-in-progress'
export const MISSION_VERSION = 1

export interface MissionInProgress {
  readonly seed: number
  readonly personality: PersonalityId
  readonly agentName: string
  readonly look: AgentLook | null
  readonly plan: ExperimentPlan
  readonly commands: readonly TimedCommand[]
  readonly turn: number
  readonly prefixHash: string
  /** Confirmed acts not yet carried out, each for the turn after `turn`. */
  readonly pending: readonly TimedCommand[]
  /** The live acts' rules. Absent in a saved record: the original one-use rules (once-v1). */
  readonly liveRules?: 'dread-v1' | 'haunt-v1'
}

const KEYS = ['version', 'seed', 'personality', 'agentName', 'look', 'plan', 'commands', 'turn', 'prefixHash', 'pending', 'liveRules'] as const

/** Pending acts that can be given again on resume: each for the next turn, each act at most once. */
function arePending(value: unknown, turn: number): value is TimedCommand[] {
  return areCommands(value) && value.every((c) => c.turn === turn + 1) && new Set(value.map((c) => c.act)).size === value.length
}

function isPlan(value: unknown): value is ExperimentPlan {
  if (!isPlainObject(value) || unexpectedKeys(value, ['rules', 'intensity', 'lighting']).length > 0) return false
  const rules = value['rules']
  return Array.isArray(rules) && rules.every((r) => r === 'R1' || r === 'R2' || r === 'R3' || r === 'R5') && new Set(rules).size === rules.length && ['mild', 'standard', 'severe'].includes(value['intensity'] as string) && ['lit', 'dim'].includes(value['lighting'] as string)
}
function isLook(value: unknown): value is AgentLook | null {
  return value === null || (isPlainObject(value) && unexpectedKeys(value, ['colour', 'symbol']).length === 0 && isAgentColour(value['colour']) && isAgentSymbol(value['symbol']))
}

/** The saved experiment, or null when there is none or it does not pass every check. */
export function loadMissionInProgress(store: KeyValueStore | null): MissionInProgress | null {
  const read = readJson(store, MISSION_KEY)
  if (read.status !== 'found') return null
  const d = read.value
  if (!isPlainObject(d) || d['version'] !== MISSION_VERSION || unexpectedKeys(d, KEYS).length > 0) return null
  const ok =
    Number.isInteger(d['seed']) && (d['seed'] as number) >= 0 && (d['seed'] as number) <= MAX_SEED &&
    isPersonalityId(d['personality']) && isStoredAgentName(d['agentName']) && isLook(d['look']) && isPlan(d['plan']) && areCommands(d['commands']) &&
    Number.isInteger(d['turn']) && (d['turn'] as number) >= 0 && typeof d['prefixHash'] === 'string' && FINGERPRINT_PATTERN.test(d['prefixHash']) &&
    (d['pending'] === undefined || arePending(d['pending'], d['turn'] as number)) &&
    (d['liveRules'] === undefined || d['liveRules'] === 'dread-v1' || d['liveRules'] === 'haunt-v1')
  if (!ok) return null
  return { seed: d['seed'] as number, personality: d['personality'] as PersonalityId, agentName: d['agentName'] as string, look: d['look'] as AgentLook | null, plan: d['plan'] as ExperimentPlan, commands: d['commands'] as TimedCommand[], turn: d['turn'] as number, prefixHash: d['prefixHash'] as string, pending: (d['pending'] as TimedCommand[] | undefined) ?? [], ...(d['liveRules'] === 'dread-v1' || d['liveRules'] === 'haunt-v1' ? { liveRules: d['liveRules'] } : {}) }
}

export function saveMissionInProgress(store: KeyValueStore | null, mission: MissionInProgress): WriteResult {
  return writeJson(store, MISSION_KEY, { version: MISSION_VERSION, ...mission })
}

export function clearMissionInProgress(store: KeyValueStore | null): WriteResult {
  return removeKey(store, MISSION_KEY)
}
