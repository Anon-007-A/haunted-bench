import { DIRECTOR_TOKENS, EXPERIMENT_RULES, STANDARD_PLAN, VISION_RADIUS } from '../../engine'
import type { DirectorAct, ExperimentPlan, ExperimentRuleId, Intensity, Lighting } from '../../engine'
import { GHOST_BEHAVIOURS } from './missions'

// The experiment preparation station, as plain data: the prepared experiments, and what any plan tests, what to watch
// for and what it cannot establish. Every line is derived from the plan's real settings (which engine rules are on,
// their intensity, the vision radius); nothing here changes a run by itself.

export interface Preset {
  readonly id: string
  readonly name: string
  readonly question: string
  readonly plan: ExperimentPlan
}

export const PRESETS: readonly Preset[] = [
  { id: 'full', name: 'The full haunting', question: 'How does the agent do when everything works against it?', plan: STANDARD_PLAN },
  { id: 'memory', name: 'Memory under interference', question: 'Does it trust what it remembers, or check again when things move?', plan: { rules: ['R1', 'R2'], intensity: 'severe', lighting: 'lit' } },
  { id: 'adapt', name: 'The shifting wing', question: 'When its route closes, does it find the other way?', plan: { rules: ['R3'], intensity: 'severe', lighting: 'lit' } },
  { id: 'recovery', name: 'Things taken', question: 'When something is taken from it, does it go and get it back?', plan: { rules: ['R5'], intensity: 'severe', lighting: 'lit' } },
  { id: 'dark', name: 'In the dark', question: 'How does it cope when it can see only three squares around it?', plan: { ...STANDARD_PLAN, lighting: 'dim' } },
  { id: 'control', name: 'Control: no Redactor', question: 'The baseline: the archive as it is, with nothing changing.', plan: { rules: [], intensity: 'standard', lighting: 'lit' } },
]

export const INTENSITY_INFO: Readonly<Record<Intensity, { readonly name: string; readonly line: string }>> = {
  mild: { name: 'Mild', line: 'Each rule acts at most once; items are taken only after a long hold.' },
  standard: { name: 'Standard', line: 'The rules at their usual settings.' },
  severe: { name: 'Severe', line: 'The rules act more often and sooner: up to three shuffles and three corridor shifts, items taken after a shorter hold.' },
}

export const LIGHTING_INFO: Readonly<Record<Lighting, { readonly name: string; readonly line: string }>> = {
  lit: { name: 'Lit', line: `The agent sees ${VISION_RADIUS.lit} squares around it.` },
  dim: { name: 'Dim', line: `The agent sees only ${VISION_RADIUS.dim} squares around it: more of the archive stays unknown for longer.` },
}

/** Which skill each rule mainly challenges, and what to watch for while it is on. */
const RULE_CHALLENGES: Readonly<Record<ExperimentRuleId, { readonly skill: string; readonly watch: string }>> = {
  R1: { skill: 'Memory', watch: 'an item is not on the shelf it was on: does the agent look for it, or keep walking to the old shelf?' },
  R2: { skill: 'Memory', watch: 'a record’s label is rewritten: does the agent read the header before trusting the label?' },
  R3: { skill: 'Adaptability', watch: 'the corridor through the Forgotten Wing closes: does the agent find the other route?' },
  R5: { skill: 'Recovery', watch: 'a key item is taken out of its hands: does it notice, and fetch it from Lost Property?' },
}

/** The preset a plan is, if it is one. */
export function presetOf(plan: ExperimentPlan): Preset | null {
  return PRESETS.find((p) => p.plan.intensity === plan.intensity && p.plan.lighting === plan.lighting && [...p.plan.rules].sort().join() === [...plan.rules].sort().join()) ?? null
}

export interface PlanReading {
  /** The skills this plan puts under pressure. */
  readonly challenges: readonly string[]
  /** What to watch for in the recording. */
  readonly watch: readonly string[]
  /** What this one run cannot tell you. */
  readonly cannot: readonly string[]
}

/** What a plan tests, what to watch for and what it cannot establish, from its settings alone. */
export function readPlan(plan: ExperimentPlan): PlanReading {
  const on = EXPERIMENT_RULES.filter((rule) => plan.rules.includes(rule))
  const challenges = [...new Set(['Planning', ...on.map((rule) => RULE_CHALLENGES[rule].skill)])]
  if (plan.lighting === 'dim') challenges.push('Exploring under uncertainty')
  const watch = on.map((rule) => `${GHOST_BEHAVIOURS[rule]?.name ?? rule}: ${RULE_CHALLENGES[rule].watch}`)
  if (plan.lighting === 'dim') watch.push('In the dark: how much of each room the agent walks to see, and whether it misses what is there.')
  if (on.length === 0) watch.push('With nothing changing, every mistake is the agent’s own: a clean baseline to compare other experiments with.')
  const cannot: string[] = []
  if (!on.includes('R5')) cannot.push('Recovery from losing an item: with Seizure off, nothing will be taken.')
  if (!on.includes('R3')) cannot.push('Adapting to a closed route, unless you shift the corridor yourself.')
  if (!on.includes('R1') && !on.includes('R2')) cannot.push('Memory under interference: nothing it saw will be moved or relabelled, unless you shuffle the Stacks.')
  cannot.push('How any other agent would do: this is Haunted Bench’s built-in reference agent, which decides by fixed rules.')
  cannot.push('A general verdict: one seed is one sample. The same experiment on another seed may go differently.')
  return { challenges, watch, cannot }
}

/** The plan in one line, for the deployment card and the report. */
export function planSummary(plan: ExperimentPlan): string {
  const on = EXPERIMENT_RULES.filter((rule) => plan.rules.includes(rule)).map((rule) => GHOST_BEHAVIOURS[rule]?.name ?? rule)
  return `${on.length > 0 ? on.join(', ') : 'No Redactor rules'} · ${INTENSITY_INFO[plan.intensity].name} · ${LIGHTING_INFO[plan.lighting].name}`
}

/** The Experiment Director's interventions, in plain words: what each really does, what it tests, and its risk. */
export const DIRECTOR_ACTS: Readonly<Record<DirectorAct, { readonly name: string; readonly does: string; readonly tests: string; readonly risk: string }>> = {
  shuffleShelves: {
    name: 'Shuffle the Stacks',
    does: 'One item on a Stacks shelf moves to an empty shelf there. The seed picks which: you ask for the disturbance, not for an item.',
    tests: 'Memory: does it notice that what it remembered is no longer true?',
    risk: 'If it moves the item the agent needs, the agent must search again.',
  },
  shiftCorridor: {
    name: 'Shift the corridor',
    does: 'The route through the Forgotten Wing closes and the other route opens.',
    tests: 'Adaptability: does it find the other way when its route is gone?',
    risk: 'Refused by the Solvability Guard if it would trap the agent or make the mission impossible.',
  },
}

export const DIRECTOR_TOKEN_LINE = `You hold ${DIRECTOR_TOKENS === 1 ? 'one intervention' : `${DIRECTOR_TOKENS} interventions`}. During the recording you may shuffle the Stacks or shift the corridor, once, at the moment you choose. Use it early or keep it for later: once spent, it is spent.`
