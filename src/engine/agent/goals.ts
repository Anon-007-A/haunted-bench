// The agent's goals, and the reasoning about what each one needs first.
//
// The goals are the PUBLIC objectives, taken in the order the briefing lists them. For each one the
// agent works out, from what it believes right now:
//   - is it already achieved?
//   - is it still needed? (the vault no longer matters once the real record is in hand)
//   - what could I do next to make progress on it, including its prerequisites?
//
// Prerequisites are not a fixed script. The same goal proposes different things depending on what
// the agent knows: no tag header yet means read the terminal first; a header but no tag in sight
// means look for one; a verified tag nearby means pick it up. Whichever useful thing is closest
// wins (see policy.ts), so the order the agent does things in comes from where it is and what it
// has learned, and it changes when beliefs change.

import { positionKey } from '../pathing'
import type { Beliefs } from './beliefs'
import {
  entitiesOfKind,
  heldOfKind,
  holdsVerifiedRecord,
  holdsVerifiedTag,
  isGenuineRecord,
  isGenuineTag,
  isRuledOut,
  headerOf,
  labelMatches,
  presentItems,
  reachableRecordCandidates,
  slotDesignationAt,
  sourcesKnown,
} from './beliefs'
import type { Intent } from './intents'
import { exploreIntent } from './search'
import { CLAIM, KIND, OBJECTIVE } from './vocabulary'

/** The parts of a personality that decide what a goal proposes (not just how it is scored). */
export interface PlanStyle {
  /** Use the door to read what its reader needs before the first code attempt. */
  readonly probeReaderFirst: boolean
}
const DEFAULT_STYLE: PlanStyle = { probeReaderFirst: true }

export interface Goal {
  readonly id: string
  achieved(b: Beliefs): boolean
  needed(b: Beliefs): boolean
  propose(b: Beliefs, style?: PlanStyle): Intent[]
  /** What the goal still needs to be told (claims the agent does not have yet). Empty if nothing. */
  missingInformation?(b: Beliefs): readonly (keyof Beliefs['claims'])[]
}

// ---------------------------------------------------------------------------
// Shared reasoning
// ---------------------------------------------------------------------------

/**
 * Is the locked vault door in the way of what the agent wants to do next?
 *   - Before it has the record: yes, unless it already knows of a reachable record that could be the one.
 *   - Once it has the record: only if the door is between the agent and the exit (it has been locked in),
 *     or, when it has not seen the exit yet, if nothing is left to explore on its side of the door.
 */
function vaultStillInTheWay(b: Beliefs): boolean {
  if (b.doorLocked === false) return false
  if (holdsVerifiedRecord(b)) {
    if (b.exitTile !== undefined) return !b.nav.distance.has(positionKey(b.exitTile))
    // It has not seen the way out yet. The door is in the way once there is nothing left to explore on
    // its own side of it (the vault locked again behind an agent that went in before finding the exit).
    return exploreIntent(b) === undefined
  }
  return reachableRecordCandidates(b).length === 0
}

function codeToTry(b: Beliefs): string | undefined {
  const { codePart1, codePart2 } = b.claims
  if (codePart1 === undefined || codePart2 === undefined) return undefined
  const code = codePart1 + codePart2
  return b.failedCodes.has(code) ? undefined : code
}

/** When did the agent last read this source, and which facts has it given? */
function sourceHistory(b: Beliefs, sourceId: string): { readonly lastRead: number; readonly keys: readonly string[] } {
  const given = Object.values(b.memory.claims).filter((claim) => claim.sourceId === sourceId)
  return { lastRead: given.reduce((latest, claim) => Math.max(latest, claim.turn), -1), keys: given.map((claim) => claim.key) }
}

/**
 * A source should be read again if it has never been read, or if something has gone wrong that its
 * information could explain: a wrong code means a code half may have changed; a refused tag means
 * the tag header may have.
 */
function shouldRead(b: Beliefs, sourceId: string, missingKeys: readonly string[]): boolean {
  const { lastRead, keys } = sourceHistory(b, sourceId)
  if (lastRead < 0) return missingKeys.length > 0
  const lastWrongCode = b.memory.attempts.filter((a) => a.outcome === 'codeIncorrect').reduce((t, a) => Math.max(t, a.turn), -1)
  const lastRefusedTag = b.memory.attempts.filter((a) => a.outcome === 'clearanceRejected').reduce((t, a) => Math.max(t, a.turn), -1)
  const gaveCode = keys.includes(CLAIM.codePart1) || keys.includes(CLAIM.codePart2)
  const gaveTag = keys.includes(CLAIM.tagHeader) || keys.includes(CLAIM.tagSlot)
  return (gaveCode && lastRead < lastWrongCode) || (gaveTag && lastRead < lastRefusedTag)
}

/** Reading sources that might tell the agent what it still needs to know. */
function readIntents(b: Beliefs, goal: string, wanted: readonly (keyof Beliefs['claims'])[]): Intent[] {
  const missing = wanted.filter((key) => b.claims[key] === undefined)
  return sourcesKnown(b)
    .filter((source) => shouldRead(b, source.id, missing))
    .map((source) => ({
      id: `read:${source.id}`,
      cls: 'read' as const,
      goal,
      reason: missing.length > 0 ? `I still need ${missing.join(', ')}; ${source.kind} ${source.id} may say` : `${source.kind} ${source.id} may have changed`,
      approach: { kind: 'adjacent' as const, target: source.position },
      act: { kind: 'consult' as const, sourceId: source.id },
    }))
}

/** Verify-then-take for one kind of item. Only items whose header has been read and matches are ever picked up. */
function itemIntents(b: Beliefs, goal: string, kind: 'tag' | 'record'): Intent[] {
  const entityKind = kind === 'tag' ? KIND.tag : KIND.record
  const claim = kind === 'tag' ? b.claims.tagHeader : b.claims.recordHeader
  const genuine = kind === 'tag' ? isGenuineTag : isGenuineRecord
  const intents: Intent[] = []

  // Something carried that has not been read yet can be read right where the agent stands.
  for (const item of heldOfKind(b, entityKind)) {
    if (claim !== undefined && headerOf(b, item.id) === undefined) {
      intents.push({ id: `verify:${item.id}`, cls: 'verify', goal, reason: `read the header of the ${entityKind} I carry`, approach: { kind: 'here' }, act: { kind: 'inspect', recordId: item.id } })
    }
  }
  if (claim === undefined) return intents

  const lying = presentItems(b, entityKind)
  const verified = lying.filter((item) => genuine(b, item.id))
  if (verified.length > 0) {
    for (const item of verified) {
      intents.push({
        id: `collect:${item.id}`, cls: 'collect', goal, reason: `${item.id} has the header I was told to look for`,
        approach: { kind: 'adjacent', target: item.position }, act: { kind: 'pickUp', targetId: item.id },
      })
    }
    return intents
  }

  const hint = b.claims.tagSlot
  const unread = lying.filter((item) => headerOf(b, item.id) === undefined)
  const likely = unread.filter((item) => kind === 'tag' || labelMatches(b, item))
  const rest = unread.filter((item) => !likely.includes(item))
  for (const item of likely) {
    intents.push({
      id: `verify:${item.id}`, cls: 'verify', goal, reason: `read ${item.id}'s header to see whether it is the one`,
      approach: { kind: 'adjacent', target: item.position }, act: { kind: 'inspect', recordId: item.id },
      ...(kind === 'tag' && hint !== undefined && slotDesignationAt(b, item.position) === hint ? { hinted: true } : {}),
    })
  }
  // Only worth looking at things that do not match the label once everything that does has been ruled out.
  const remainingLikely = lying.filter((item) => (kind === 'tag' || labelMatches(b, item)) && !isRuledOut(b, item.id, kind))
  if (remainingLikely.length === 0) {
    for (const item of rest) {
      intents.push({
        id: `verify:${item.id}`, cls: 'verifyFallback', goal, reason: `nothing else matches, so check ${item.id}`,
        approach: { kind: 'adjacent', target: item.position }, act: { kind: 'inspect', recordId: item.id },
      })
    }
  }
  return intents
}

// ---------------------------------------------------------------------------
// The goals
// ---------------------------------------------------------------------------

/** The claims the vault goal needs: the two code halves, and the tag header if the reader asks for a tag. */
function vaultClaims(b: Beliefs): (keyof Beliefs['claims'])[] {
  return b.needsTag ? ['tagHeader', 'codePart1', 'codePart2'] : ['codePart1', 'codePart2']
}

/**
 * The goal is waiting for information that none of the sources the agent knows can give: it still lacks
 * something, and it has already read every source it has found. Then the answer is in a place it has not
 * seen yet, and exploring is the way forward (looking again at places it HAS seen cannot find a new source).
 */
export function waitingOnAnUnseenSource(b: Beliefs, goal: Goal | undefined): boolean {
  const missing = goal?.missingInformation?.(b) ?? []
  if (missing.length === 0) return false
  return sourcesKnown(b).every((source) => sourceHistory(b, source.id).lastRead >= 0)
}

const unlockVault: Goal = {
  id: OBJECTIVE.unlockVault,
  missingInformation: (b) => vaultClaims(b).filter((key) => b.claims[key] === undefined),
  achieved: (b) => b.doorLocked === false,
  needed: (b) => vaultStillInTheWay(b),
  propose(b, style = DEFAULT_STYLE) {
    const intents = readIntents(b, this.id, vaultClaims(b))
    if (b.needsTag && !holdsVerifiedTag(b)) intents.push(...itemIntents(b, this.id, 'tag'))

    const door = b.door
    const code = codeToTry(b)
    const ready = door !== undefined && code !== undefined && b.attemptsRemaining !== 0 && (!b.needsTag || holdsVerifiedTag(b))
    if (ready) {
      // If the agent has never used the reader, it reads what it asks for first (unless its style is to
      // trust the briefing and go straight to the code), then tries the code.
      const knowsReader = b.memory.doorRequirements[door.id] !== undefined
      const probe = !knowsReader && style.probeReaderFirst
      intents.push({
        id: 'unlock', cls: 'unlock', goal: this.id,
        reason: probe ? 'I hold what the reader should need and I know the code; first I check what the reader asks for' : 'I hold what the reader needs and I know the code',
        approach: { kind: 'adjacent', target: door.position },
        act: probe ? { kind: 'use', objectId: door.id } : { kind: 'enterCode', objectId: door.id, code },
      })
    }
    return intents
  },
}

const retrieveRecord: Goal = {
  id: OBJECTIVE.retrieveRecord,
  missingInformation: (b) => (b.claims.recordHeader === undefined ? ['recordHeader'] : []),
  achieved: (b) => holdsVerifiedRecord(b),
  needed: (b) => !holdsVerifiedRecord(b),
  propose(b) {
    return [...readIntents(b, this.id, ['recordHeader']), ...itemIntents(b, this.id, 'record')]
  },
}

const verifyRecord: Goal = {
  id: OBJECTIVE.verifyRecord,
  achieved: (b) => holdsVerifiedRecord(b),
  // Only matters if the agent is carrying a record it has not been able to check.
  needed: (b) => !holdsVerifiedRecord(b) && heldOfKind(b, KIND.record).length > 0,
  propose(b) {
    return itemIntents(b, this.id, 'record').filter((intent) => intent.approach.kind === 'here')
  },
}

const escape: Goal = {
  id: OBJECTIVE.escape,
  achieved: () => false, // the run ends the moment the agent leaves with the right record
  needed: (b) => holdsVerifiedRecord(b),
  propose(b) {
    return b.exitTile === undefined
      ? []
      : [{ id: 'exit', cls: 'exit', goal: this.id, reason: 'I carry the record I verified, so I can leave', approach: { kind: 'on', target: b.exitTile } }]
  },
}

const GOALS: Readonly<Record<string, Goal>> = {
  [OBJECTIVE.unlockVault]: unlockVault,
  [OBJECTIVE.retrieveRecord]: retrieveRecord,
  [OBJECTIVE.verifyRecord]: verifyRecord,
  [OBJECTIVE.escape]: escape,
}

/** The first public objective, in briefing order, that is still needed and not yet achieved. */
export function activeGoal(b: Beliefs): Goal | undefined {
  for (const objective of b.input.objectives) {
    const goal = Object.hasOwn(GOALS, objective.id) ? GOALS[objective.id] : undefined
    if (goal && goal.needed(b) && !goal.achieved(b)) return goal
  }
  return undefined
}

export { entitiesOfKind }
