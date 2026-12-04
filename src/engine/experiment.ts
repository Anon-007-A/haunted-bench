// Experiments: the conditions a human sets for a run, and the interventions the Experiment Director asks for during one.
//
// An EXPERIMENT is the run's input, alongside the seed and the agent:
//   plan      chosen before the run. Which Redactor rules are active, how hard they push (their own settings), and
//             how far the agent can see (the engine's vision radius). Every option changes a real engine parameter.
//   requests  the Experiment Director's interventions, each at a turn. At most DIRECTOR_TOKENS of them.
//
// A request is carried out in the INTERVENE step of its turn, before the Redactor's rules, as an intervention like any
// other: checked by the Solvability Guard (a request that would make the mission impossible is refused whole and logged
// as refused), written to the log as a GhostIntervention under its own rule ID (D1, D2: never a Redactor rule's), with
// the RunStarted event as its evidence. The experiment itself is written into RunStarted's parameters, so the log alone
// says what the human set and asked for.
//
// Deterministic like the rest of the engine: the same seed, agent and experiment give the same log. Because a request
// acts only on its own turn, a run with a request at turn T is identical to the run without it up to that point: the
// human's decision branches the experiment there and nowhere earlier (experiment.test.ts checks this).
//
// The human is never given the agent's place. A request changes the world, never what the agent knows: the agent finds
// out the ordinary way, by looking. Nothing here reads the agent's memory or sends it anything.
import { DEFAULT_CONFIG, createConfig } from './config'
import { createRng } from './rng'
import { allGhostRules, createGhost } from './ghost/director'
import type { Ghost } from './ghost/director'
import { validDestinations } from './ghost/ghostSupport'
import type { GhostRule } from './ghost/ghostTypes'
import { runMission } from './runner'
import type { Intervention, InterventionSource, RunResult } from './runner'
import type { Agent } from './agent/agentInterface'
import type { EngineConfig, RunPersonality, Seed } from './types'
import { corridorLayout, isItem, onlyEntityOfKind, slotIdOf, zoneAt, getEntity } from './world'
import type { ItemEntity } from './world'

/** The Redactor rules an experiment can switch on or off. */
export const EXPERIMENT_RULES = ['R1', 'R2', 'R3', 'R5'] as const
export type ExperimentRuleId = (typeof EXPERIMENT_RULES)[number]
export type Intensity = 'mild' | 'standard' | 'severe'
export type Lighting = 'lit' | 'dim'

export interface ExperimentPlan {
  readonly rules: readonly ExperimentRuleId[]
  readonly intensity: Intensity
  readonly lighting: Lighting
}

export type DirectorAct = 'shuffleShelves' | 'shiftCorridor'
export interface DirectorRequest {
  /** The turn whose INTERVENE step carries it out. The agent sees the result from the next turn's look. */
  readonly turn: number
  readonly act: DirectorAct
}

export interface Experiment {
  readonly plan: ExperimentPlan
  readonly requests: readonly DirectorRequest[]
}

/** How many interventions the Experiment Director has in one experiment. */
export const DIRECTOR_TOKENS = 1
/** The rule IDs the Director's interventions are logged under. Never a Redactor rule's ID. */
export const DIRECTOR_RULE_IDS: Readonly<Record<DirectorAct, string>> = { shuffleShelves: 'D1', shiftCorridor: 'D2' }
export const isDirectorRule = (ruleId: string) => ruleId === 'D1' || ruleId === 'D2' || ruleId === 'D3' || ruleId === 'D4' || ruleId === 'D5'

/** The standard experiment: every rule, default settings, normal sight. The same run the client flow always made. */
export const STANDARD_PLAN: ExperimentPlan = Object.freeze({ rules: [...EXPERIMENT_RULES], intensity: 'standard', lighting: 'lit' })

/** How far the agent sees, by lighting. The engine's own setting (EngineConfig.visionRadius). */
export const VISION_RADIUS: Readonly<Record<Lighting, number>> = { lit: DEFAULT_CONFIG.visionRadius, dim: 3 }

/** Each intensity, as the rules' own settings. Standard is every rule's default (no overrides). */
export const INTENSITY_SETTINGS: Readonly<Record<Intensity, Parameters<typeof allGhostRules>[0]>> = {
  mild: { corridorShift: { maxShifts: 1 }, shelfShuffle: { maxShuffles: 1 }, relabel: { maxRelabels: 1 }, seizure: { holdTurns: 140, cooldownTurns: 260 } },
  standard: {},
  severe: {
    corridorShift: { maxShifts: 3, usesRequired: 2, cooldownTurns: 25 },
    shelfShuffle: { maxShuffles: 3, cooldownTurns: 20 },
    relabel: { maxRelabels: 2, cooldownTurns: 20 },
    seizure: { holdTurns: 70, cooldownTurns: 160 },
  },
}

/** What is wrong with an experiment, in plain words; empty when it is valid. */
export function experimentProblems(experiment: Experiment): string[] {
  const problems: string[] = []
  const { plan, requests } = experiment
  if (!Array.isArray(plan.rules) || plan.rules.some((rule) => !EXPERIMENT_RULES.includes(rule)) || new Set(plan.rules).size !== plan.rules.length) problems.push('the plan lists an unknown or repeated rule')
  if (!['mild', 'standard', 'severe'].includes(plan.intensity)) problems.push('the plan has an unknown intensity')
  if (!['lit', 'dim'].includes(plan.lighting)) problems.push('the plan has an unknown lighting')
  if (!Array.isArray(requests) || requests.length > DIRECTOR_TOKENS) problems.push(`at most ${DIRECTOR_TOKENS} Director intervention may be requested`)
  for (const request of requests ?? []) {
    if (!Number.isInteger(request.turn) || request.turn < 1) problems.push('a Director request has no valid turn')
    if (request.act !== 'shuffleShelves' && request.act !== 'shiftCorridor') problems.push('a Director request has an unknown act')
  }
  return problems
}

/** The engine configuration an experiment runs with. */
export function experimentConfig(plan: ExperimentPlan): EngineConfig {
  return createConfig({ visionRadius: VISION_RADIUS[plan.lighting] })
}

/** The Redactor an experiment runs with: only its chosen rules, at its intensity. */
export function experimentGhost(plan: ExperimentPlan): Ghost {
  const rules: GhostRule[] = allGhostRules(INTENSITY_SETTINGS[plan.intensity]).filter((rule) => (plan.rules as readonly string[]).includes(rule.id))
  return createGhost({ rules })
}

/** The Experiment Director's interventions, as an intervention source for the run controller. */
export function directorSource(experiment: Experiment): InterventionSource {
  return ({ world, turn, events }) => {
    const started = events[0]
    if (started?.type !== 'RunStarted') return []
    const seed = started.parameters.seed
    const proposals: Intervention[] = []
    for (const request of experiment.requests) {
      if (request.turn !== turn) continue
      const ruleId = DIRECTOR_RULE_IDS[request.act]
      if (request.act === 'shiftCorridor') {
        const corridor = onlyEntityOfKind(world, 'corridor')
        const from = corridorLayout(world)
        const to = from === 'A' ? 'B' : 'A'
        proposals.push({
          ruleId,
          description: `Experiment Director's request on turn ${turn}: shift the corridor (layout ${from} closes, layout ${to} opens).`,
          evidenceEventIds: [started.seq],
          deltas: [{ entityId: corridor.id, field: 'layout', from, to }],
        })
      } else {
        // One item on a shelf in the Stacks is moved to an empty shelf there. Which, and where, is chosen by the run's
        // seed and the turn alone: the human asks for a disturbance, not for a particular item.
        const rng = createRng(seed).fork(`director:shuffle:turn${turn}`)
        const onShelves = Object.keys(world.entities)
          .sort()
          .map((id) => world.entities[id])
          .filter((entity): entity is ItemEntity => entity !== undefined && isItem(entity))
          .filter((item) => {
            const slot = getEntity(world, slotIdOf(item.fields.location) ?? '')
            return slot?.kind === 'shelfSlot' && zoneAt(world.map, slot.fields.position) === 'stacks'
          })
          .filter((item) => validDestinations(world, item).length > 0)
        if (onShelves.length === 0) {
          proposals.push({ ruleId, description: `Experiment Director's request on turn ${turn}: shuffle the Stacks. Nothing on the shelves could be moved.`, evidenceEventIds: [started.seq], deltas: [] })
          continue
        }
        const item = rng.pick(onShelves)
        const destination = rng.pick(validDestinations(world, item))
        proposals.push({
          ruleId,
          description: `Experiment Director's request on turn ${turn}: shuffle the Stacks (moved ${item.id} from ${slotIdOf(item.fields.location)} to ${destination.id}).`,
          evidenceEventIds: [started.seq],
          deltas: [{ entityId: item.id, field: 'location', from: item.fields.location, to: `slot:${destination.id}` }],
        })
      }
    }
    return proposals
  }
}

/** Plays one experiment to its end. The experiment is written into the run's RunStarted parameters. */
export function runExperiment(options: { readonly seed: Seed; readonly agent: Agent; readonly personality?: RunPersonality; readonly experiment: Experiment }): RunResult {
  const problems = experimentProblems(options.experiment)
  if (problems.length > 0) throw new RangeError(`This experiment cannot be run: ${problems.join('; ')}.`)
  const ghost = experimentGhost(options.experiment.plan)
  return runMission({
    seed: options.seed,
    agent: options.agent,
    ...(options.personality ? { personality: options.personality } : {}),
    config: experimentConfig(options.experiment.plan),
    experiment: options.experiment,
    // The Director's request first, then the Redactor's rules, in the same INTERVENE step.
    directorInterventions: directorSource(options.experiment),
    interventions: ghost.afterAction,
    preActionInterventions: ghost.beforeAction,
  })
}
