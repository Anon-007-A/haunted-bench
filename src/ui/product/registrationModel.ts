// The registration form's rules, as plain functions (no React, no browser). The screen only shows what these say.
//
// Saving goes through the validated storage layer. A profile is only ever reported as saved when storage said it was
// saved; when it was not, the client is told why and may choose to carry on for this visit only.
import { PERSONALITY_IDS } from '../../engine'
import type { PersonalityId } from '../../engine'
import { AGENT_COLOURS, AGENT_SYMBOLS, DEFAULT_AGENT_LOOK, checkAgentName, isAgentColour, isAgentSymbol, isPersonalityId, saveAgentProfile } from '../../storage/agentProfile'
import type { AgentColour, AgentProfile, AgentSymbol, ProfileLoad, ProfileSave } from '../../storage/agentProfile'
import type { KeyValueStore, RecordProblem } from '../../storage/storage'

export interface RegistrationForm {
  readonly name: string
  readonly personality: PersonalityId
  readonly colour: AgentColour
  readonly symbol: AgentSymbol
}

/** The agent registered during this visit, and whether it is also saved on this device. */
export interface SessionAgent {
  readonly profile: AgentProfile
  readonly saved: boolean
}

export interface Notice {
  readonly tone: 'info' | 'warning'
  readonly text: string
}

export const EMPTY_FORM: RegistrationForm = Object.freeze({ name: '', personality: 'neutral', colour: DEFAULT_AGENT_LOOK.colour, symbol: DEFAULT_AGENT_LOOK.symbol })

export const formFromProfile = (profile: Partial<AgentProfile>): RegistrationForm => ({
  name: profile.name ?? EMPTY_FORM.name,
  personality: profile.personality ?? EMPTY_FORM.personality,
  colour: profile.look?.colour ?? EMPTY_FORM.colour,
  symbol: profile.look?.symbol ?? EMPTY_FORM.symbol,
})

const UNSAVED_SESSION = 'This agent is not saved on this device. It will be forgotten when this page is closed.'

/** Why a saved profile could not be used, in plain words. */
export function loadProblemText(problem: RecordProblem): string {
  switch (problem.kind) {
    case 'storage':
      return problem.problem === 'unavailable' || problem.problem === 'denied'
        ? 'This browser is not letting Haunted Bench keep anything on this device. You can still register; your agent will last for this visit only.'
        : 'Saved details could not be read from this device, so the form starts empty.'
    case 'unsupportedVersion':
      return 'A saved agent was found, but it was saved in a format this version does not read, so it was not used.'
    case 'malformed':
      return 'A saved agent was found, but it is damaged and was not used.'
    case 'invalid':
      return 'A saved agent was found, but some of its details are not valid, so it was not used. Any details that were still valid have been filled in.'
  }
}

/** The form to open with: this visit's agent if there is one, else the saved profile, else empty. Never trusts bad data. */
export function startingForm(session: SessionAgent | null, load: ProfileLoad): { readonly form: RegistrationForm; readonly notice: Notice | null } {
  if (session) return { form: formFromProfile(session.profile), notice: session.saved ? null : { tone: 'warning', text: UNSAVED_SESSION } }
  switch (load.status) {
    case 'loaded':
      return { form: formFromProfile(load.profile), notice: { tone: 'info', text: 'Your saved agent is filled in. Change anything you like, then confirm.' } }
    case 'missing':
      return { form: EMPTY_FORM, notice: null }
    case 'rejected':
      return { form: formFromProfile(load.salvage), notice: { tone: 'warning', text: loadProblemText(load.problem) } }
  }
}

/** The name as the rules count it: trimmed, in characters (an emoji is one). */
export const nameLength = (name: string): number => [...name.trim()].length

export type FormCheck = { readonly ok: true; readonly profile: AgentProfile } | { readonly ok: false; readonly nameProblem: string | null; readonly otherProblems: readonly string[] }

/** Checks every field (the choices too: form state is not trusted to be one of the options). */
export function checkForm(form: RegistrationForm): FormCheck {
  const name = checkAgentName(form.name)
  const otherProblems: string[] = []
  if (!isPersonalityId(form.personality)) otherProblems.push(`Choose a personality: ${PERSONALITY_IDS.join(', ')}.`)
  if (!isAgentColour(form.colour)) otherProblems.push(`Choose a colour: ${AGENT_COLOURS.join(', ')}.`)
  if (!isAgentSymbol(form.symbol)) otherProblems.push(`Choose a symbol: ${AGENT_SYMBOLS.join(', ')}.`)
  if (!name.ok || otherProblems.length > 0) return { ok: false, nameProblem: name.ok ? null : name.problem, otherProblems }
  return { ok: true, profile: { name: name.name, personality: form.personality, look: { colour: form.colour, symbol: form.symbol } } }
}

/** Why a save failed, in plain words. */
export function saveFailureText(problem: Exclude<ProfileSave, { ok: true }>['problem']): string {
  switch (problem) {
    case 'unavailable':
    case 'denied':
      return 'This browser is not letting Haunted Bench keep anything on this device, so your agent was not saved.'
    case 'quotaExceeded':
      return 'This browser has no room left to keep your agent, so it was not saved.'
    case 'invalid':
    case 'unserialisable':
      return 'Your agent could not be saved because its details are not valid.'
    case 'failed':
      return 'Something went wrong while saving, so your agent was not saved.'
  }
}

export type SubmitResult =
  | { readonly status: 'invalid'; readonly check: Extract<FormCheck, { ok: false }> }
  | { readonly status: 'saved'; readonly session: SessionAgent }
  /** Valid, but storage refused it. Nothing was saved; the client decides whether to carry on for this visit only. */
  | { readonly status: 'notSaved'; readonly profile: AgentProfile; readonly message: string }

/** Checks the form and, only if it is valid, saves the profile. Never writes an invalid or partial profile. */
export function submitRegistration(store: KeyValueStore | null, form: RegistrationForm): SubmitResult {
  const check = checkForm(form)
  if (!check.ok) return { status: 'invalid', check }
  const saved = saveAgentProfile(store, check.profile)
  if (saved.ok) return { status: 'saved', session: { profile: check.profile, saved: true } }
  return { status: 'notSaved', profile: check.profile, message: saveFailureText(saved.problem) }
}
