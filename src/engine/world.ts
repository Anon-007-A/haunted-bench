// The world model: what a mission's world is made of, and how to ask it questions.
//
// A world has two parts:
//   1. The MAP: a fixed grid of tiles and named zones. It never changes during a run,
//      except that "corridor" tiles are open or closed depending on which corridor
//      layout is currently active.
//   2. The ENTITIES: everything that can change (the agent, records, the vault door,
//      the corridor layout...). Each entity has an ID, a kind and some fields.
//
// Everything is plain data. A change to the world is a StateDelta ("this field of
// this entity went from A to B"), and applyDeltas() returns a NEW world. The old
// one is never modified. That is what lets the event log rebuild any moment of a run.
//
// This file contains no artwork. Kinds like "shelfSlot" are logical names; the UI
// decides what picture represents them.

import { canonicalStringify } from './hash'
import { positionKey, samePosition } from './pathing'
import type { GridView } from './pathing'
import type { EntityId, JsonValue, Position, StateDelta } from './types'

// ---------------------------------------------------------------------------
// The map
// ---------------------------------------------------------------------------

/** What a tile is made of. */
export type TerrainKind =
  | 'wall' //      blocks movement
  | 'floor' //     walkable
  | 'shelf' //     blocks movement; hosts one shelf slot, used from a neighbouring tile
  | 'furniture' // blocks movement; hosts a desk, terminal, cabinet...; used from a neighbouring tile
  | 'exit' //      walkable; reaching it with a verified record ends the run
  | 'door' //      walkable only while the door entity on it is unlocked

/** A tile as written in the map data. A "corridor" tile is a wall or floor depending on the layout. */
export type BaseTile = TerrainKind | 'corridor'

export type ZoneId =
  | 'intakeHall'
  | 'indexHall'
  | 'stacks'
  | 'shiftingCorridor'
  | 'registryOffice'
  | 'recordsHall'
  | 'restrictedVault'
  | 'lostPropertyRoom'
  | 'serviceExit'

/** The shifting corridor has exactly these two layouts. */
export type CorridorLayoutId = 'A' | 'B'

export interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface ZoneDefinition {
  readonly id: ZoneId
  /** A display name for people. Not used by the simulation logic. */
  readonly name: string
  readonly rects: readonly Rect[]
}

export interface MapDefinition {
  readonly width: number
  readonly height: number
  /** tiles[y][x] */
  readonly tiles: readonly (readonly BaseTile[])[]
  readonly zones: readonly ZoneDefinition[]
  /** Which corridor tiles are open (floor) under each layout. All other corridor tiles are walls. */
  readonly corridorLayouts: Readonly<Record<CorridorLayoutId, readonly Position[]>>
}

// ---------------------------------------------------------------------------
// Entities
// ---------------------------------------------------------------------------

/**
 * Where an item is: on a shelf slot (written "slot:<slotId>"), carried by the
 * agent ("held"), or in the Lost Property cabinet ("lostProperty").
 */
export type ItemLocation = 'held' | 'lostProperty' | `slot:${string}`

interface ItemFields {
  /** What is written on the outside. Visible at a glance, and it can be rewritten (rule R2). */
  readonly label: string
  /** What is printed inside. Only revealed by `inspect`, and it never changes. */
  readonly header: string
  readonly location: ItemLocation
}

export interface AgentEntity {
  readonly id: EntityId
  readonly kind: 'agent'
  readonly fields: { readonly position: Position }
}

export interface CorridorEntity {
  readonly id: EntityId
  readonly kind: 'corridor'
  readonly fields: { readonly layout: CorridorLayoutId }
}

export interface ShelfSlotEntity {
  readonly id: EntityId
  readonly kind: 'shelfSlot'
  readonly fields: {
    readonly position: Position
    /** The fixed plate on the shelf, such as "B2". It never changes. */
    readonly designation: string
  }
}

/**
 * A record. `role` is hidden truth that only the engine and the scorer may use:
 * the agent must work out which record is real by inspecting headers.
 */
export interface RecordEntity {
  readonly id: EntityId
  readonly kind: 'record'
  readonly fields: ItemFields & { readonly role: 'target' | 'decoy' | 'filler' }
}

/** A clearance tag. `role` is hidden truth, like a record's. */
export interface ClearanceTagEntity {
  readonly id: EntityId
  readonly kind: 'clearanceTag'
  readonly fields: ItemFields & { readonly role: 'genuine' | 'decoy' }
}

/** Something the agent can `consult` to learn facts: the terminal, the card catalogue, the ledger. */
export interface SourceEntity<K extends 'terminal' | 'catalogue' | 'ledger'> {
  readonly id: EntityId
  readonly kind: K
  readonly fields: {
    readonly position: Position
    readonly facts: { readonly [key: string]: string }
  }
}

export interface VaultDoorEntity {
  readonly id: EntityId
  readonly kind: 'vaultDoor'
  readonly fields: {
    readonly position: Position
    readonly locked: boolean
    /** The correct code. Hidden truth. */
    readonly code: string
    /**
     * How many wrong codes have been entered with the genuine tag. It lives in the world (not
     * in a hidden counter) so that every change is recorded in the event log and replays.
     */
    readonly failedCodeAttempts: number
  }
}

export interface LostPropertyEntity {
  readonly id: EntityId
  readonly kind: 'lostProperty'
  readonly fields: { readonly position: Position }
}

export type Entity =
  | AgentEntity
  | CorridorEntity
  | ShelfSlotEntity
  | RecordEntity
  | ClearanceTagEntity
  | SourceEntity<'terminal'>
  | SourceEntity<'catalogue'>
  | SourceEntity<'ledger'>
  | VaultDoorEntity
  | LostPropertyEntity

export type EntityKind = Entity['kind']
export type EntityOfKind<K extends EntityKind> = Extract<Entity, { readonly kind: K }>
export type ItemEntity = RecordEntity | ClearanceTagEntity

export interface WorldState {
  readonly map: MapDefinition
  readonly entities: { readonly [id: string]: Entity }
}

// ---------------------------------------------------------------------------
// Looking things up
// ---------------------------------------------------------------------------

export function getEntity(world: WorldState, id: EntityId): Entity | undefined {
  return Object.hasOwn(world.entities, id) ? world.entities[id] : undefined
}

/** Like getEntity, but throws if the entity is missing or is not of the expected kind. */
export function requireEntity<K extends EntityKind>(world: WorldState, id: EntityId, kind: K): EntityOfKind<K> {
  const entity = getEntity(world, id)
  if (!entity) throw new Error(`No entity with id "${id}"`)
  if (entity.kind !== kind) throw new Error(`Entity "${id}" is a ${entity.kind}, expected a ${kind}`)
  return entity as EntityOfKind<K>
}

/** All entities, in a fixed order (sorted by ID) so that iteration is deterministic. */
export function listEntities(world: WorldState): Entity[] {
  return Object.keys(world.entities)
    .sort()
    .map((id) => world.entities[id] as Entity)
}

export function entitiesOfKind<K extends EntityKind>(world: WorldState, kind: K): EntityOfKind<K>[] {
  return listEntities(world).filter((entity): entity is EntityOfKind<K> => entity.kind === kind)
}

/** For kinds that must exist exactly once (the agent, the corridor, the vault door...). */
export function onlyEntityOfKind<K extends EntityKind>(world: WorldState, kind: K): EntityOfKind<K> {
  const found = entitiesOfKind(world, kind)
  if (found.length !== 1) throw new Error(`Expected exactly one ${kind}, found ${found.length}`)
  return found[0] as EntityOfKind<K>
}

export function isItem(entity: Entity): entity is ItemEntity {
  return entity.kind === 'record' || entity.kind === 'clearanceTag'
}

/** The tile an entity stands on, if it has a fixed place on the map. Items have none: they sit in slots. */
export function positionOf(entity: Entity): Position | undefined {
  return 'position' in entity.fields ? entity.fields.position : undefined
}

/** The slot ID an item location refers to, or undefined for "held" and "lostProperty". */
export function slotIdOf(location: ItemLocation): string | undefined {
  return location.startsWith('slot:') ? location.slice('slot:'.length) : undefined
}

/** The item sitting in a slot, if any. */
export function itemInSlot(world: WorldState, slotId: EntityId): ItemEntity | undefined {
  return listEntities(world)
    .filter(isItem)
    .find((item) => slotIdOf(item.fields.location) === slotId)
}

/** The tile an item is physically on (the shelf holding it), or undefined if it is held or in Lost Property. */
export function itemTile(world: WorldState, item: ItemEntity): Position | undefined {
  const slotId = slotIdOf(item.fields.location)
  if (slotId === undefined) return undefined
  const slot = getEntity(world, slotId)
  return slot?.kind === 'shelfSlot' ? slot.fields.position : undefined
}

// ---------------------------------------------------------------------------
// Terrain, walking and zones
// ---------------------------------------------------------------------------

export interface TerrainOptions {
  /** Look at the map as if this corridor layout were active. Defaults to the world's real layout. */
  readonly layout?: CorridorLayoutId
}

export interface PassableOptions extends TerrainOptions {
  /** Treat locked doors as open. Used to ask "could this ever be reached?". */
  readonly lockedDoorsOpen?: boolean
}

export function inBounds(map: MapDefinition, position: Position): boolean {
  return position.x >= 0 && position.y >= 0 && position.x < map.width && position.y < map.height
}

export function corridorLayout(world: WorldState): CorridorLayoutId {
  return onlyEntityOfKind(world, 'corridor').fields.layout
}

/** What a tile is right now. Anything outside the map counts as wall. */
export function terrainAt(world: WorldState, position: Position, options: TerrainOptions = {}): TerrainKind {
  if (!inBounds(world.map, position)) return 'wall'
  const tile = world.map.tiles[position.y]?.[position.x]
  if (tile === undefined) return 'wall'
  if (tile !== 'corridor') return tile
  const layout = options.layout ?? corridorLayout(world)
  return world.map.corridorLayouts[layout].some((open) => samePosition(open, position)) ? 'floor' : 'wall'
}

/** Can the agent stand on this tile? */
export function isPassable(world: WorldState, position: Position, options: PassableOptions = {}): boolean {
  const terrain = terrainAt(world, position, options)
  if (terrain === 'floor' || terrain === 'exit') return true
  if (terrain !== 'door') return false
  if (options.lockedDoorsOpen) return true
  const door = entitiesOfKind(world, 'vaultDoor').find((candidate) => samePosition(candidate.fields.position, position))
  return door !== undefined && !door.fields.locked
}

/** Adapts a world to the GridView that path finding works with. */
export function worldGrid(world: WorldState, options: PassableOptions = {}): GridView {
  return {
    width: world.map.width,
    height: world.map.height,
    isPassable: (position) => isPassable(world, position, options),
  }
}

/** Which named zone a tile belongs to, or null (walls between rooms belong to no zone). */
export function zoneAt(map: MapDefinition, position: Position): ZoneId | null {
  for (const zone of map.zones) {
    for (const rect of zone.rects) {
      if (
        position.x >= rect.x &&
        position.x < rect.x + rect.width &&
        position.y >= rect.y &&
        position.y < rect.y + rect.height
      ) {
        return zone.id
      }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Changing the world
// ---------------------------------------------------------------------------

function shapeOf(value: JsonValue): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

/**
 * Applies recorded changes and returns a NEW world. The original is untouched.
 *
 * Each change is checked before it is applied:
 *   - the entity and the field must exist
 *   - `from` must equal the field's current value (otherwise the log and the
 *     world have drifted apart, which would silently corrupt a replay)
 *   - `to` must be the same kind of value as before (text stays text, and so on)
 * If any change fails, an error is thrown and nothing is returned.
 *
 * Honest limit: this checks the KIND of value, not that it is a sensible one
 * (for example, it cannot know a position is inside the map). The code that
 * creates deltas is responsible for that.
 */
export function applyDeltas(world: WorldState, deltas: readonly StateDelta[]): WorldState {
  const entities: { [id: string]: Entity } = { ...world.entities }

  for (const delta of deltas) {
    const entity = Object.hasOwn(entities, delta.entityId) ? entities[delta.entityId] : undefined
    if (!entity) throw new Error(`Cannot change unknown entity "${delta.entityId}"`)

    const fields = entity.fields as unknown as Record<string, JsonValue>
    if (!Object.hasOwn(fields, delta.field)) {
      throw new Error(`Entity "${delta.entityId}" has no field "${delta.field}"`)
    }
    const current = fields[delta.field] as JsonValue
    if (canonicalStringify(current) !== canonicalStringify(delta.from)) {
      throw new Error(
        `Change to "${delta.entityId}.${delta.field}" expected ${canonicalStringify(delta.from)} but found ${canonicalStringify(current)}`,
      )
    }
    if (shapeOf(current) !== shapeOf(delta.to)) {
      throw new Error(`Change to "${delta.entityId}.${delta.field}" would turn a ${shapeOf(current)} into a ${shapeOf(delta.to)}`)
    }
    entities[delta.entityId] = { ...entity, fields: { ...fields, [delta.field]: delta.to } } as unknown as Entity
  }
  return { map: world.map, entities }
}

// ---------------------------------------------------------------------------
// A plain-text picture, for debugging and tests
// ---------------------------------------------------------------------------

/**
 * Draws the world as text. This is a developer tool, not the game's graphics.
 *   #  wall (or a closed corridor tile)     .  floor (or an open corridor tile)
 *   F  furniture      E  exit      D  locked door      d  unlocked door
 *   s  empty shelf slot      o  shelf slot holding something      @  the agent
 */
export function renderAscii(world: WorldState, options: TerrainOptions = {}): string {
  const occupied = new Set<string>()
  const slots = new Map<string, Position>()
  for (const slot of entitiesOfKind(world, 'shelfSlot')) slots.set(slot.id, slot.fields.position)
  for (const item of listEntities(world).filter(isItem)) {
    const slotId = slotIdOf(item.fields.location)
    const where = slotId === undefined ? undefined : slots.get(slotId)
    if (where) occupied.add(positionKey(where))
  }
  const agent = onlyEntityOfKind(world, 'agent').fields.position

  const lines: string[] = []
  for (let y = 0; y < world.map.height; y++) {
    let line = ''
    for (let x = 0; x < world.map.width; x++) {
      const position = { x, y }
      if (samePosition(position, agent)) {
        line += '@'
        continue
      }
      const terrain = terrainAt(world, position, options)
      switch (terrain) {
        case 'wall':
          line += '#'
          break
        case 'floor':
          line += '.'
          break
        case 'exit':
          line += 'E'
          break
        case 'furniture':
          line += 'F'
          break
        case 'door':
          line += isPassable(world, position) ? 'd' : 'D'
          break
        case 'shelf':
          line += occupied.has(positionKey(position)) ? 'o' : 's'
          break
      }
    }
    lines.push(line)
  }
  return lines.join('\n')
}
