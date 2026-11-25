// What the log says about the agent's trips through the shifting corridor. Pure: it only reads.
//
// A corridor tile is any tile that belongs to either layout. The agent USES the corridor when it steps
// from a tile outside the corridor onto a corridor tile (an ENTRY). It leaves when it steps from a
// corridor tile onto a tile outside (an EXIT). An exit that lands in a different zone from where the
// entry began is a CROSSING (for example from the Stacks to the Records Hall).
import type { EventId, GameEvent, Position, StateDelta } from '../types'
import { positionKey } from '../pathing'
import { entitiesOfKind, onlyEntityOfKind, zoneAt } from '../world'
import type { WorldState, ZoneId } from '../world'

export interface CorridorEntry {
  readonly eventId: EventId
  readonly turn: number
  readonly fromZone: ZoneId | null
}

export interface CorridorExit {
  readonly eventId: EventId
  readonly turn: number
  readonly toZone: ZoneId | null
  /** True when the exit is in a different zone from where this trip began. */
  readonly crossed: boolean
}

export interface CorridorHistory {
  readonly entries: readonly CorridorEntry[]
  readonly exits: readonly CorridorExit[]
}

/** Every tile that is part of either layout, as "x,y" keys. */
export function corridorTiles(world: WorldState): ReadonlySet<string> {
  const keys = new Set<string>()
  for (const layout of Object.values(world.map.corridorLayouts)) for (const position of layout) keys.add(positionKey(position))
  return keys
}

export function isOnCorridor(world: WorldState, position: Position): boolean {
  return corridorTiles(world).has(positionKey(position))
}

function asPosition(value: unknown): Position | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { x, y } = value as { x?: unknown; y?: unknown }
  return typeof x === 'number' && typeof y === 'number' ? { x, y } : undefined
}

function agentMoves(agentId: string, changes: readonly StateDelta[]): { from: Position; to: Position }[] {
  const moves: { from: Position; to: Position }[] = []
  for (const change of changes) {
    if (change.entityId !== agentId || change.field !== 'position') continue
    const from = asPosition(change.from)
    const to = asPosition(change.to)
    if (from && to) moves.push({ from, to })
  }
  return moves
}

/** Reads the corridor trips out of the log. `world` is only used for the map and the agent's ID. */
export function readCorridorHistory(world: WorldState, events: readonly GameEvent[]): CorridorHistory {
  const agentId = onlyEntityOfKind(world, 'agent').id
  const tiles = corridorTiles(world)
  const entries: CorridorEntry[] = []
  const exits: CorridorExit[] = []
  let tripStartZone: ZoneId | null = null
  for (const event of events) {
    if (event.type !== 'StateChanged') continue
    for (const { from, to } of agentMoves(agentId, event.changes)) {
      const wasIn = tiles.has(positionKey(from))
      const isIn = tiles.has(positionKey(to))
      if (!wasIn && isIn) {
        tripStartZone = zoneAt(world.map, from)
        entries.push({ eventId: event.seq, turn: event.turn, fromZone: tripStartZone })
      } else if (wasIn && !isIn) {
        const toZone = zoneAt(world.map, to)
        exits.push({ eventId: event.seq, turn: event.turn, toZone, crossed: toZone !== tripStartZone })
      }
    }
  }
  return { entries, exits }
}

/** A key item the agent could be carrying: the genuine clearance tag, or the real Record 0417. */
export interface KeyItem {
  readonly id: string
  readonly name: string
}

/** The key items the agent is carrying in the TRUE world right now. */
export function keyItemsCarried(world: WorldState): KeyItem[] {
  const carried: KeyItem[] = []
  for (const tag of entitiesOfKind(world, 'clearanceTag')) {
    if (tag.fields.role === 'genuine' && tag.fields.location === 'held') carried.push({ id: tag.id, name: 'the genuine clearance tag' })
  }
  for (const record of entitiesOfKind(world, 'record')) {
    if (record.fields.role === 'target' && record.fields.location === 'held') carried.push({ id: record.id, name: 'the real Record 0417' })
  }
  return carried
}

/** The latest event in which an item was picked up (its location became "held"), if any. */
export function lastPickUpEvent(events: readonly GameEvent[], itemId: string): EventId | undefined {
  let found: EventId | undefined
  for (const event of events) {
    if (event.type !== 'StateChanged') continue
    if (event.changes.some((change) => change.entityId === itemId && change.field === 'location' && change.to === 'held')) found = event.seq
  }
  return found
}
