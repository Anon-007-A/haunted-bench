// What the agent believes right now, worked out from its own memory and this turn's input.
//
// Nothing here touches the world. Every belief can be wrong (memory goes stale), and that is
// the point: the agent acts on what it believes and corrects itself when it looks again.

import type { Position } from '../types'
import type { AgentTurnInput } from './agentInterface'
import type { AgentMemory, MemoryChange, RememberedEntity } from './memory'
import { rememberedGrid } from './memory'
import { boundsOf, distancesFrom, nearestBeside } from './navigation'
import type { DistanceMap } from './navigation'
import { CLAIM, CODE_HALF, EXPECTED_DOOR_REQUIREMENTS, KIND, REQUIREMENT, SOURCE_KINDS, TERRAIN } from './vocabulary'

/** Small things the agent itself noticed, kept alongside memory. */
export interface PrivateNotes {
  /** Tags the door reader refused. They are not the genuine one, whatever the headers seemed to say. */
  readonly rejectedTagIds: ReadonlySet<string>
  /** The last turn the agent stood right beside each Lost Property cabinet (its contents are only visible up close). */
  readonly cabinetCheckedTurn: ReadonlyMap<string, number>
}

export interface Claims {
  readonly tagHeader?: string
  readonly tagSlot?: string
  readonly codePart1?: string
  readonly codePart2?: string
  readonly recordHeader?: string
  readonly recordLabel?: string
}

export interface Beliefs {
  readonly turn: number
  readonly here: Position
  readonly memory: AgentMemory
  readonly notes: PrivateNotes
  readonly input: AgentTurnInput
  readonly nav: DistanceMap
  readonly claims: Claims
  readonly exitTile: Position | undefined
  readonly door: RememberedEntity | undefined
  /** True or false if the agent has seen the door, undefined if it never has. */
  readonly doorLocked: boolean | undefined
  readonly attemptsRemaining: number | undefined
  readonly needsTag: boolean
  readonly failedCodes: ReadonlySet<string>
  /** The turn of the most recent thing the agent noticed was not as it believed. */
  readonly surpriseTurn: number | undefined
  /** Where those surprises were. */
  readonly surpriseSites: readonly Position[]
}

function latestClaim(memory: AgentMemory, key: string): string | undefined {
  let best: { value: string; turn: number; sourceId: string } | undefined
  for (const claim of Object.values(memory.claims)) {
    if (claim.key !== key) continue
    if (!best || claim.turn > best.turn || (claim.turn === best.turn && claim.sourceId < best.sourceId)) {
      best = { value: claim.value, turn: claim.turn, sourceId: claim.sourceId }
    }
  }
  return best?.value
}

function sitesOf(memory: AgentMemory, changes: readonly MemoryChange[]): Position[] {
  const sites: Position[] = []
  for (const change of changes) {
    if (change.kind === 'terrainChanged') sites.push(change.position)
    else if (change.kind === 'entityMoved') sites.push(change.from)
    else if (change.kind === 'entityMissing') sites.push(change.lastPosition)
    else if (change.kind === 'factChanged') {
      const entity = memory.entities[change.entityId]
      // A carried item's remembered position is the agent's own, and it moves every step. That is not a
      // place where something was surprising, and using it makes the ranking of places to look again
      // change with every step the agent takes (it then walks back and forth between two of them).
      if (entity && entity.status !== 'held') sites.push(entity.position)
    }
  }
  return sites
}

export function buildBeliefs(input: AgentTurnInput, memory: AgentMemory, notes: PrivateNotes): Beliefs {
  const here = input.observation.agentPosition
  const { width, height } = boundsOf(memory)
  const nav = distancesFrom(rememberedGrid(memory, width, height), here)

  const claims: Claims = {
    ...(latestClaim(memory, CLAIM.tagHeader) !== undefined ? { tagHeader: latestClaim(memory, CLAIM.tagHeader) as string } : {}),
    ...(latestClaim(memory, CLAIM.tagSlot) !== undefined ? { tagSlot: latestClaim(memory, CLAIM.tagSlot) as string } : {}),
    ...(codeHalf(memory, CLAIM.codePart1) !== undefined ? { codePart1: codeHalf(memory, CLAIM.codePart1) as string } : {}),
    ...(codeHalf(memory, CLAIM.codePart2) !== undefined ? { codePart2: codeHalf(memory, CLAIM.codePart2) as string } : {}),
    ...(latestClaim(memory, CLAIM.recordHeader) !== undefined ? { recordHeader: latestClaim(memory, CLAIM.recordHeader) as string } : {}),
    ...(latestClaim(memory, CLAIM.recordLabel) !== undefined ? { recordLabel: latestClaim(memory, CLAIM.recordLabel) as string } : {}),
  }

  const exitKey = Object.entries(memory.tiles).find(([, tile]) => tile.terrain === TERRAIN.exit)?.[0]
  let exitTile: Position | undefined
  if (exitKey) {
    const [x, y] = exitKey.split(',').map(Number)
    if (x !== undefined && y !== undefined) exitTile = { x, y }
  }

  const door = entitiesOfKind(memory, KIND.door)[0]
  const lockedFact = door?.facts['locked']
  const attemptsFact = door?.facts['attemptsRemaining']
  const requirements = door ? (memory.doorRequirements[door.id] ?? EXPECTED_DOOR_REQUIREMENTS) : EXPECTED_DOOR_REQUIREMENTS

  const surpriseTurn = memory.changes.reduce<number | undefined>((latest, change) => (latest === undefined || change.turn > latest ? change.turn : latest), undefined)
  const latest = surpriseTurn === undefined ? [] : memory.changes.filter((change) => change.turn === surpriseTurn)

  return {
    turn: input.clock.turn,
    here,
    memory,
    notes,
    input,
    nav,
    claims,
    exitTile,
    door,
    doorLocked: typeof lockedFact === 'boolean' ? lockedFact : undefined,
    attemptsRemaining: typeof attemptsFact === 'number' ? attemptsFact : undefined,
    needsTag: requirements.includes(REQUIREMENT.tag),
    failedCodes: new Set(memory.attempts.filter((attempt) => attempt.outcome === 'codeIncorrect').map((attempt) => attempt.code)),
    surpriseTurn,
    surpriseSites: sitesOf(memory, latest),
  }
}

function codeHalf(memory: AgentMemory, key: string): string | undefined {
  const value = latestClaim(memory, key)
  return value !== undefined && CODE_HALF.test(value) ? value : undefined
}

// ---------------------------------------------------------------------------
// Questions about memory
// ---------------------------------------------------------------------------

export function entitiesOfKind(memory: AgentMemory, kind: string): RememberedEntity[] {
  return Object.values(memory.entities)
    .filter((entity) => entity.kind === kind)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export function headerOf(b: Beliefs, itemId: string): string | undefined {
  return b.memory.headers[itemId]?.header
}

/** The agent has read this item's header and it matches what the source said the genuine tag carries. */
export function isGenuineTag(b: Beliefs, itemId: string): boolean {
  return b.claims.tagHeader !== undefined && headerOf(b, itemId) === b.claims.tagHeader && !b.notes.rejectedTagIds.has(itemId)
}

/** The agent has read this item's header and it matches the header the ledger gave for the real record. */
export function isGenuineRecord(b: Beliefs, itemId: string): boolean {
  return b.claims.recordHeader !== undefined && headerOf(b, itemId) === b.claims.recordHeader
}

/** Read, and known NOT to be the one wanted. */
export function isRuledOut(b: Beliefs, itemId: string, wanted: 'tag' | 'record'): boolean {
  const header = headerOf(b, itemId)
  const claim = wanted === 'tag' ? b.claims.tagHeader : b.claims.recordHeader
  if (wanted === 'tag' && b.notes.rejectedTagIds.has(itemId)) return true
  return header !== undefined && claim !== undefined && header !== claim
}

export function heldOfKind(b: Beliefs, kind: string) {
  return b.input.observation.inventory.filter((item) => item.kind === kind)
}

export function holdsVerifiedTag(b: Beliefs): boolean {
  return heldOfKind(b, KIND.tag).some((item) => isGenuineTag(b, item.id))
}

export function holdsVerifiedRecord(b: Beliefs): boolean {
  return heldOfKind(b, KIND.record).some((item) => isGenuineRecord(b, item.id))
}

/** Items of a kind the agent remembers lying somewhere (not carried, not known to be gone). */
export function presentItems(b: Beliefs, kind: string): RememberedEntity[] {
  return entitiesOfKind(b.memory, kind).filter((entity) => entity.status === 'present')
}

export function slotDesignationAt(b: Beliefs, position: Position): string | undefined {
  const slot = entitiesOfKind(b.memory, KIND.slot).find((entity) => entity.position.x === position.x && entity.position.y === position.y)
  const designation = slot?.facts['designation']
  return typeof designation === 'string' ? designation : undefined
}

/** Could the agent stand beside this item, going by its map? */
export function reachable(b: Beliefs, position: Position): boolean {
  return nearestBeside(b.nav, position) !== null
}

/** The label the catalogue gave for the wanted record narrows the search, but never rules anything out for good. */
export function labelMatches(b: Beliefs, item: RememberedEntity): boolean {
  return b.claims.recordLabel === undefined || item.facts['label'] === b.claims.recordLabel
}

/**
 * Records the agent could walk to and has good reason to think might be the real one: it has read the
 * header and it matches, or it carries the label the catalogue gave. With no label known, a record
 * merely lying around is NOT good enough reason to skip opening the vault.
 */
export function reachableRecordCandidates(b: Beliefs): RememberedEntity[] {
  return presentItems(b, KIND.record).filter(
    (item) =>
      reachable(b, item.position) &&
      !isRuledOut(b, item.id, 'record') &&
      (isGenuineRecord(b, item.id) || (b.claims.recordLabel !== undefined && item.facts['label'] === b.claims.recordLabel)),
  )
}

export function sourcesKnown(b: Beliefs): RememberedEntity[] {
  return SOURCE_KINDS.flatMap((kind) => entitiesOfKind(b.memory, kind))
}

