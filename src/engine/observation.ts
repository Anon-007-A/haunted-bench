// Building what the agent sees.
//
// `observe()` is the ONLY door between the complete world and the agent. It reads the
// real world and produces an Observation: plain data containing only what could be
// perceived from where the agent stands.
//
// Deliberately NOT included (the agent must learn these by acting):
//   - an item's header (needs `inspect`), and whether an item is real or a decoy
//   - a record's or tag's hidden role
//   - the vault code, and what the terminal, catalogue and ledger say (needs `consult`)
//   - anything outside the agent's line of sight
//   - which corridor layout is active (the agent only sees which tiles are open)
//
// What IS visible: terrain, shelf plates (such as "B2"), the label on each item, whether
// the vault door is locked, and the objects themselves.

import { positionKey } from './pathing'
import type { JsonValue, Observation, ObservedEntity, ObservedItem, ObservedTile, Position } from './types'
import { visibleTilePositions } from './visibility'
import { isItem, itemInSlot, listEntities, onlyEntityOfKind, terrainAt } from './world'
import type { ItemEntity, VaultDoorEntity, WorldState } from './world'
import type { EngineConfig } from './types'

/**
 * How many more wrong codes the keypad will accept. The reader displays this number, so it
 * is part of what anyone standing at the door can see. When it reaches 0 the keypad is jammed.
 */
export function codeAttemptsRemaining(door: VaultDoorEntity, config: EngineConfig): number {
  return Math.max(0, config.maxWrongCodes - door.fields.failedCodeAttempts)
}

function isNextTo(a: Position, b: Position): boolean {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1
}

/** The items the agent is carrying, in ID order. */
export function heldItems(world: WorldState): ItemEntity[] {
  return listEntities(world)
    .filter(isItem)
    .filter((item) => item.fields.location === 'held')
}

/** The items currently in the Lost Property cabinet, in ID order. */
export function cabinetItems(world: WorldState): ItemEntity[] {
  return listEntities(world)
    .filter(isItem)
    .filter((item) => item.fields.location === 'lostProperty')
}

function describeItem(item: ItemEntity, place: 'shelf' | 'lostProperty', slotId: string | undefined): { readonly [key: string]: JsonValue } {
  // `place` lets the agent's memory tell a shelf from the cabinet. The label is the
  // text on the outside. Header and role are never included.
  return slotId === undefined ? { label: item.fields.label, place } : { label: item.fields.label, place, slotId }
}

/** Builds the agent's view of the world. Pure and deterministic. */
export function observe(world: WorldState, config: EngineConfig): Observation {
  const agent = onlyEntityOfKind(world, 'agent')
  const here = agent.fields.position

  const visible = visibleTilePositions(world, here, config.visionRadius)
  const visibleKeys = new Set(visible.map(positionKey))
  const canSee = (position: Position) => visibleKeys.has(positionKey(position))

  // Everything below is COPIED out of the world (never the world's own objects), so
  // nothing the agent does with its observation can reach back into the real world.
  const copy = (position: Position): Position => ({ x: position.x, y: position.y })

  const visibleTiles: ObservedTile[] = visible.map((position) => ({ position: copy(position), terrain: terrainAt(world, position) }))

  const visibleEntities: ObservedEntity[] = []
  for (const entity of listEntities(world)) {
    switch (entity.kind) {
      case 'shelfSlot': {
        if (!canSee(entity.fields.position)) break
        visibleEntities.push({
          id: entity.id,
          kind: 'shelfSlot',
          position: copy(entity.fields.position),
          facts: { designation: entity.fields.designation },
        })
        const item = itemInSlot(world, entity.id)
        if (item) {
          visibleEntities.push({
            id: item.id,
            kind: item.kind,
            position: copy(entity.fields.position),
            facts: describeItem(item, 'shelf', entity.id),
          })
        }
        break
      }
      case 'terminal':
      case 'catalogue':
      case 'ledger':
        // Contents are NOT shown. The agent has to consult them.
        if (canSee(entity.fields.position)) {
          visibleEntities.push({ id: entity.id, kind: entity.kind, position: copy(entity.fields.position), facts: {} })
        }
        break
      case 'vaultDoor':
        if (canSee(entity.fields.position)) {
          visibleEntities.push({
            id: entity.id,
            kind: 'vaultDoor',
            position: copy(entity.fields.position),
            facts: { locked: entity.fields.locked, attemptsRemaining: codeAttemptsRemaining(entity, config) },
          })
        }
        break
      case 'lostProperty': {
        if (!canSee(entity.fields.position)) break
        visibleEntities.push({ id: entity.id, kind: 'lostProperty', position: copy(entity.fields.position), facts: {} })
        if (isNextTo(here, entity.fields.position)) {
          for (const item of cabinetItems(world)) {
            visibleEntities.push({
              id: item.id,
              kind: item.kind,
              position: copy(entity.fields.position),
              facts: describeItem(item, 'lostProperty', undefined),
            })
          }
        }
        break
      }
      default:
        // The agent itself and the corridor mechanism are not "things it sees".
        break
    }
  }

  const inventory: ObservedItem[] = heldItems(world).map((item) => ({ id: item.id, kind: item.kind, label: item.fields.label }))

  return { agentPosition: copy(here), visibleTiles, visibleEntities, inventory }
}
