// Small helpers shared by the ghost rules. All pure, all read-only.
import { createRng } from '../rng'
import type { Rng } from '../rng'
import type { GameEvent } from '../types'
import { getEntity, itemInSlot, slotIdOf, zoneAt } from '../world'
import type { ItemEntity, ShelfSlotEntity, WorldState, ZoneId } from '../world'
import type { GhostView } from './ghostTypes'

/** The run's seed, read from the first event of the log (the engine's own record of the run). */
export function runSeed(events: readonly GameEvent[]): number {
  const first = events[0]
  if (first?.type !== 'RunStarted') throw new Error('The log does not start with RunStarted, so the run seed is unknown.')
  return first.parameters.seed
}

/**
 * A random generator for ONE decision. It depends only on the run's seed, the rule and the turn,
 * never on how many numbers were drawn before. So the same seed and the same history always give the
 * same choice, and adding a new random choice somewhere else cannot change this one.
 */
export function ghostRng(view: GhostView, purpose: string): Rng {
  return createRng(runSeed(view.events)).fork(`ghost:${purpose}:turn${view.turn}`)
}

/** How a rule has acted so far, read from the log: applied shifts, and the turn of the last attempt (applied or refused). */
export function attemptsOf(events: readonly GameEvent[], ruleId: string): { readonly lastTurn: number | null; readonly applied: number } {
  let lastTurn: number | null = null
  let applied = 0
  for (const event of events) {
    if (event.type === 'GhostIntervention' && event.ruleId === ruleId) {
      applied += 1
      lastTurn = event.turn
    } else if (event.type === 'InterventionSuppressed' && event.ruleId === ruleId) {
      lastTurn = event.turn
    }
  }
  return { lastTurn, applied }
}

/** The zone an item is allowed to be kept in: tags and filler records in the Stacks, the real record and its decoys in the vault. */
export function permittedZone(item: ItemEntity): ZoneId {
  if (item.kind === 'clearanceTag') return 'stacks'
  return item.fields.role === 'filler' ? 'stacks' : 'restrictedVault'
}

/** The slot an item is sitting in, if it is on a shelf. */
export function slotOf(world: WorldState, item: ItemEntity): ShelfSlotEntity | undefined {
  const id = slotIdOf(item.fields.location)
  if (id === undefined) return undefined
  const slot = getEntity(world, id)
  return slot?.kind === 'shelfSlot' ? slot : undefined
}

/**
 * Every slot the item could validly be moved to: a different shelf slot, in the zone the item is
 * permitted in, with nothing in it. Sorted by ID so the order never depends on how the world was built.
 */
export function validDestinations(world: WorldState, item: ItemEntity): ShelfSlotEntity[] {
  const current = slotOf(world, item)
  const zone = permittedZone(item)
  return Object.keys(world.entities)
    .sort()
    .map((id) => world.entities[id])
    .filter((entity): entity is ShelfSlotEntity => entity?.kind === 'shelfSlot')
    .filter((slot) => slot.id !== current?.id && zoneAt(world.map, slot.fields.position) === zone && itemInSlot(world, slot.id) === undefined)
}

/** Latest event of one type, searching backwards. */
export function lastEvent<T extends GameEvent['type']>(events: readonly GameEvent[], type: T, matches: (event: Extract<GameEvent, { type: T }>) => boolean = () => true): Extract<GameEvent, { type: T }> | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i] as GameEvent
    if (event.type === type && matches(event as Extract<GameEvent, { type: T }>)) return event as Extract<GameEvent, { type: T }>
  }
  return undefined
}
