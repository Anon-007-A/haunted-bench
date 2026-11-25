// Choosing the next action.
//
// Each turn the agent:
//   1. finds its active goal (the first public objective that is still needed and not achieved),
//   2. lists the useful things it could do for that goal, plus the general fallbacks
//      (recover lost things, look again after a surprise, explore),
//   3. scores each one:  value of that kind of intent  -  walking cost  +  hint  +  commitment,
//   4. takes the best one it can actually carry out right now.
//
// "Carry out" means: if it is already in the right place and the engine's legal-action list
// contains the action, do it; otherwise take one step along the route (and the step must also be
// in the legal list). The list is the engine's own answer to "what can I do?", so the agent never
// has to guess the rules. Ties are broken the same way every time, so the choice is deterministic.

import { positionKey } from '../pathing'
import type { Action, Position } from '../types'
import type { Beliefs } from './beliefs'
import { activeGoal, waitingOnAnUnseenSource } from './goals'
import type { Goal } from './goals'
import { INTENT_CLASS_ORDER, isLegal } from './intents'
import type { Intent } from './intents'
import { directionBetween, nearestBeside, routeTo } from './navigation'
import type { PolicyWeights } from './personalities'
import { discardIntent, exploreIntent, lookAgainIntent, recoverIntent } from './search'

/** How a score was made up. Every term is in the same units as the score. */
export interface ScoreParts {
  /** What this kind of intent is worth to the personality. */
  readonly intentValue: number
  /** Minus distanceCost x steps. */
  readonly walking: number
  /** Steps of the route over tiles not seen since the latest surprise. */
  readonly staleSteps: number
  /** Minus staleRouteCost x staleSteps. */
  readonly staleRoute: number
  readonly hint: number
  readonly commitment: number
  /** The bonus for reading or exploring while the goal still lacks information. */
  readonly informationFirst: number
}

export interface ScoredIntent {
  readonly intent: Intent
  /** Steps to walk before the intent can be carried out (0 means "here"). */
  readonly distance: number
  readonly score: number
  readonly parts: ScoreParts
}

/** Why an intent that ranked above the chosen one could not be carried out this turn. */
export type Blocked = 'notInLegalList' | 'refusedRecently' | 'noStepAlongRoute'

export interface Decision {
  readonly action: Action
  readonly goal: string | null
  readonly intent: Intent | null
  /** Every intent the agent could reach, best first. */
  readonly considered: readonly ScoredIntent[]
  readonly reason: string
  /** Intents proposed but out of reach on the agent's own map (they are not scored). */
  readonly unreachable: readonly string[]
  /** Intents ranked above the chosen one that could not be carried out this turn, with why. */
  readonly blocked: readonly { readonly intentId: string; readonly why: Blocked }[]
  /** True when the active goal still lacks information (the trigger of informationFirstBonus). */
  readonly goalLacksInformation: boolean
}

export interface PolicyMemory {
  /** The intent chosen last turn, for the commitment bonus. */
  readonly previousIntentId: string | undefined
  /** Actions the engine refused, by situation, so the same mistake is not repeated at once. */
  readonly refused: ReadonlyMap<string, number>
}

/** How many turns a refusal is remembered for. */
export const REFUSAL_MEMORY_TURNS = 12

export function situationKey(b: Beliefs, action: Action): string {
  const carried = b.input.observation.inventory.map((item) => item.id).sort().join(',')
  return `${JSON.stringify(action)}@${positionKey(b.here)}|${carried}`
}

/** The tile to walk to for an intent, and how far it is, on the agent's own map. */
function destination(b: Beliefs, intent: Intent): { readonly tile: Position; readonly distance: number } | undefined {
  switch (intent.approach.kind) {
    case 'here':
      return { tile: b.here, distance: 0 }
    case 'on': {
      const distance = b.nav.distance.get(positionKey(intent.approach.target))
      return distance === undefined ? undefined : { tile: intent.approach.target, distance }
    }
    case 'adjacent':
      return nearestBeside(b.nav, intent.approach.target) ?? undefined
  }
}

/** Steps of the route to `tile` over tiles the agent last saw before its latest surprise. */
export function staleStepsTo(b: Beliefs, tile: Position): number {
  if (b.surpriseTurn === undefined) return 0
  const route = routeTo(b.nav, tile)
  if (!route) return 0
  let stale = 0
  for (const step of route.slice(1)) {
    const seen = b.memory.tiles[positionKey(step)]?.seenTurn
    if (seen !== undefined && seen < b.surpriseTurn) stale += 1
  }
  return stale
}

function evaluate(b: Beliefs, intent: Intent, weights: PolicyWeights, memory: PolicyMemory, goalLacksInformation: boolean): ScoredIntent | undefined {
  const reach = destination(b, intent)
  if (!reach) return undefined // the agent cannot get there, as far as it knows
  const { distance } = reach
  const value = intent.cls === 'discard' ? (weights.intentValue.discard ?? 0) : weights.intentValue[intent.cls]
  const staleSteps = weights.staleRouteCost !== 0 ? staleStepsTo(b, reach.tile) : 0
  const parts: ScoreParts = {
    intentValue: value,
    walking: 0 - weights.distanceCost * distance, // (0 - x rather than -x: a zero stays 0, not -0, in plain data)
    staleSteps,
    staleRoute: 0 - weights.staleRouteCost * staleSteps,
    hint: intent.hinted ? weights.hintBonus : 0,
    commitment: memory.previousIntentId === intent.id ? weights.commitmentBonus : 0,
    informationFirst: goalLacksInformation && (intent.cls === 'read' || intent.cls === 'explore') ? weights.informationFirstBonus : 0,
  }
  // The first four terms in the same order as before Task 13, so the neutral score is the same number.
  const score =
    parts.intentValue -
    weights.distanceCost * distance +
    parts.hint +
    parts.commitment +
    parts.staleRoute +
    parts.informationFirst
  return { intent, distance, score, parts }
}

function byScore(a: ScoredIntent, b: ScoredIntent): number {
  if (b.score !== a.score) return b.score - a.score
  const classes = INTENT_CLASS_ORDER.indexOf(a.intent.cls) - INTENT_CLASS_ORDER.indexOf(b.intent.cls)
  if (classes !== 0) return classes
  return a.intent.id < b.intent.id ? -1 : a.intent.id > b.intent.id ? 1 : 0
}

/** The one step (or the action itself) that moves this intent forward, or why it cannot be taken now. */
function nextAction(b: Beliefs, scored: ScoredIntent, memory: PolicyMemory): { readonly action: Action } | { readonly blocked: Blocked } {
  const { intent } = scored
  const check = (action: Action): Blocked | undefined => {
    if (!isLegal(action, b.input.legalActions)) return 'notInLegalList'
    const refusedAt = memory.refused.get(situationKey(b, action))
    return refusedAt === undefined || b.turn - refusedAt > REFUSAL_MEMORY_TURNS ? undefined : 'refusedRecently'
  }
  if (scored.distance === 0) {
    if (!intent.act) return { blocked: 'noStepAlongRoute' }
    const why = check(intent.act)
    return why ? { blocked: why } : { action: intent.act }
  }
  let target = intent.approach.kind === 'on' ? intent.approach.target : undefined
  if (intent.approach.kind === 'adjacent') target = nearestBeside(b.nav, intent.approach.target)?.tile
  if (!target) return { blocked: 'noStepAlongRoute' }
  const route = routeTo(b.nav, target)
  const next = route?.[1]
  const direction = next ? directionBetween(b.here, next) : null
  if (!direction) return { blocked: 'noStepAlongRoute' }
  const move: Action = { kind: 'move', direction }
  const why = check(move)
  return why ? { blocked: why } : { action: move }
}

export function decide(b: Beliefs, weights: PolicyWeights, memory: PolicyMemory): Decision {
  const goal: Goal | undefined = activeGoal(b)
  const proposed: Intent[] = goal ? goal.propose(b, { probeReaderFirst: weights.probeReaderFirst }) : []
  // Looking again at places already seen is for when something may have changed there. If the goal is waiting
  // for information that no source the agent knows can give, it is not there: explore instead, if it can.
  const explore = exploreIntent(b)
  const lookAgain = explore && waitingOnAnUnseenSource(b, goal) ? undefined : lookAgainIntent(b)
  // Putting down a tag it no longer needs is only ever proposed if the personality values it.
  const discard = weights.intentValue.discard !== undefined ? discardIntent(b) : undefined
  for (const extra of [recoverIntent(b), lookAgain, explore, discard]) if (extra) proposed.push(extra)
  const goalLacksInformation = (goal?.missingInformation?.(b).length ?? 0) > 0
  const seen = new Set<string>()
  const considered: ScoredIntent[] = []
  const unreachable: string[] = []
  for (const intent of proposed) {
    if (seen.has(intent.id)) continue
    seen.add(intent.id)
    const scored = evaluate(b, intent, weights, memory, goalLacksInformation)
    if (scored) considered.push(scored)
    else unreachable.push(intent.id)
  }
  considered.sort(byScore)
  const blocked: { intentId: string; why: Blocked }[] = []
  for (const scored of considered) {
    const next = nextAction(b, scored, memory)
    if ('action' in next) {
      return { action: next.action, goal: goal?.id ?? null, intent: scored.intent, considered, reason: scored.intent.reason, unreachable, blocked, goalLacksInformation }
    }
    blocked.push({ intentId: scored.intent.id, why: next.blocked })
  }
  return { action: { kind: 'wait' }, goal: goal?.id ?? null, intent: null, considered, reason: 'nothing I can do makes progress, so I wait', unreachable, blocked, goalLacksInformation }
}
