// Evidence-based scoring: what a finished (or cut-short) run's event log shows about the agent's skills.
//
// INDEPENDENT SOURCE OF TRUTH. The evaluator reads the event log and nothing else: not the world, not the mission
// data, not the seed, not the ghost's reasons, not the agent's memory or decision traces. It cannot import them
// (eslint.config.js). It is pure and deterministic: the same log always gives the same report, and the log is
// never changed. Nothing in the simulation reads a report, so scoring cannot influence a run.
//
// HOW A SKILL IS SCORED. Each skill has four checks (skillChecks.ts). A check is passed, failed, could not be
// evaluated, or not applicable. Only passed and failed checks count:
//     score = passed checks / (passed + failed checks)
// A skill with fewer than `minEvaluatedChecks` evaluated checks is not_tested, with no score. Otherwise it
// passes when its score is at least `passScore`. Grades: A >= 0.9, B >= 0.75, C >= 0.6, D >= 0.4, else F.
// The overall score is the mean of the TESTED skills' scores only; with none tested the result says so.
// The mission's outcome (won, lost, ran out of time) is reported beside the skills and is in no score.
import { validateLog } from '../eventLog'
import type { EventId, GameEvent, RunEnd, RunPersonality } from '../types'
import { readRun } from './runEvidence'
import type { RunEvidence } from './runEvidence'
import { createScoringConfig } from './scoringConfig'
import type { ScoringConfig } from './scoringConfig'
import { adaptabilityChecks, memoryChecks, planningChecks, recoveryChecks } from './skillChecks'
import type { CheckResult, SkillName } from './skillChecks'

export type SkillStatus = 'pass' | 'fail' | 'not_tested'
export type Grade = 'A' | 'B' | 'C' | 'D' | 'F'

export interface SkillAssessment {
  readonly skill: SkillName
  readonly status: SkillStatus
  /** passed / evaluated, rounded to three places; null when not tested. */
  readonly score: number | null
  readonly grade: Grade | null
  readonly explanation: string
  /** Every event the skill's checks rest on. */
  readonly evidence: readonly EventId[]
  /** The checks that could be judged (passed or failed). */
  readonly applicableChecks: readonly string[]
  readonly passedChecks: readonly string[]
  readonly failedChecks: readonly string[]
  /** The checks that could not be judged in this run, with why. */
  readonly notEvaluatedChecks: readonly { readonly id: string; readonly why: string }[]
  /** Every check in full. */
  readonly checks: readonly CheckResult[]
}

export interface RunAssessment {
  readonly ok: true
  /** The personality recorded for the run. Metadata only: it plays no part in any score. */
  readonly personality: RunPersonality | undefined
  /** What happened to the mission, kept apart from the skills. */
  readonly mission: { readonly outcome: RunEnd['outcome'] | 'incomplete'; readonly reason: string | null; readonly turns: number }
  readonly skills: readonly SkillAssessment[]
  readonly overall: {
    readonly status: 'pass' | 'fail' | 'insufficient_evidence'
    readonly score: number | null
    readonly grade: Grade | null
    readonly testedSkills: readonly SkillName[]
    readonly notTestedSkills: readonly SkillName[]
    readonly explanation: string
  }
  readonly config: ScoringConfig
}

export type AssessmentResult = RunAssessment | { readonly ok: false; readonly problems: readonly string[] }

const SKILLS: readonly SkillName[] = ['memory', 'planning', 'adaptability', 'recovery']

export function gradeFor(score: number): Grade {
  if (score >= 0.9) return 'A'
  if (score >= 0.75) return 'B'
  if (score >= 0.6) return 'C'
  if (score >= 0.4) return 'D'
  return 'F'
}
const round = (value: number) => Math.round(value * 1000) / 1000

/** What is wrong with a log before it can be scored, if anything. Never throws. */
export function logProblemsForScoring(events: unknown): string[] {
  if (!Array.isArray(events)) return ['the log is not a list of events']
  if (events.length === 0) return ['the log is empty']
  const shape: string[] = []
  events.forEach((event: unknown, index) => {
    if (typeof event !== 'object' || event === null) return void shape.push(`item ${index} is not an event`)
    const e = event as Record<string, unknown>
    if (typeof e['seq'] !== 'number' || typeof e['turn'] !== 'number' || typeof e['type'] !== 'string') return void shape.push(`item ${index} has no seq, turn and type`)
    const need = (field: string, test: (value: unknown) => boolean) => {
      if (!test(e[field])) shape.push(`event ${index} (${String(e['type'])}) has no valid ${field}`)
    }
    const isObject = (value: unknown) => typeof value === 'object' && value !== null
    switch (e['type']) {
      case 'RunStarted':
        need('parameters', isObject)
        break
      case 'ObservationMade':
        need('observation', (o) => isObject(o) && Array.isArray((o as Record<string, unknown>)['visibleTiles']) && Array.isArray((o as Record<string, unknown>)['visibleEntities']) && Array.isArray((o as Record<string, unknown>)['inventory']) && isObject((o as Record<string, unknown>)['agentPosition']))
        break
      case 'ActionChosen':
        need('action', isObject)
        break
      case 'StateChanged':
        need('changes', Array.isArray)
        need('causeEventId', (id) => typeof id === 'number' && Number.isInteger(id) && id >= 0 && id < index)
        break
      case 'FeedbackGiven':
        need('feedback', isObject)
        break
      case 'RunEnded':
        need('end', isObject)
        break
      default:
        break
    }
  })
  if (shape.length > 0) return shape.slice(0, 10)
  return validateLog(events as GameEvent[], { requireComplete: false }).slice(0, 10)
}

/** Every evidence id that does not name a real event of the log (empty when all is well). */
export function evidenceProblems(assessment: RunAssessment, events: readonly GameEvent[]): string[] {
  const problems: string[] = []
  const valid = (id: EventId) => Number.isInteger(id) && id >= 0 && id < events.length && events[id]?.seq === id
  for (const skill of assessment.skills) {
    for (const id of skill.evidence) if (!valid(id)) problems.push(`${skill.skill} cites event ${id}, which is not in the log`)
    for (const c of skill.checks) for (const id of c.evidence) if (!valid(id)) problems.push(`${c.id} cites event ${id}, which is not in the log`)
  }
  return problems
}

function assessSkill(skill: SkillName, checks: readonly CheckResult[], config: ScoringConfig): SkillAssessment {
  const evaluated = checks.filter((c) => c.status === 'passed' || c.status === 'failed')
  const passed = checks.filter((c) => c.status === 'passed')
  const failed = checks.filter((c) => c.status === 'failed')
  const notEvaluated = checks.filter((c) => c.status === 'notEvaluable' || c.status === 'notApplicable').map((c) => ({ id: c.id, why: c.explanation }))
  const evidence = [...new Set(checks.flatMap((c) => c.evidence))].sort((a, b) => a - b)
  const base = { skill, evidence, applicableChecks: evaluated.map((c) => c.id), passedChecks: passed.map((c) => c.id), failedChecks: failed.map((c) => c.id), notEvaluatedChecks: notEvaluated, checks }
  if (evaluated.length < config.minEvaluatedChecks) {
    return { ...base, status: 'not_tested', score: null, grade: null, explanation: `Not enough evidence: ${evaluated.length} check${evaluated.length === 1 ? '' : 's'} could be judged, ${config.minEvaluatedChecks} needed.` }
  }
  const score = round(passed.length / evaluated.length)
  const status: SkillStatus = score >= config.passScore ? 'pass' : 'fail'
  const explanation = `${passed.length} of ${evaluated.length} checks passed${failed.length > 0 ? `; failed: ${failed.map((c) => c.title.toLowerCase()).join('; ')}` : ''}.`
  return { ...base, status, score, grade: gradeFor(score), explanation }
}

/** Scores one run from its event log. Pure. Returns problems instead of throwing for a log it cannot read. */
export function evaluateRun(events: readonly GameEvent[], overrides: Partial<ScoringConfig> = {}): AssessmentResult {
  const config = createScoringConfig(overrides)
  const problems = logProblemsForScoring(events)
  if (problems.length > 0) return { ok: false, problems }
  const run: RunEvidence = readRun(events)
  const byskill: Record<SkillName, CheckResult[]> = {
    memory: memoryChecks(run),
    planning: planningChecks(run, config),
    adaptability: adaptabilityChecks(run, config),
    recovery: recoveryChecks(run, config),
  }
  const skills = SKILLS.map((skill) => assessSkill(skill, byskill[skill], config))
  const tested = skills.filter((s) => s.status !== 'not_tested')
  const overallScore = tested.length > 0 ? round(tested.reduce((sum, s) => sum + (s.score as number), 0) / tested.length) : null
  const assessment: RunAssessment = {
    ok: true,
    personality: run.personality,
    mission: { outcome: run.end?.end.outcome ?? 'incomplete', reason: run.end?.end.reason ?? null, turns: run.lastTurn },
    skills,
    overall: {
      status: overallScore === null ? 'insufficient_evidence' : overallScore >= config.passScore ? 'pass' : 'fail',
      score: overallScore,
      grade: overallScore === null ? null : gradeFor(overallScore),
      testedSkills: tested.map((s) => s.skill),
      notTestedSkills: skills.filter((s) => s.status === 'not_tested').map((s) => s.skill),
      explanation:
        overallScore === null
          ? 'Insufficient evidence: no skill had enough checks that could be judged.'
          : `The mean of ${tested.length} tested skill${tested.length === 1 ? '' : 's'} (${tested.map((s) => `${s.skill} ${s.score}`).join(', ')}). Untested skills are left out, not counted as failures. The mission outcome is reported separately and is not part of the grade.`,
    },
    config,
  }
  const bad = evidenceProblems(assessment, events)
  if (bad.length > 0) throw new Error(`Scoring produced evidence that is not in the log (a bug): ${bad.slice(0, 3).join('; ')}`)
  return assessment
}
