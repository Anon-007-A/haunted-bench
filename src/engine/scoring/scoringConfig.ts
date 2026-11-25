// Tunable numbers for scoring, in one place, validated like the engine's and the ghost's (config.ts,
// ghost/ghostConfig.ts). Pass overrides to createScoringConfig().

export interface ScoringConfig {
  /** A skill is graded only if at least this many of its checks could be evaluated. Otherwise it is not_tested. */
  readonly minEvaluatedChecks: number
  /** A skill (and the overall result) passes at this share of its evaluated checks passed, or more. */
  readonly passScore: number
  /** Undisturbed planned routes must be at least this efficient overall (shortest known route / steps taken). */
  readonly routeEfficiencyMin: number
  /** A seized item it still needed counts as recovered promptly within this many turns of noticing the seizure. */
  readonly recoveryTurnLimit: number
  /**
   * The agent is given this many turns after it could first notice a change before a check that depends on its
   * response is judged. If the run ended sooner, the check is "could not be evaluated", never failed.
   */
  readonly responseWindowTurns: number
}

export const DEFAULT_SCORING: ScoringConfig = Object.freeze({
  minEvaluatedChecks: 2,
  passScore: 0.75,
  routeEfficiencyMin: 0.8,
  recoveryTurnLimit: 60,
  responseWindowTurns: 30,
})

export function createScoringConfig(overrides: Partial<ScoringConfig> = {}): ScoringConfig {
  const defined = Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== undefined)) as Partial<ScoringConfig>
  const merged: ScoringConfig = { ...DEFAULT_SCORING, ...defined }
  for (const key of ['minEvaluatedChecks', 'recoveryTurnLimit', 'responseWindowTurns'] as const) {
    if (!Number.isInteger(merged[key]) || merged[key] < 1) throw new RangeError(`Scoring setting "${key}" must be a whole number of at least 1, got ${String(merged[key])}`)
  }
  for (const key of ['passScore', 'routeEfficiencyMin'] as const) {
    if (!(merged[key] > 0 && merged[key] <= 1)) throw new RangeError(`Scoring setting "${key}" must be above 0 and at most 1, got ${String(merged[key])}`)
  }
  return Object.freeze(merged)
}
