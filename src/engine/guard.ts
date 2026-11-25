// The safety guard: it stops runs that are going nowhere, without stopping runs that are
// merely exploring.
//
// Two things are watched (the turn limit is handled by the run controller itself):
//
//   LOOPS    The agent is in the same situation and chooses the same action again and again.
//            "Situation" means the real world AND what the agent has learned so far. So walking
//            to a new place, picking something up, reading a note it has not read before, or
//            seeing tiles it has never seen all count as progress and reset the picture. Only
//            doing the very same thing in the very same circumstances, over and over, is a loop.
//            The digits of a keypad code are left out of the action. Otherwise an agent could
//            dodge the guard just by typing a different wrong number each time.
//
//   STALLS   The agent keeps asking for things that are refused, several times in a row.
//
// Everything here is plain counting. There is no randomness and no clock: the same run always
// gives the same verdict. The guard never sees the agent's thoughts, only its choices.

import { hashJson } from './hash'
import { positionKey } from './pathing'
import type { Action, ActionFeedback, EngineConfig, Observation } from './types'

/**
 * The part of an action that matters for spotting repetition. Keypad digits are removed:
 * trying 1111, then 2222, then 3333 on a door that refuses the tag is the same stuck behaviour.
 */
export function actionShape(action: Action): unknown {
  if (action.kind === 'enterCode') return { kind: action.kind, objectId: action.objectId }
  return action
}

// ---------------------------------------------------------------------------
// What the agent has learned (as far as the guard can tell from outside)
// ---------------------------------------------------------------------------

/**
 * Counts new things the agent has seen or been told. It only ever grows, so it changes exactly
 * when the agent gains something. The guard uses it to tell exploring from going in circles.
 * It is private to the run controller and is never shown to the agent.
 */
export interface KnowledgeTracker {
  noteObservation(observation: Observation): void
  noteFeedback(feedback: ActionFeedback): void
  /** A short string that changes whenever the agent has learned something new. */
  fingerprint(): string
}

export function createKnowledgeTracker(): KnowledgeTracker {
  const tilesSeen = new Set<string>()
  const entitiesSeen = new Set<string>()
  const told = new Set<string>()

  return {
    noteObservation(observation) {
      for (const tile of observation.visibleTiles) tilesSeen.add(positionKey(tile.position))
      for (const entity of observation.visibleEntities) entitiesSeen.add(entity.id)
      for (const item of observation.inventory) entitiesSeen.add(item.id)
    },
    noteFeedback(feedback) {
      switch (feedback.kind) {
        case 'consulted':
          // A source that now says something different is new information.
          told.add(`consulted:${feedback.sourceId}:${hashJson(feedback.facts)}`)
          break
        case 'inspected':
          told.add(`inspected:${feedback.itemId}`)
          break
        case 'doorStatus':
          told.add(`doorStatus:${feedback.doorId}:${String(feedback.locked)}:${feedback.attemptsRemaining}`)
          break
        default:
          // The outcome of a code attempt is not new knowledge about the world; a counted
          // wrong code changes the world itself, which the loop check already sees.
          break
      }
    },
    fingerprint() {
      return `${tilesSeen.size}.${entitiesSeen.size}.${told.size}`
    },
  }
}

// ---------------------------------------------------------------------------
// The guard
// ---------------------------------------------------------------------------

export interface ChoiceRecord {
  /** A fingerprint of (the world, what the agent has learned, the chosen action). */
  readonly stateHash: string
  /** How many times this exact situation and action have now been seen, this one included. */
  readonly occurrences: number
}

export interface RunGuard {
  /** Call once per turn, after the agent has chosen and before the action is carried out. */
  noteChoice(worldFingerprint: string, knowledgeFingerprint: string, action: Action): ChoiceRecord
  /** Call once per turn with whether the action was accepted. */
  noteResult(accepted: boolean): void
  /** True once the latest choice has been seen MORE than `loopRepeatLimit` times. */
  loopDetected(): boolean
  /** True once `maxConsecutiveRejections` actions in a row have been refused. */
  stalled(): boolean
  readonly lastChoice: ChoiceRecord
  readonly consecutiveRejections: number
}

export function createGuard(config: Pick<EngineConfig, 'loopRepeatLimit' | 'maxConsecutiveRejections'>): RunGuard {
  const seen = new Map<string, number>()
  let rejectionsInARow = 0
  let last: ChoiceRecord = { stateHash: '', occurrences: 0 }

  return {
    noteChoice(worldFingerprint, knowledgeFingerprint, action) {
      const stateHash = hashJson({ world: worldFingerprint, knowledge: knowledgeFingerprint, action: actionShape(action) })
      const occurrences = (seen.get(stateHash) ?? 0) + 1
      seen.set(stateHash, occurrences)
      last = { stateHash, occurrences }
      return last
    },
    noteResult(accepted) {
      rejectionsInARow = accepted ? 0 : rejectionsInARow + 1
    },
    loopDetected: () => last.occurrences > config.loopRepeatLimit,
    stalled: () => rejectionsInARow >= config.maxConsecutiveRejections,
    get lastChoice() {
      return last
    },
    get consecutiveRejections() {
      return rejectionsInARow
    },
  }
}
