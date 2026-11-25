// The solvability guard: what it reports, and how it decides about a proposed change.
//
// SOLVABLE means: from this exact world, looking at the TRUE state (hidden roles, the real code, the
// real record), there is a way for an agent to carry out the mission, whether or not any agent could
// work it out. It is a statement about the world, never about what the tested agent happens to know.
//
// A mission supplies its own checker (see MissionDefinition.checkSolvability). This file is the
// mission-independent part: the shape of a report, and `vetIntervention`, which asks the checker
// about the world BEFORE and AFTER a proposed change and refuses the change if it breaks anything.
//
// Rules this guard follows:
//   - It never changes the world it is given. The proposal is applied to a copy.
//   - It refuses a change only for what the change itself BREAKS: a check that held before and would
//     fail after. If the mission was already impossible (for example the agent jammed the keypad
//     itself), a harmless change is not blamed for it.
//   - A refused change is refused whole: none of it is applied.
//   - It knows nothing about agents, the ghost, the runner or the screen.

import type { EngineConfig, StateDelta } from './types'
import { applyDeltas } from './world'
import type { WorldState } from './world'

export type CheckStatus = 'passed' | 'failed' | 'notApplicable'

export interface CheckResult<Id extends string = string> {
  readonly id: Id
  readonly status: CheckStatus
  /** Plain-English lines saying what was found. Always present for a failed check. */
  readonly findings: readonly string[]
}

export interface SolvabilityReport<Id extends string = string> {
  /** True when no check failed. */
  readonly solvable: boolean
  readonly checks: readonly CheckResult<Id>[]
}

/** A mission's own solvability checker. Pure: it reads the world and changes nothing. */
/**
 * `changes` is the proposal being judged (empty or left out when judging a world as it stands). A
 * world alone cannot say what an agent already knows, but a change can show that something it
 * learned has just been overwritten.
 */
export type SolvabilityChecker = (world: WorldState, config: EngineConfig, changes?: readonly StateDelta[]) => SolvabilityReport

export function failedChecks(report: SolvabilityReport): CheckResult[] {
  return report.checks.filter((check) => check.status === 'failed')
}

/** The checks that fail in `after` but did not fail in `before`: what a change itself broke. */
export function newlyBroken(before: SolvabilityReport, after: SolvabilityReport): CheckResult[] {
  const alreadyFailing = new Set(failedChecks(before).map((check) => check.id))
  return failedChecks(after).filter((check) => !alreadyFailing.has(check.id))
}

export interface Proposal {
  readonly ruleId: string
  readonly deltas: readonly StateDelta[]
}

export type Verdict =
  /** Safe to apply. `world` is the world with the change applied (a new object; the original is untouched). */
  | { readonly kind: 'allowed'; readonly world: WorldState; readonly before: SolvabilityReport; readonly after: SolvabilityReport }
  /** Would break the mission. Nothing was applied. */
  | {
      readonly kind: 'suppressed'
      readonly failedChecks: readonly string[]
      readonly findings: readonly string[]
      readonly before: SolvabilityReport
      readonly after: SolvabilityReport
    }
  /** The change does not even fit the world (a bug in whatever proposed it). Nothing was applied. */
  | { readonly kind: 'invalid'; readonly message: string }

/**
 * Decides whether a proposed change may be applied. Pure: the world is never modified, and the same
 * inputs always give the same verdict.
 */
export function vetIntervention(world: WorldState, proposal: Proposal, config: EngineConfig, check: SolvabilityChecker): Verdict {
  let proposed: WorldState
  try {
    proposed = proposal.deltas.length > 0 ? applyDeltas(world, proposal.deltas) : world
  } catch (error) {
    return { kind: 'invalid', message: error instanceof Error ? error.message : String(error) }
  }

  const before = check(world, config)
  // A change that changes nothing cannot break anything.
  const after = proposed === world ? before : check(proposed, config, proposal.deltas)

  const broken = newlyBroken(before, after)
  if (broken.length === 0) return { kind: 'allowed', world: proposed, before, after }
  return {
    kind: 'suppressed',
    failedChecks: broken.map((entry) => entry.id),
    findings: broken.flatMap((entry) => entry.findings),
    before,
    after,
  }
}
