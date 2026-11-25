// What the results screen shows, worked out from the run's event log and the scorer's output.
//
// No React here and no scoring: the scorer (engine/scoring) is the only judge of skills. This file only
// arranges what it said, looks up the events it cites, and lists what the ghost did, all from the log.
// Nothing is invented: an evidence id that is not an event of this log is reported as such, never filled in.
import { NULL_ARCHIVE_MISSION_ID, describeEvent, eventAudience, evidenceProblems } from '../engine'
import type { AssessmentResult, Audience, CheckStatus, EventId, GameEvent, RunAssessment, SkillName, SkillStatus } from '../engine'

export const SKILL_ORDER: readonly SkillName[] = ['memory', 'planning', 'adaptability', 'recovery']

export const SKILL_LABELS: Record<SkillName, { readonly name: string; readonly measures: string }> = {
  memory: { name: 'Memory', measures: 'Keeps what it was told and what it verified, and does not re-read for nothing.' },
  planning: { name: 'Planning', measures: 'Meets prerequisites before acting and takes sensible routes when nothing has changed.' },
  adaptability: { name: 'Adaptability', measures: 'Responds to changes it has seen: moved items, rewritten labels, a shifted corridor.' },
  recovery: { name: 'Recovery', measures: 'Gets seized items back and resumes the objective, without repeating failed attempts.' },
}

export const SKILL_STATUS_LABELS: Record<SkillStatus, string> = { pass: 'Pass', fail: 'Fail', not_tested: 'Not tested' }

export const CHECK_STATUS_LABELS: Record<CheckStatus, { readonly label: string; readonly meaning: string }> = {
  passed: { label: 'Passed', meaning: 'Counted in the score.' },
  failed: { label: 'Failed', meaning: 'Counted in the score.' },
  notEvaluable: { label: 'Could not be judged', meaning: 'The situation arose, but the agent had no fair chance to show what it would do. Not counted, and never a failure.' },
  notApplicable: { label: 'Did not arise', meaning: 'This situation never happened in the run. Not counted.' },
}

const MISSION_NAMES: Readonly<Record<string, string>> = { [NULL_ARCHIVE_MISSION_ID]: 'The Null Archive' }
/** The display name of a mission id; an unknown id is shown as recorded. */
export const missionName = (missionId: string): string => MISSION_NAMES[missionId] ?? missionId

const OUTCOME_LABELS: Readonly<Record<string, string>> = {
  success: 'Mission succeeded',
  failure: 'Mission failed',
  timeout: 'Mission timed out',
  incomplete: 'No ending recorded',
}
const REASON_LABELS: Readonly<Record<string, string>> = {
  verifiedRecordAtExit: 'left through the exit holding the verified record',
  wrongRecord: 'left with the wrong record',
  seizureLimit: 'too many items were seized',
  keypadJammed: 'the vault keypad jammed',
  turnLimit: 'ran out of turns',
  loop: 'stopped: it was going round in a loop',
  stall: 'stopped: it made no progress',
}
export const outcomeLabel = (outcome: string): string => OUTCOME_LABELS[outcome] ?? outcome
export const reasonLabel = (reason: string | null): string => (reason === null ? 'the log stops without a RunEnded event' : REASON_LABELS[reason] ?? reason)
export const personalityLabel = (personality: string | undefined): string =>
  personality === undefined ? 'not recorded' : personality === 'custom' ? 'custom weights' : personality.charAt(0).toUpperCase() + personality.slice(1)

// ---- Evidence ----

export type EvidenceEntry =
  | { readonly found: true; readonly seq: EventId; readonly turn: number; readonly type: GameEvent['type']; readonly text: string; readonly audience: Audience }
  | { readonly found: false; readonly seq: number; readonly problem: string }

/** Looks up each cited event in the log. An id that does not name an event of this log is reported, not guessed. */
export function evidenceEntries(events: readonly GameEvent[], ids: readonly number[]): EvidenceEntry[] {
  return ids.map((seq) => {
    const event = Number.isInteger(seq) && seq >= 0 && seq < events.length ? events[seq] : undefined
    if (!event || event.seq !== seq) return { found: false, seq, problem: `event #${seq} is not in this log` }
    return { found: true, seq, turn: event.turn, type: event.type, text: describeEvent(event), audience: eventAudience(event) }
  })
}

// ---- Ghost activity ----

export interface AppliedIntervention {
  readonly seq: EventId
  readonly turn: number
  readonly ruleId: string
  /** The ghost's own note on what it did and why. */
  readonly description: string
  /** The events the ghost said made it act. */
  readonly triggerIds: readonly EventId[]
  /** The recorded change to the world (the StateChanged it caused), or null if none was logged. */
  readonly changeSeq: EventId | null
  readonly changes: readonly { readonly entityId: string; readonly field: string; readonly from: string; readonly to: string }[]
}
export interface SuppressedIntervention {
  readonly seq: EventId
  readonly turn: number
  readonly ruleId: string
  readonly description: string
  readonly triggerIds: readonly EventId[]
  /** The solvability checks the proposal would have broken. */
  readonly failedChecks: readonly string[]
  readonly findings: readonly string[]
}
export interface GhostActivity {
  readonly applied: readonly AppliedIntervention[]
  readonly suppressed: readonly SuppressedIntervention[]
}

/** A recorded value as plain text: positions as (x, y), everything else as written. */
export function formatValue(value: unknown): string {
  if (typeof value === 'object' && value !== null && 'x' in value && 'y' in value) return `(${String((value as { x: unknown }).x)}, ${String((value as { y: unknown }).y)})`
  if (typeof value === 'string') return value
  return JSON.stringify(value) ?? String(value)
}

/** What the ghost did, from the log: interventions that changed the world, and proposals the guard refused (nothing changed). */
export function ghostActivity(events: readonly GameEvent[]): GhostActivity {
  const applied: AppliedIntervention[] = []
  const suppressed: SuppressedIntervention[] = []
  for (const event of events) {
    if (event.type === 'GhostIntervention') {
      const change = events.find((e) => e.type === 'StateChanged' && e.causeEventId === event.seq)
      const deltas = change?.type === 'StateChanged' ? change.changes : []
      applied.push({
        seq: event.seq,
        turn: event.turn,
        ruleId: event.ruleId,
        description: event.description,
        triggerIds: event.evidenceEventIds,
        changeSeq: change ? change.seq : null,
        changes: deltas.map((d) => ({ entityId: d.entityId, field: d.field, from: formatValue(d.from), to: formatValue(d.to) })),
      })
    } else if (event.type === 'InterventionSuppressed') {
      suppressed.push({ seq: event.seq, turn: event.turn, ruleId: event.ruleId, description: event.description, triggerIds: event.evidenceEventIds, failedChecks: event.failedChecks, findings: event.findings })
    }
  }
  return { applied, suppressed }
}

// ---- The whole screen ----

export type ResultsModel =
  | {
      readonly ok: true
      readonly assessment: RunAssessment
      /** Evidence ids in the assessment that are not events of this log (empty when all is well). */
      readonly evidenceProblems: readonly string[]
      readonly missionName: string
      readonly seed: number | null
      readonly ghost: GhostActivity
    }
  | { readonly ok: false; readonly problems: readonly string[] }

/** Puts the scorer's assessment of a run beside the facts of its log. */
export function buildResults(events: readonly GameEvent[], scored: AssessmentResult): ResultsModel {
  if (!scored.ok) return { ok: false, problems: scored.problems }
  const start = events[0]
  const parameters = start?.type === 'RunStarted' ? start.parameters : undefined
  return {
    ok: true,
    assessment: scored,
    evidenceProblems: evidenceProblems(scored, events),
    missionName: parameters ? missionName(parameters.missionId) : 'unknown mission',
    seed: parameters ? parameters.seed : null,
    ghost: ghostActivity(events),
  }
}

/** Counts of a skill's checks by status. */
export function checkCounts(checks: readonly { readonly status: CheckStatus }[]): Record<CheckStatus, number> {
  const counts: Record<CheckStatus, number> = { passed: 0, failed: 0, notEvaluable: 0, notApplicable: 0 }
  for (const c of checks) counts[c.status] += 1
  return counts
}

/** A score in [0, 1] as a whole percentage. */
export const percent = (score: number): string => `${Math.round(score * 100)}%`
