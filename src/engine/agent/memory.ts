// What the agent remembers.
//
// Memory is plain data, built ONLY from two things the agent legitimately receives:
//   1. observations (what it could see on a turn), and
//   2. feedback (what an action told it, such as the contents of a note).
// It never reads the real world, so it cannot contain hidden truth. If the agent has
// never inspected an item, memory has no header for it. If it has never consulted the
// ledger, memory has no record header from it.
//
// Memory can be WRONG, on purpose. It keeps what was last seen, even after the world
// changes behind the agent's back. The agent only finds out when it LOOKS AGAIN:
//   - a remembered tile now looks different          -> 'terrainChanged'
//   - an item is now somewhere else                  -> 'entityMoved'
//   - its remembered spot is in view and it is gone  -> 'entityMissing'
//   - a label or other visible detail changed        -> 'factChanged'
//   - a source now says something different          -> 'claimChanged'
// Until then the old belief just sits there, which is exactly what makes the Redactor's
// interventions (Tasks 10 to 12) fair: the agent can discover them, but is not told.
//
// Every update returns a NEW memory. The old one is never modified.

import { canonicalStringify } from '../hash'
import { isAdjacent, positionKey } from '../pathing'
import type { GridView } from '../pathing'
import type { ActionFeedback, EntityId, JsonValue, Observation, Position } from '../types'

export type EntityStatus =
  | 'present' // last seen where it is remembered
  | 'held' //    carried by the agent
  | 'missing' // its remembered place was seen again and it was not there (or a carried item vanished)

export interface RememberedTile {
  readonly terrain: string
  readonly seenTurn: number
}

export interface RememberedEntity {
  readonly id: EntityId
  readonly kind: string
  /** Where it was last seen. May be out of date. */
  readonly position: Position
  readonly facts: { readonly [key: string]: JsonValue }
  readonly firstSeenTurn: number
  readonly lastSeenTurn: number
  readonly status: EntityStatus
}

/** Something a source told the agent, such as "terminal says tagSlot = A1". */
export interface RememberedClaim {
  readonly sourceId: EntityId
  readonly key: string
  readonly value: string
  readonly turn: number
}

/** A header the agent read with `inspect`. Headers never change, so this stays valid. */
export interface RememberedHeader {
  readonly itemId: EntityId
  readonly label: string
  readonly header: string
  readonly turn: number
}

export interface RememberedAttempt {
  readonly doorId: EntityId
  readonly code: string
  readonly outcome: 'unlocked' | 'clearanceRejected' | 'codeIncorrect'
  readonly turn: number
}

/** A moment when the agent noticed that something it believed was no longer true. */
export type MemoryChange =
  | { readonly turn: number; readonly kind: 'terrainChanged'; readonly position: Position; readonly from: string; readonly to: string }
  | { readonly turn: number; readonly kind: 'entityMoved'; readonly entityId: EntityId; readonly from: Position; readonly to: Position }
  | { readonly turn: number; readonly kind: 'entityMissing'; readonly entityId: EntityId; readonly lastPosition: Position }
  | { readonly turn: number; readonly kind: 'factChanged'; readonly entityId: EntityId; readonly key: string; readonly from: JsonValue; readonly to: JsonValue }
  | { readonly turn: number; readonly kind: 'claimChanged'; readonly sourceId: EntityId; readonly key: string; readonly from: string; readonly to: string }

export interface AgentMemory {
  /** Remembered terrain by "x,y". Tiles never seen are simply absent. */
  readonly tiles: { readonly [position: string]: RememberedTile }
  readonly entities: { readonly [id: string]: RememberedEntity }
  /** Claims by "sourceId/key". Only the latest value is kept; earlier ones show up in `changes`. */
  readonly claims: { readonly [claimKey: string]: RememberedClaim }
  readonly headers: { readonly [itemId: string]: RememberedHeader }
  /** What a door's reader said it needs, by door ID. */
  readonly doorRequirements: { readonly [doorId: string]: readonly string[] }
  readonly attempts: readonly RememberedAttempt[]
  /** Everything the agent has noticed going out of date, in the order it noticed. */
  readonly changes: readonly MemoryChange[]
}

export function createMemory(): AgentMemory {
  return { tiles: {}, entities: {}, claims: {}, headers: {}, doorRequirements: {}, attempts: [], changes: [] }
}

const same = (a: JsonValue, b: JsonValue) => canonicalStringify(a) === canonicalStringify(b)
const claimKey = (sourceId: EntityId, key: string) => `${sourceId}/${key}`

// ---------------------------------------------------------------------------
// Learning from an observation
// ---------------------------------------------------------------------------

export function rememberObservation(memory: AgentMemory, observation: Observation, turn: number): AgentMemory {
  const changes: MemoryChange[] = []
  const tiles: { [position: string]: RememberedTile } = { ...memory.tiles }
  const entities: { [id: string]: RememberedEntity } = { ...memory.entities }

  // 1. Terrain.
  const visibleKeys = new Set<string>()
  for (const tile of observation.visibleTiles) {
    const key = positionKey(tile.position)
    visibleKeys.add(key)
    const before = tiles[key]
    if (before && before.terrain !== tile.terrain) {
      changes.push({ turn, kind: 'terrainChanged', position: tile.position, from: before.terrain, to: tile.terrain })
    }
    tiles[key] = { terrain: tile.terrain, seenTurn: turn }
  }

  // 2. Things in view.
  const seenIds = new Set<string>()
  for (const seen of observation.visibleEntities) {
    seenIds.add(seen.id)
    const before = entities[seen.id]
    // If the agent was carrying it, any change of place is the agent's own doing, not a surprise.
    if (before && before.status !== 'held') {
      if (before.position.x !== seen.position.x || before.position.y !== seen.position.y) {
        changes.push({ turn, kind: 'entityMoved', entityId: seen.id, from: before.position, to: seen.position })
      }
      for (const key of new Set([...Object.keys(before.facts), ...Object.keys(seen.facts)])) {
        const from = before.facts[key] ?? null
        const to = seen.facts[key] ?? null
        if (!same(from, to)) changes.push({ turn, kind: 'factChanged', entityId: seen.id, key, from, to })
      }
    }
    entities[seen.id] = {
      id: seen.id,
      kind: seen.kind,
      position: seen.position,
      facts: seen.facts,
      firstSeenTurn: before?.firstSeenTurn ?? turn,
      lastSeenTurn: turn,
      status: 'present',
    }
  }

  // 3. Things being carried.
  const carriedIds = new Set<string>()
  for (const item of observation.inventory) {
    carriedIds.add(item.id)
    const before = entities[item.id]
    entities[item.id] = {
      id: item.id,
      kind: item.kind,
      position: observation.agentPosition,
      facts: { label: item.label },
      firstSeenTurn: before?.firstSeenTurn ?? turn,
      lastSeenTurn: turn,
      status: 'held',
    }
  }

  // 4. Things remembered that are NOT in view now. They are only declared missing if the
  //    agent can see the place where it remembers them (so being elsewhere proves nothing).
  for (const before of Object.values(memory.entities)) {
    if (seenIds.has(before.id) || carriedIds.has(before.id) || before.status === 'missing') continue

    let vanished: boolean
    if (before.status === 'held') {
      vanished = true // it was in the agent's hands and now it is not, and it is not on a shelf in view
    } else if (before.facts['place'] === 'lostProperty') {
      // Cabinet contents are only visible from right beside the cabinet.
      vanished = isAdjacent(observation.agentPosition, before.position)
    } else {
      vanished = visibleKeys.has(positionKey(before.position))
    }
    if (vanished) {
      entities[before.id] = { ...before, status: 'missing' }
      changes.push({ turn, kind: 'entityMissing', entityId: before.id, lastPosition: before.position })
    }
  }

  return { ...memory, tiles, entities, changes: changes.length > 0 ? [...memory.changes, ...changes] : memory.changes }
}

// ---------------------------------------------------------------------------
// Learning from what an action told the agent
// ---------------------------------------------------------------------------

export function rememberFeedback(memory: AgentMemory, feedback: ActionFeedback, turn: number): AgentMemory {
  switch (feedback.kind) {
    case 'consulted': {
      const claims = { ...memory.claims }
      const changes: MemoryChange[] = []
      for (const key of Object.keys(feedback.facts).sort()) {
        const value = feedback.facts[key] as string
        const before = claims[claimKey(feedback.sourceId, key)]
        if (before && before.value !== value) {
          changes.push({ turn, kind: 'claimChanged', sourceId: feedback.sourceId, key, from: before.value, to: value })
        }
        claims[claimKey(feedback.sourceId, key)] = { sourceId: feedback.sourceId, key, value, turn }
      }
      return { ...memory, claims, changes: changes.length > 0 ? [...memory.changes, ...changes] : memory.changes }
    }
    case 'inspected':
      return {
        ...memory,
        headers: { ...memory.headers, [feedback.itemId]: { itemId: feedback.itemId, label: feedback.label, header: feedback.header, turn } },
      }
    case 'doorStatus':
      return { ...withDoorFacts(memory, feedback.doorId, { locked: feedback.locked, attemptsRemaining: feedback.attemptsRemaining }), doorRequirements: { ...memory.doorRequirements, [feedback.doorId]: feedback.requires } }
    case 'doorUnlocked':
    case 'clearanceRejected':
    case 'codeIncorrect': {
      const outcome = feedback.kind === 'doorUnlocked' ? 'unlocked' : feedback.kind
      // What the agent just did to the door is known to it, so update the remembered door now.
      // Otherwise its own action would show up as a "surprise" the next time it looks.
      const facts: { [key: string]: JsonValue } =
        feedback.kind === 'doorUnlocked' ? { locked: false } : feedback.kind === 'codeIncorrect' ? { attemptsRemaining: feedback.attemptsRemaining } : {}
      const updated = withDoorFacts(memory, feedback.doorId, facts)
      return { ...updated, attempts: [...memory.attempts, { doorId: feedback.doorId, code: feedback.attemptedCode, outcome, turn }] }
    }
  }
}

/** Updates what is remembered about a door, if the agent has seen that door. */
function withDoorFacts(memory: AgentMemory, doorId: EntityId, facts: { readonly [key: string]: JsonValue }): AgentMemory {
  const door = memory.entities[doorId]
  if (!door || Object.keys(facts).length === 0) return memory
  return { ...memory, entities: { ...memory.entities, [doorId]: { ...door, facts: { ...door.facts, ...facts } } } }
}

// ---------------------------------------------------------------------------
// Questions the agent's policy can ask its memory (Task 7 will use these)
// ---------------------------------------------------------------------------

/** The latest value a source gave for a key, or undefined if the agent never read it. */
export function recalledClaim(memory: AgentMemory, sourceId: EntityId, key: string): string | undefined {
  return memory.claims[claimKey(sourceId, key)]?.value
}

/** Things the agent has noticed are no longer where it believed. */
export function missingEntities(memory: AgentMemory): RememberedEntity[] {
  return Object.values(memory.entities)
    .filter((entity) => entity.status === 'missing')
    .sort((a, b) => (a.id < b.id ? -1 : 1))
}

/** How many turns ago the agent last saw something (undefined if never). */
export function turnsSinceSeen(memory: AgentMemory, entityId: EntityId, turn: number): number | undefined {
  const entity = memory.entities[entityId]
  return entity ? turn - entity.lastSeenTurn : undefined
}

/**
 * The agent's own picture of the map, for path finding. Only tiles it has seen count:
 * unexplored tiles are treated as blocked, and a door only counts as open if the agent
 * last saw it unlocked. If the world has changed since, this picture is wrong, and the
 * agent finds out by trying to walk it (the move is rejected) or by seeing the change.
 */
export function rememberedGrid(memory: AgentMemory, width: number, height: number): GridView {
  return {
    width,
    height,
    isPassable: (position) => {
      const terrain = memory.tiles[positionKey(position)]?.terrain
      if (terrain === 'floor' || terrain === 'exit') return true
      if (terrain !== 'door') return false
      const door = Object.values(memory.entities).find(
        (entity) => entity.kind === 'vaultDoor' && entity.position.x === position.x && entity.position.y === position.y,
      )
      return door?.facts['locked'] === false
    },
  }
}
