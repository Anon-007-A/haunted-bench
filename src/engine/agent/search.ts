// Looking for things the agent does not currently know: unexplored space, places that may have
// changed since it last looked, and where lost things might have gone.
//
// These are general-purpose, low-priority intents. They only win when nothing more concrete is
// available (see the weights), which is exactly when the agent has to go and find out more.

import { positionKey } from '../pathing'
import type { Position } from '../types'
import type { Beliefs } from './beliefs'
import { entitiesOfKind, holdsVerifiedRecord, holdsVerifiedTag, isGenuineRecord, isGenuineTag } from './beliefs'
import type { Intent } from './intents'
import { nearestBeside, nearestFrontier } from './navigation'
import { KIND } from './vocabulary'

/** Walk to the nearest place at the edge of what the agent has seen. */
export function exploreIntent(b: Beliefs): Intent | undefined {
  const frontier = nearestFrontier(b.nav, (position) => b.memory.tiles[positionKey(position)] !== undefined)
  if (!frontier) return undefined
  return { id: 'explore', cls: 'explore', goal: 'general', reason: 'there is space I have not seen yet', approach: { kind: 'on', target: frontier.tile } }
}

function manhattan(a: Position, b: Position): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
}

/**
 * After a surprise (something was not as remembered), anything the agent saw before it may be out of
 * date too. Go and look again at remembered obstacles it can stand beside, starting with the ones
 * closest to where the surprise happened. A wall seen long ago might have opened; a shelf might hold
 * something different now.
 */
export function lookAgainIntent(b: Beliefs): Intent | undefined {
  const horizon = b.surpriseTurn
  if (horizon === undefined || b.surpriseSites.length === 0) return undefined

  let best: { tile: Position; closeness: number; distance: number; id: string } | undefined
  for (const [tileKey, tile] of Object.entries(b.memory.tiles)) {
    if (tile.seenTurn >= horizon || tile.terrain === 'floor' || tile.terrain === 'exit') continue
    const [x, y] = tileKey.split(',').map(Number)
    if (x === undefined || y === undefined) continue
    const obstacle = { x, y }
    const beside = nearestBeside(b.nav, obstacle)
    if (!beside) continue
    const closeness = Math.min(...b.surpriseSites.map((site) => manhattan(site, obstacle)))
    const id = positionKey(beside.tile)
    if (!best || closeness < best.closeness || (closeness === best.closeness && (beside.distance < best.distance || (beside.distance === best.distance && id < best.id)))) {
      best = { tile: beside.tile, closeness, distance: beside.distance, id }
    }
  }
  if (!best) return undefined
  return { id: `look:${best.id}`, cls: 'search', goal: 'general', reason: 'something changed, so what I saw earlier may be out of date', approach: { kind: 'on', target: best.tile } }
}

/**
 * A verified item the agent carried (or knew about) has vanished. Things taken from the agent
 * end up in Lost Property, whose contents can only be seen from right beside it.
 */
export function recoverIntent(b: Beliefs): Intent | undefined {
  const wantsTag = b.doorLocked !== false && !holdsVerifiedTag(b)
  const wantsRecord = !holdsVerifiedRecord(b)
  const lostSince = Object.values(b.memory.entities)
    .filter((entity) => entity.status === 'missing')
    .filter((entity) => (entity.kind === KIND.tag && wantsTag && isGenuineTag(b, entity.id)) || (entity.kind === KIND.record && wantsRecord && isGenuineRecord(b, entity.id)))
    .map((entity) => b.memory.changes.filter((change) => change.kind === 'entityMissing' && change.entityId === entity.id).reduce((turn, change) => Math.max(turn, change.turn), -1))
  if (lostSince.length === 0) return undefined
  const since = Math.min(...lostSince)

  for (const cabinet of entitiesOfKind(b.memory, KIND.cabinet)) {
    if ((b.notes.cabinetCheckedTurn.get(cabinet.id) ?? -1) >= since) continue
    if (!nearestBeside(b.nav, cabinet.position)) continue
    return {
      id: `recover:${cabinet.id}`, cls: 'recover', goal: 'general', reason: 'something I needed has gone missing; things taken from me end up in Lost Property',
      approach: { kind: 'adjacent', target: cabinet.position },
    }
  }
  return undefined
}


/**
 * Put down a clearance tag the agent no longer needs (only proposed if the personality values it, see
 * policy.ts). A tag is only for the vault door, so once the agent has seen the door unlocked it no longer
 * needs one. It goes into the nearest shelf slot the agent remembers as empty. If the door is shut again
 * later, the tag is still remembered there, and the vault goal proposes fetching it as for any tag.
 */
export function discardIntent(b: Beliefs): Intent | undefined {
  if (b.doorLocked !== false) return undefined
  const tag = b.input.observation.inventory.find((item) => item.kind === KIND.tag)
  if (!tag) return undefined
  const filled = new Set(
    Object.values(b.memory.entities)
      .filter((entity) => entity.status === 'present' && typeof entity.facts['slotId'] === 'string')
      .map((entity) => entity.facts['slotId'] as string),
  )
  let best: { slotId: string; position: Position; distance: number } | undefined
  for (const slot of entitiesOfKind(b.memory, KIND.slot)) {
    if (filled.has(slot.id)) continue
    const beside = nearestBeside(b.nav, slot.position)
    if (!beside) continue
    if (!best || beside.distance < best.distance || (beside.distance === best.distance && slot.id < best.slotId)) best = { slotId: slot.id, position: slot.position, distance: beside.distance }
  }
  if (!best) return undefined
  return {
    id: `discard:${tag.id}`, cls: 'discard', goal: 'general', reason: 'the vault is open, so I no longer need a clearance tag; I put it down',
    approach: { kind: 'adjacent', target: best.position },
    act: { kind: 'drop', itemId: tag.id, slotId: best.slotId },
  }
}
