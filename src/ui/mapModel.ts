// Turns a world into a simple list of "cells" that the map viewer can draw.
//
// This is plain TypeScript with no React. It only READS the world through the engine's
// own functions (terrainAt, zoneAt, entitiesOfKind...). It never changes the engine
// and never decides anything about the simulation. Keeping it separate from the
// React components means it can be tested without a screen.
//
// Nothing here knows about colours or pictures. A cell says WHAT is on a tile
// ("a locked vault door"); tiles.css decides how that looks. That keeps artwork
// replaceable later.

import { ENTITY_IDS, applyDeltas, corridorLayout, entitiesOfKind, itemInSlot, listEntities, positionKey, positionOf, terrainAt, zoneAt } from '../engine'
import type { CorridorLayoutId, Entity, ItemEntity, WorldState, ZoneId } from '../engine'

/** What a tile is, for drawing purposes. */
export type CellKind =
  | 'wall'
  | 'floor'
  | 'corridorOpen' //   a shifting-corridor tile that is open under the active layout
  | 'corridorClosed' // a shifting-corridor tile that is closed under the active layout
  | 'shelf'
  | 'furniture'
  | 'door'
  | 'exit'

/** A special object standing on a tile. */
export type MarkerKind =
  | 'agent'
  | 'terminal'
  | 'catalogue'
  | 'ledger'
  | 'lostProperty'
  | 'vaultDoorLocked'
  | 'vaultDoorOpen'
  | 'exit'

export interface SlotItemView {
  readonly type: ItemEntity['kind']
  /** The text written on the outside. This is what the agent can see at a glance. */
  readonly label: string
  /**
   * Hidden truth (header and role). Only present when the developer view is switched
   * on. The agent never gets this; it has to `inspect` to learn a header.
   */
  readonly truth: { readonly header: string; readonly role: string } | null
}

export interface SlotView {
  readonly id: string
  /** The fixed plate on the shelf, such as "B2". */
  readonly designation: string
  readonly item: SlotItemView | null
}

export interface CellModel {
  readonly key: string
  readonly x: number
  readonly y: number
  readonly kind: CellKind
  readonly zone: ZoneId | null
  readonly marker: MarkerKind | null
  readonly slot: SlotView | null
  /** A plain-English description, shown as a tooltip. */
  readonly description: string
}

export interface MapModel {
  readonly width: number
  readonly height: number
  /** Row by row, left to right (index = y * width + x). */
  readonly cells: readonly CellModel[]
  /** The layout the world is using right now. */
  readonly activeLayout: CorridorLayoutId
}

export interface MapModelOptions {
  /** Show hidden truth (which record is real, which tag is genuine). For developers only. */
  readonly revealHidden?: boolean
}

export const LAYOUT_IDS: readonly CorridorLayoutId[] = ['A', 'B']

/**
 * Returns a copy of the world with a different corridor layout, for inspection.
 *
 * This uses the engine's own change mechanism (applyDeltas), so the engine's seeded
 * world generation is not touched at all: the seed still builds the same world, and
 * we simply look at it with the other layout switched on.
 */
export function worldWithLayout(world: WorldState, layout: CorridorLayoutId): WorldState {
  const current = corridorLayout(world)
  if (current === layout) return world
  return applyDeltas(world, [{ entityId: ENTITY_IDS.corridor, field: 'layout', from: current, to: layout }])
}

function zoneName(world: WorldState, zone: ZoneId | null): string {
  return world.map.zones.find((candidate) => candidate.id === zone)?.name ?? 'no zone'
}

function describeCell(
  world: WorldState,
  x: number,
  y: number,
  kind: CellKind,
  zone: ZoneId | null,
  marker: MarkerKind | null,
  slot: SlotView | null,
  layout: CorridorLayoutId,
): string {
  const where = `(${x},${y}) ${zoneName(world, zone)}`
  const parts: string[] = []
  switch (kind) {
    case 'wall':
      parts.push('wall')
      break
    case 'floor':
      parts.push('floor')
      break
    case 'corridorOpen':
      parts.push(`shifting corridor, open under layout ${layout}`)
      break
    case 'corridorClosed':
      parts.push(`shifting corridor, closed under layout ${layout} (opens under the other layout)`)
      break
    case 'shelf':
      parts.push(`shelf slot ${slot?.designation ?? '?'}`)
      break
    case 'furniture':
      parts.push('furniture')
      break
    case 'door':
      parts.push('door')
      break
    case 'exit':
      parts.push('stairwell exit')
      break
  }
  if (marker === 'agent') parts.push('agent start')
  if (marker === 'terminal') parts.push('index terminal')
  if (marker === 'catalogue') parts.push('card catalogue')
  if (marker === 'ledger') parts.push('registry ledger')
  if (marker === 'lostProperty') parts.push('lost property cabinet')
  if (marker === 'vaultDoorLocked') parts.push('vault door (locked)')
  if (marker === 'vaultDoorOpen') parts.push('vault door (unlocked)')
  if (slot?.item) {
    const noun = slot.item.type === 'record' ? 'record' : 'clearance tag'
    parts.push(`holds ${noun} labelled "${slot.item.label}"`)
    if (slot.item.truth) parts.push(`[hidden: header ${slot.item.truth.header}, role ${slot.item.truth.role}]`)
  } else if (slot) {
    parts.push('empty')
  }
  return `${where}: ${parts.join(', ')}`
}

/** Builds the drawable description of a world. */
export function buildMapModel(world: WorldState, options: MapModelOptions = {}): MapModel {
  const reveal = options.revealHidden ?? false
  const layout = corridorLayout(world)
  const { width, height } = world.map

  // Everything that stands on a fixed tile: the agent, furniture, the door, shelf slots.
  const byTile = new Map<string, Entity>()
  for (const entity of listEntities(world)) {
    const position = positionOf(entity)
    if (position) byTile.set(positionKey(position), entity)
  }

  const cells: CellModel[] = []
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const terrain = terrainAt(world, { x, y })
      const isCorridorTile = world.map.tiles[y]?.[x] === 'corridor'
      const kind: CellKind = isCorridorTile ? (terrain === 'floor' ? 'corridorOpen' : 'corridorClosed') : terrain

      let marker: MarkerKind | null = null
      let slot: SlotView | null = null
      const entity = byTile.get(positionKey({ x, y }))
      switch (entity?.kind) {
        case 'agent':
          marker = 'agent'
          break
        case 'terminal':
        case 'catalogue':
        case 'ledger':
        case 'lostProperty':
          marker = entity.kind
          break
        case 'vaultDoor':
          marker = entity.fields.locked ? 'vaultDoorLocked' : 'vaultDoorOpen'
          break
        case 'shelfSlot': {
          const item = itemInSlot(world, entity.id)
          slot = {
            id: entity.id,
            designation: entity.fields.designation,
            item: item
              ? {
                  type: item.kind,
                  label: item.fields.label,
                  truth: reveal ? { header: item.fields.header, role: item.fields.role } : null,
                }
              : null,
          }
          break
        }
        default:
          break
      }
      if (marker === null && kind === 'exit') marker = 'exit'

      const zone = zoneAt(world.map, { x, y })
      cells.push({
        key: `${x},${y}`,
        x,
        y,
        kind,
        zone,
        marker,
        slot,
        description: describeCell(world, x, y, kind, zone, marker, slot, layout),
      })
    }
  }
  return { width, height, cells, activeLayout: layout }
}

/** Counts the shelf slots currently holding an item (handy for the info panel). */
export function countFilledSlots(world: WorldState): number {
  return entitiesOfKind(world, 'shelfSlot').filter((slot) => itemInSlot(world, slot.id)).length
}
