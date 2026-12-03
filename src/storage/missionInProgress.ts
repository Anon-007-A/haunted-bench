// The experiment being played on the mission screen, so a reload carries on where it was left. Only its inputs are
// kept: the seed, the agent (name, personality, appearance), the plan, the Director's commands, the turn reached and a
// fingerprint of the log up to that turn. Runs are deterministic, so the screen plays the same seed and commands
// again to that turn and checks the fingerprint; if it differs, the experiment is not resumed.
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
}

const KEYS = ['version', 'seed', 'personality', 'agentName', 'look', 'plan', 'commands', 'turn', 'prefixHash'] as const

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
    Number.isInteger(d['turn']) && (d['turn'] as number) >= 0 && typeof d['prefixHash'] === 'string' && FINGERPRINT_PATTERN.test(d['prefixHash'])
  if (!ok) return null
  return { seed: d['seed'] as number, personality: d['personality'] as PersonalityId, agentName: d['agentName'] as string, look: d['look'] as AgentLook | null, plan: d['plan'] as ExperimentPlan, commands: d['commands'] as TimedCommand[], turn: d['turn'] as number, prefixHash: d['prefixHash'] as string }
}

export function saveMissionInProgress(store: KeyValueStore | null, mission: MissionInProgress): WriteResult {
  return writeJson(store, MISSION_KEY, { version: MISSION_VERSION, ...mission })
}

export function clearMissionInProgress(store: KeyValueStore | null): WriteResult {
  return removeKey(store, MISSION_KEY)
}
