// Decision traces: why the agent chose what it chose, in plain data, from what the agent itself knew.
//
// A trace is built AFTER the decision, from the agent's own beliefs (its memory and this turn's input) and the
// decision the policy made. Nothing in it is used to make any decision, so turning traces off changes nothing
// the agent does (a test checks that). It never sees the world, the seed, the log or the ghost: it is agent
// code, and the agent's import rules (eslint.config.js) forbid all of those.
//
// It records: the turn, the personality, the active goal, the chosen intent and action, why, the score and the
// factors that made it up, every other option it scored with why it was not chosen, the options it could not
// reach, and whether the choice rests on uncertain or possibly out-of-date information.
import { positionKey } from '../pathing'
import type { Action, PersonalityId, Position } from '../types'
import type { Beliefs } from './beliefs'
import { headerOf } from './beliefs'
import type { IntentClass } from './intents'
import type { PolicyWeights } from './personalities'
import { staleStepsTo } from './policy'
import type { Blocked, Decision, ScoreParts, ScoredIntent } from './policy'
import { nearestBeside } from './navigation'
import { activeGoal } from './goals'
import { CLAIM } from './vocabulary'

export interface AlternativeTrace {
  readonly intentId: string
  readonly cls: IntentClass
  readonly score: number
  readonly distance: number
  /** Why it was not the choice. */
  readonly whyNot: string
}

export interface DecisionTrace {
  readonly turn: number
  /** The personality whose weights made the decision ("custom" for hand-set weights). */
  readonly personality: PersonalityId | 'custom'
  readonly goal: string | null
  /**
   * What the active goal still needs to be told, as the names of claims (for example "codePart2"). From the agent's own
   * beliefs; never a value.
   */
  readonly missing: readonly string[]
  readonly intent: {
    readonly id: string
    readonly cls: IntentClass
    readonly reason: string
    /** The square it is heading for or acting beside, from its own map; null when it acts where it stands. */
    readonly target: Position | null
    /** A source it read pointed at this target. */
    readonly hinted: boolean
  } | null
  readonly action: Action
  /** Why this action, in one or two sentences. */
  readonly why: string
  /** The chosen intent's score and how it was made up (null when the agent waits for want of anything to do). */
  readonly score: (ScoreParts & { readonly total: number; readonly distance: number }) | null
  /** The personality's settings that shape every score (the per-intent values are in `score`). */
  readonly weights: {
    readonly distanceCost: number
    readonly staleRouteCost: number
    readonly hintBonus: number
    readonly commitmentBonus: number
    readonly informationFirstBonus: number
    readonly probeReaderFirst: boolean
  }
  /** Was the bonus for gathering information in force this turn (the goal still lacked something)? */
  readonly goalLacksInformation: boolean
  /** Every other option it could reach, best first, and why it was not chosen. */
  readonly alternatives: readonly AlternativeTrace[]
  /** Options it proposed but has no route to on its own map. */
  readonly unreachable: readonly string[]
  /** Is the choice resting on something it does not know yet, or saw before something changed? */
  readonly information: {
    readonly uncertain: boolean
    readonly stale: boolean
    readonly notes: readonly string[]
  }
}

const BLOCKED_WORDS: Readonly<Record<Blocked, string>> = {
  notInLegalList: 'the step it needs is not in the legal-action list this turn',
  refusedRecently: 'the engine refused that same action here recently',
  noStepAlongRoute: 'there is no step to take along its route this turn',
}

/** The factor that did most to put the choice ahead of an alternative, in words. */
function mainReason(chosen: ScoredIntent, other: ScoredIntent, personality: string): string {
  const gaps: { key: keyof ScoreParts; gap: number }[] = (['intentValue', 'walking', 'staleRoute', 'hint', 'commitment', 'informationFirst'] as const).map((key) => ({
    key,
    gap: chosen.parts[key] - other.parts[key],
  }))
  gaps.sort((a, b) => b.gap - a.gap || (a.key < b.key ? -1 : 1))
  const top = gaps[0]!
  switch (top.key) {
    case 'intentValue':
      return `a ${other.intent.cls} intent is worth less to a ${personality} agent than a ${chosen.intent.cls} one (${other.parts.intentValue} against ${chosen.parts.intentValue})`
    case 'walking':
      return `it is further away (${other.distance} steps against ${chosen.distance})`
    case 'staleRoute':
      return `its route crosses more ground not seen since the latest surprise (${other.parts.staleSteps} steps against ${chosen.parts.staleSteps})`
    case 'hint':
      return 'a source pointed at the chosen target'
    case 'commitment':
      return 'the choice is the plan it was already carrying out'
    case 'informationFirst':
      return 'the choice gathers information the goal still lacks'
  }
  return 'it scored lower'
}

function whereTo(scored: ScoredIntent): Position | undefined {
  const { approach } = scored.intent
  return approach.kind === 'here' ? undefined : approach.target
}

function informationNotes(b: Beliefs, chosen: ScoredIntent | undefined): DecisionTrace['information'] {
  const notes: string[] = []
  let uncertain = false
  let stale = false
  if (!chosen) return { uncertain: false, stale: false, notes: ['nothing to act on'] }
  const { intent } = chosen
  const act = intent.act
  switch (intent.cls) {
    case 'verify':
    case 'verifyFallback':
      uncertain = true
      if (act?.kind === 'inspect' && headerOf(b, act.recordId) === undefined) notes.push(`it has not read the header of ${act.recordId} yet`)
      break
    case 'explore':
      uncertain = true
      notes.push('it is heading into space it has not seen')
      break
    case 'search':
      uncertain = true
      notes.push(`it is checking places it saw before the change it noticed on turn ${b.surpriseTurn}`)
      break
    case 'recover':
      uncertain = true
      notes.push('something it relied on is missing, and it does not know where it went')
      break
    case 'unlock':
      if (act?.kind === 'enterCode' && b.door && b.memory.doorRequirements[b.door.id] === undefined) {
        uncertain = true
        notes.push('it has not asked the reader what it needs; it goes by the briefing')
      }
      break
    default:
      break
  }
  if (b.surpriseTurn !== undefined) {
    const target = whereTo(chosen)
    if (target) {
      const there = Object.values(b.memory.entities).find((entity) => positionKey(entity.position) === positionKey(target) && entity.status !== 'held')
      if (there && there.lastSeenTurn < b.surpriseTurn) {
        stale = true
        notes.push(`${there.id} was last seen on turn ${there.lastSeenTurn}, before the change it noticed on turn ${b.surpriseTurn}`)
      }
    }
    const stepsOld = target && chosen.distance > 0 ? staleRouteSteps(b, chosen) : 0
    if (stepsOld > 0) {
      stale = true
      notes.push(`${stepsOld} steps of its route are over ground not seen since turn ${b.surpriseTurn}`)
    }
    if (intent.cls === 'unlock') {
      const turns = Object.values(b.memory.claims)
        .filter((claim) => claim.key === CLAIM.codePart1 || claim.key === CLAIM.codePart2)
        .map((claim) => claim.turn)
      if (turns.some((turn) => turn < (b.surpriseTurn as number))) {
        stale = true
        notes.push(`the code comes from sources read on turns ${[...new Set(turns)].sort((x, y) => x - y).join(' and ')}, before the change it noticed on turn ${b.surpriseTurn}`)
      }
    }
  }
  return { uncertain, stale, notes }
}

/** The stale steps of the route the chosen intent will actually walk (the policy walks to the nearest tile beside a target). */
function staleRouteSteps(b: Beliefs, chosen: ScoredIntent): number {
  if (chosen.parts.staleSteps > 0) return chosen.parts.staleSteps
  const { approach } = chosen.intent
  if (approach.kind === 'here') return 0
  const tile = approach.kind === 'on' ? approach.target : nearestBeside(b.nav, approach.target)?.tile
  return tile ? staleStepsTo(b, tile) : 0
}

export function explainDecision(b: Beliefs, decision: Decision, weights: PolicyWeights, personality: PersonalityId | 'custom'): DecisionTrace {
  const chosen = decision.intent ? decision.considered.find((scored) => scored.intent.id === decision.intent?.id) : undefined
  const blocked = new Map(decision.blocked.map((entry) => [entry.intentId, entry.why]))
  const alternatives: AlternativeTrace[] = []
  for (const scored of decision.considered) {
    if (chosen && scored.intent.id === chosen.intent.id) continue
    let whyNot: string
    const why = blocked.get(scored.intent.id)
    if (why) whyNot = `ranked above the choice (${scored.score} against ${chosen?.score ?? '-'}) but could not be carried out: ${BLOCKED_WORDS[why]}`
    else if (!chosen) whyNot = 'not reached: nothing was chosen'
    else if (scored.score === chosen.score) whyNot = `the same score (${scored.score}); ties go by kind of intent, then by name`
    else whyNot = `scored ${scored.score} against ${chosen.score}: ${mainReason(chosen, scored, personality)}`
    alternatives.push({ intentId: scored.intent.id, cls: scored.intent.cls, score: scored.score, distance: scored.distance, whyNot })
  }
  const ahead = decision.blocked.length
  const why = chosen
    ? `${chosen.intent.reason}. ${ahead === 0 ? `It is the best of the ${decision.considered.length} options it could reach.` : `The ${ahead} option${ahead === 1 ? '' : 's'} ranked above it could not be carried out this turn.`}`
    : decision.reason
  return {
    turn: b.turn,
    personality,
    goal: decision.goal,
    missing: [...(activeGoal(b)?.missingInformation?.(b) ?? [])].map(String),
    intent: decision.intent
      ? {
          id: decision.intent.id,
          cls: decision.intent.cls,
          reason: decision.intent.reason,
          target: decision.intent.approach.kind === 'here' ? null : { ...decision.intent.approach.target },
          hinted: decision.intent.hinted === true,
        }
      : null,
    action: decision.action,
    why,
    score: chosen ? { ...chosen.parts, total: chosen.score, distance: chosen.distance } : null,
    weights: {
      distanceCost: weights.distanceCost,
      staleRouteCost: weights.staleRouteCost,
      hintBonus: weights.hintBonus,
      commitmentBonus: weights.commitmentBonus,
      informationFirstBonus: weights.informationFirstBonus,
      probeReaderFirst: weights.probeReaderFirst,
    },
    goalLacksInformation: decision.goalLacksInformation,
    alternatives,
    unreachable: [...decision.unreachable],
    information: informationNotes(b, chosen),
  }
}
