// The client's agent: its name, its personality and how it looks. Saved under one key, checked field by field when
// read back. Stored data is untrusted: a record that fails any check is not used.
//
// The appearance options are listed here as plain ids, because they are what may be stored. What each id looks like is
// the UI's business, so placeholder visuals can be replaced later without touching saved data.
import { PERSONALITY_IDS } from '../engine'
import type { PersonalityId } from '../engine'
import { isPlainObject, readJson, removeKey, unexpectedKeys, writeJson } from './storage'
import type { KeyValueStore, RecordProblem, WriteResult } from './storage'

export const AGENT_PROFILE_KEY = 'haunted-bench:agent'
export const AGENT_PROFILE_VERSION = 1
export const AGENT_NAME_MAX_LENGTH = 24

export const AGENT_COLOURS = ['paper', 'brass', 'verdigris', 'slate', 'rust'] as const
export const AGENT_SYMBOLS = ['circle', 'square', 'diamond', 'triangle'] as const
export type AgentColour = (typeof AGENT_COLOURS)[number]
export type AgentSymbol = (typeof AGENT_SYMBOLS)[number]

export interface AgentLook {
  readonly colour: AgentColour
  readonly symbol: AgentSymbol
}
export interface AgentProfile {
  readonly name: string
  readonly personality: PersonalityId
  readonly look: AgentLook
}

export const DEFAULT_AGENT_LOOK: AgentLook = Object.freeze({ colour: 'paper', symbol: 'circle' })

export type NameCheck = { readonly ok: true; readonly name: string } | { readonly ok: false; readonly problem: string }

/** Control characters (C0, DEL, C1) and the line and paragraph separators: never part of a display name. */
const isControl = (char: string): boolean => {
  const code = char.codePointAt(0) ?? 0
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029
}

/** Checks a name the client typed: trimmed, 1 to 24 characters, plain text. Returns the trimmed name. */
export function checkAgentName(raw: unknown): NameCheck {
  if (typeof raw !== 'string') return { ok: false, problem: 'The name must be text.' }
  const name = raw.trim()
  if (name.length === 0) return { ok: false, problem: 'Give your agent a name.' }
  if ([...name].length > AGENT_NAME_MAX_LENGTH) return { ok: false, problem: `The name can be at most ${AGENT_NAME_MAX_LENGTH} characters.` }
  if ([...name].some(isControl)) return { ok: false, problem: 'The name cannot contain control characters or line breaks.' }
  return { ok: true, name }
}

/** A stored name must already be exactly as checkAgentName would leave it. */
export function isStoredAgentName(value: unknown): value is string {
  const checked = checkAgentName(value)
  return checked.ok && checked.name === value
}

export const isPersonalityId = (value: unknown): value is PersonalityId => typeof value === 'string' && (PERSONALITY_IDS as readonly string[]).includes(value)
export const isAgentColour = (value: unknown): value is AgentColour => typeof value === 'string' && (AGENT_COLOURS as readonly string[]).includes(value)
export const isAgentSymbol = (value: unknown): value is AgentSymbol => typeof value === 'string' && (AGENT_SYMBOLS as readonly string[]).includes(value)

export type ProfileCheck =
  | { readonly ok: true; readonly profile: AgentProfile }
  /** `salvage` holds the fields that were valid on their own, so a form can be pre-filled. They are never used as a profile. */
  | { readonly ok: false; readonly problem: RecordProblem; readonly salvage: Partial<AgentProfile> }

const RECORD_KEYS = ['version', 'name', 'personality', 'look'] as const
const LOOK_KEYS = ['colour', 'symbol'] as const

/** Checks a stored record. Every field is checked; unknown fields and other versions are refused. */
export function parseAgentProfile(data: unknown): ProfileCheck {
  if (!isPlainObject(data)) return { ok: false, problem: { kind: 'malformed', detail: 'the stored profile is not an object' }, salvage: {} }
  if (!('version' in data)) return { ok: false, problem: { kind: 'malformed', detail: 'the stored profile has no version' }, salvage: {} }
  if (data['version'] !== AGENT_PROFILE_VERSION) return { ok: false, problem: { kind: 'unsupportedVersion', version: data['version'] }, salvage: {} }

  const problems: string[] = []
  const salvage: { name?: string; personality?: PersonalityId; look?: AgentLook } = {}
  for (const key of unexpectedKeys(data, RECORD_KEYS)) problems.push(`unknown field "${key}"`)

  if (isStoredAgentName(data['name'])) salvage.name = data['name']
  else problems.push('name is not a valid agent name')

  if (isPersonalityId(data['personality'])) salvage.personality = data['personality']
  else problems.push('personality is not one of ' + PERSONALITY_IDS.join(', '))

  const look = data['look']
  if (!isPlainObject(look)) problems.push('look is not an object')
  else {
    const lookProblems = unexpectedKeys(look, LOOK_KEYS).map((key) => `unknown field "look.${key}"`)
    if (!isAgentColour(look['colour'])) lookProblems.push('look.colour is not one of ' + AGENT_COLOURS.join(', '))
    if (!isAgentSymbol(look['symbol'])) lookProblems.push('look.symbol is not one of ' + AGENT_SYMBOLS.join(', '))
    if (lookProblems.length === 0) salvage.look = { colour: look['colour'] as AgentColour, symbol: look['symbol'] as AgentSymbol }
    problems.push(...lookProblems)
  }

  if (problems.length > 0) return { ok: false, problem: { kind: 'invalid', problems }, salvage }
  return { ok: true, profile: { name: salvage.name!, personality: salvage.personality!, look: salvage.look! } }
}

export type ProfileLoad =
  | { readonly status: 'loaded'; readonly profile: AgentProfile }
  | { readonly status: 'missing' }
  | { readonly status: 'rejected'; readonly problem: RecordProblem; readonly salvage: Partial<AgentProfile> }

/** Loads the saved profile. Never throws. A record that fails any check is reported, not used. */
export function loadAgentProfile(store: KeyValueStore | null): ProfileLoad {
  const read = readJson(store, AGENT_PROFILE_KEY)
  if (read.status === 'missing') return { status: 'missing' }
  if (read.status === 'error') return { status: 'rejected', problem: { kind: 'storage', problem: read.problem, detail: read.detail }, salvage: {} }
  if (read.status === 'malformed') return { status: 'rejected', problem: { kind: 'malformed', detail: read.detail }, salvage: {} }
  const checked = parseAgentProfile(read.value)
  return checked.ok ? { status: 'loaded', profile: checked.profile } : { status: 'rejected', problem: checked.problem, salvage: checked.salvage }
}

export type ProfileSave = WriteResult | { readonly ok: false; readonly problem: 'invalid'; readonly detail: string }

/** Saves a profile. It is checked first: an invalid profile is refused and nothing is written. */
export function saveAgentProfile(store: KeyValueStore | null, profile: AgentProfile): ProfileSave {
  const record = { version: AGENT_PROFILE_VERSION, name: profile.name, personality: profile.personality, look: { colour: profile.look.colour, symbol: profile.look.symbol } }
  const checked = parseAgentProfile(record)
  if (!checked.ok) return { ok: false, problem: 'invalid', detail: checked.problem.kind === 'invalid' ? checked.problem.problems.join('; ') : checked.problem.kind }
  return writeJson(store, AGENT_PROFILE_KEY, record)
}

/** Forgets the saved profile (only the profile). */
export function clearAgentProfile(store: KeyValueStore | null): WriteResult {
  return removeKey(store, AGENT_PROFILE_KEY)
}
