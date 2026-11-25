// The Ghost Director: the one place that decides what the ghost wants to do this turn.
//
// It receives the TRUE world and the log so far, asks each rule in a fixed order, and returns the
// proposals. It never changes the world. The run controller takes each proposal, checks it with the
// Solvability Guard, and only then applies it (or logs InterventionSuppressed). Nothing here knows
// about the agent, the screen, replay or scoring, and nothing here is random except through the
// seeded generator in ghostSupport: the same world, log and seed always give the same proposals.
//
// A turn has TWO moments when the ghost may act, and each rule says which it belongs to:
//   beforeAction  after the agent has chosen (the choice is in the log) but before it takes effect
//   afterAction   after the action has been carried out (the default)
// `createGhost` returns one source for each moment; hand them to `runMission` as
// `preActionInterventions` and `interventions`.
import { createCorridorShiftRule } from './corridorShift'
import type { CorridorShiftSettings, RelabelSettings, SeizureSettings, ShelfShuffleSettings } from './ghostConfig'
import { createRelabelRule } from './relabel'
import { createSeizureRule } from './seizure'
import { createShelfShuffleRule } from './shelfShuffle'
import type { GhostDecision, GhostPhase, GhostProposal, GhostRule, GhostSource, GhostView } from './ghostTypes'

export interface GhostDirectorOptions {
  /** Replaces the default rule list (used by tests and, later, by the other rules). */
  readonly rules?: readonly GhostRule[]
  /** Overrides for R3's numbers. Ignored when `rules` is given. */
  readonly corridorShift?: Partial<CorridorShiftSettings>
  /** Overrides for R1's numbers. Ignored when `rules` is given. */
  readonly shelfShuffle?: Partial<ShelfShuffleSettings>
  /** Overrides for R2's numbers. Ignored when `rules` is given. */
  readonly relabel?: Partial<RelabelSettings>
  /** Overrides for R5's numbers. Ignored when `rules` is given. */
  readonly seizure?: Partial<SeizureSettings>
}

export interface RuleDecision {
  readonly ruleId: string
  readonly decision: GhostDecision
}

/** The corridor rule alone, which is what `createGhostDirector` has always used (Task 10). */
export function defaultGhostRules(options: GhostDirectorOptions = {}): readonly GhostRule[] {
  return [createCorridorShiftRule(options.corridorShift)]
}

/** Every rule built so far, in the order they are asked: R1 Shelf Shuffle, R2 Relabel, R3 Corridor Shift, R5 Seizure. */
export function allGhostRules(options: GhostDirectorOptions = {}): readonly GhostRule[] {
  return [createShelfShuffleRule(options.shelfShuffle), createRelabelRule(options.relabel), createCorridorShiftRule(options.corridorShift), createSeizureRule(options.seizure)]
}

const phaseOf = (rule: GhostRule): GhostPhase => rule.phase ?? 'afterAction'

/** Asks every rule, in order, and returns each decision with the reason for holding. Pure. */
export function evaluateGhostRules(rules: readonly GhostRule[], view: GhostView): RuleDecision[] {
  return rules.map((rule) => ({ ruleId: rule.id, decision: rule.evaluate(view) }))
}

function sourceFor(rules: readonly GhostRule[]): GhostSource {
  return (view) => {
    const proposals: GhostProposal[] = []
    for (const { decision } of evaluateGhostRules(rules, view)) {
      if (decision.kind === 'propose') proposals.push(decision.proposal)
    }
    return proposals
  }
}

/** Builds the after-action source (corridor rule only unless `rules` says otherwise). Task 10's entry point. */
export function createGhostDirector(options: GhostDirectorOptions = {}): GhostSource {
  return sourceFor((options.rules ?? defaultGhostRules(options)).filter((rule) => phaseOf(rule) === 'afterAction'))
}

export interface Ghost {
  /** Hand to `runMission({ preActionInterventions })`. */
  readonly beforeAction: GhostSource
  /** Hand to `runMission({ interventions })`. */
  readonly afterAction: GhostSource
}

/** The whole ghost: every rule, each asked at its own moment of the turn. */
export function createGhost(options: GhostDirectorOptions = {}): Ghost {
  const rules = options.rules ?? allGhostRules(options)
  return {
    beforeAction: sourceFor(rules.filter((rule) => phaseOf(rule) === 'beforeAction')),
    afterAction: sourceFor(rules.filter((rule) => phaseOf(rule) === 'afterAction')),
  }
}
