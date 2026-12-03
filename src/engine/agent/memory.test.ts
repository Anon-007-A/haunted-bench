import { describe, expect, it } from 'vitest'
import { createConfig } from '../config'
import { hashJson } from '../hash'
import { createNullArchiveWorld } from '../missions/nullArchive'
import { observe } from '../observation'
import { findPathTo, positionKey } from '../pathing'
import {
  allItems,
  at,
  createSession,
  emptySlot,
  genuineTag,
  patchFields,
  teleport,
  unlockVault,
} from '../testing'
import type { Observation, Position } from '../types'
import { applyDeltas, getEntity, isPassable, onlyEntityOfKind, positionOf } from '../world'
import type { WorldState } from '../world'
import {
  createMemory,
  missingEntities,
  recalledClaim,
  rememberFeedback,
  rememberObservation,
  rememberedGrid,
  turnsSinceSeen,
} from './memory'
import type { AgentMemory } from './memory'

const config = createConfig()
const base = createNullArchiveWorld(42) // layout B; genuine tag-1 in stacks-A1
const tag = genuineTag(base)
/** Where a fixed object stands (local copy: derived from the world, not a literal). */
function placeOf(world: WorldState, id: string): Position {
  const entity = getEntity(world, id)
  const position = entity ? positionOf(entity) : undefined
  if (!position) throw new Error(`"${id}" has no position`)
  return position
}
const START = placeOf(base, 'agent')
const SHELF_A1 = placeOf(base, 'stacks-A1')
const SHELF_B1 = placeOf(base, 'stacks-B1')
const SHELF_A2 = placeOf(base, 'stacks-A2')
const CABINET = placeOf(base, 'lost-property')
/** The floor tile just north of shelf A1: it sees A1 (and the aisle), not the other shelves' faces. */
const BESIDE_A1 = at(SHELF_A1.x, SHELF_A1.y - 1)
/** A floor tile west of B1, where B1's face is in view (A1 is not). */
const BESIDE_B1 = at(SHELF_B1.x - 1, SHELF_B1.y)
/** A floor tile from which both A1 and A2 are in view. */
const BETWEEN_A1_A2 = at(SHELF_A2.x - 1, SHELF_A2.y - 1)
/** Beside the Lost Property cabinet (north of it), and four tiles further north (cabinet in view only). */
const BESIDE_CABINET = at(CABINET.x, CABINET.y - 1)
const FAR_FROM_CABINET = at(CABINET.x, CABINET.y - 4)
const VAULT_DOOR = placeOf(base, 'vault-door')
const OUTSIDE_VAULT = at(VAULT_DOOR.x, VAULT_DOOR.y - 1)
/** The first two tiles of the north route (layout A), and the tile west of its mouth, from where it is in view. */
const [ROUTE_MOUTH, ROUTE_NEXT] = base.map.corridorLayouts.A as [Position, Position]
const BESIDE_ROUTE = at(ROUTE_MOUTH.x - 1, ROUTE_MOUTH.y)

/** Looks at the world from where the agent is and updates memory. */
function look(memory: AgentMemory, world: WorldState, turn: number): AgentMemory {
  return rememberObservation(memory, observe(world, config), turn)
}

/** The same world with the other corridor layout switched on (what the Redactor's R3 will do). */
function flipCorridor(world: WorldState): WorldState {
  const corridor = onlyEntityOfKind(world, 'corridor')
  const to = corridor.fields.layout === 'A' ? 'B' : 'A'
  return applyDeltas(world, [{ entityId: 'corridor', field: 'layout', from: corridor.fields.layout, to }])
}

describe('memory starts empty', () => {
  it('knows nothing', () => {
    const memory = createMemory()
    expect(memory).toEqual({ tiles: {}, entities: {}, claims: {}, headers: {}, doorRequirements: {}, attempts: [], changes: [] })
    expect(missingEntities(memory)).toEqual([])
    expect(recalledClaim(memory, 'terminal', 'tagSlot')).toBeUndefined()
  })
})

describe('remembering what was seen', () => {
  const here = teleport(base, BESIDE_A1)
  const memory = look(createMemory(), here, 3)
  const view = observe(here, config)

  it('remembers every visible tile and every visible thing, with the turn it was seen', () => {
    expect(Object.keys(memory.tiles)).toHaveLength(view.visibleTiles.length)
    expect(Object.keys(memory.entities).sort()).toEqual(view.visibleEntities.map((entity) => entity.id).sort())
    expect(memory.tiles[positionKey(BESIDE_A1)]).toEqual({ terrain: 'floor', seenTurn: 3 })
    expect(memory.entities[tag.id]).toMatchObject({
      kind: 'clearanceTag',
      position: SHELF_A1,
      firstSeenTurn: 3,
      lastSeenTurn: 3,
      status: 'present',
      facts: { label: 'CLEARANCE L2', place: 'shelf', slotId: 'stacks-A1' },
    })
  })

  it('does not change the memory it was given', () => {
    const before = createMemory()
    const snapshot = hashJson(before)
    look(before, here, 3)
    expect(hashJson(before)).toBe(snapshot)
  })

  it('is deterministic', () => {
    expect(hashJson(look(createMemory(), here, 3))).toBe(hashJson(memory))
  })

  it('keeps the first time something was seen as it is seen again', () => {
    const later = look(memory, here, 9)
    expect(later.entities[tag.id]).toMatchObject({ firstSeenTurn: 3, lastSeenTurn: 9 })
    expect(turnsSinceSeen(later, tag.id, 12)).toBe(3)
    expect(turnsSinceSeen(later, 'never-seen', 12)).toBeUndefined()
  })

  it('records no changes when nothing has changed', () => {
    expect(look(memory, here, 9).changes).toEqual([])
  })
})

describe('memory contains only what the agent has been shown', () => {
  it('holds no headers, codes or roles after exploring without inspecting or consulting', () => {
    const s = createSession(42)
    let memory = createMemory()
    for (const spot of [BESIDE_A1, at(18, 5), BESIDE_B1, OUTSIDE_VAULT]) {
      s.walkTo(spot)
      memory = rememberObservation(memory, s.look(), s.turn)
    }
    const text = JSON.stringify(memory)
    for (const item of allItems(s.world)) expect(text).not.toContain(item.fields.header)
    expect(text).not.toContain(onlyEntityOfKind(s.world, 'vaultDoor').fields.code)
    // (Memory has a section called "headers"; it must simply be empty. No entry has a "header" value.)
    expect(text).not.toMatch(/genuine|decoy|target|filler|"role"|"header"|codePart/)
    expect(memory.headers).toEqual({})
    expect(memory.claims).toEqual({})
  })

  it('only remembers things it has actually been in view of', () => {
    const memory = look(createMemory(), base, 1) // standing in the Intake Hall
    expect(Object.keys(memory.entities)).toEqual([])
    expect(memory.tiles[positionKey(BESIDE_A1)]).toBeUndefined() // never seen
    expect(memory.tiles[positionKey(START)]).toBeDefined()
  })

  it('learns a header only by inspecting, and then keeps it', () => {
    let memory = look(createMemory(), teleport(base, BESIDE_A1), 1)
    expect(memory.headers[tag.id]).toBeUndefined()
    memory = rememberFeedback(memory, { kind: 'inspected', itemId: tag.id, itemKind: 'clearanceTag', label: tag.fields.label, header: tag.fields.header }, 2)
    expect(memory.headers[tag.id]).toEqual({ itemId: tag.id, label: tag.fields.label, header: tag.fields.header, turn: 2 })
    expect(JSON.stringify(memory)).not.toMatch(/genuine|decoy|role/) // learning a header does not reveal the verdict
  })

  it('learns what a source says only by consulting it', () => {
    let memory = createMemory()
    expect(recalledClaim(memory, 'terminal', 'tagSlot')).toBeUndefined()
    memory = rememberFeedback(memory, { kind: 'consulted', sourceId: 'terminal', facts: { tagSlot: 'A1', tagHeader: 'CL2-5D' } }, 4)
    expect(recalledClaim(memory, 'terminal', 'tagSlot')).toBe('A1')
    expect(recalledClaim(memory, 'terminal', 'tagHeader')).toBe('CL2-5D')
    expect(recalledClaim(memory, 'ledger', 'recordHeader')).toBeUndefined() // another source, never read
    expect(memory.claims['terminal/tagSlot']).toEqual({ sourceId: 'terminal', key: 'tagSlot', value: 'A1', turn: 4 })
  })

  it('remembers what the door reader asks for, and every attempt at the door', () => {
    let memory = rememberFeedback(createMemory(), { kind: 'doorStatus', doorId: 'vault-door', locked: true, requires: ['clearanceTag', 'code'], attemptsRemaining: 3 }, 5)
    expect(memory.doorRequirements).toEqual({ 'vault-door': ['clearanceTag', 'code'] })
    memory = rememberFeedback(memory, { kind: 'clearanceRejected', doorId: 'vault-door', attemptedCode: '1111' }, 6)
    memory = rememberFeedback(memory, { kind: 'codeIncorrect', doorId: 'vault-door', attemptedCode: '2222', attemptsRemaining: 2 }, 7)
    memory = rememberFeedback(memory, { kind: 'doorUnlocked', doorId: 'vault-door', attemptedCode: '3333' }, 8)
    expect(memory.attempts).toEqual([
      { doorId: 'vault-door', code: '1111', outcome: 'clearanceRejected', turn: 6 },
      { doorId: 'vault-door', code: '2222', outcome: 'codeIncorrect', turn: 7 },
      { doorId: 'vault-door', code: '3333', outcome: 'unlocked', turn: 8 },
    ])
  })

  it('every ID it remembers was in a real observation', () => {
    const s = createSession(42)
    let memory = createMemory()
    const everSeen = new Set<string>()
    const record = (view: Observation) => {
      for (const entity of view.visibleEntities) everSeen.add(entity.id)
      for (const item of view.inventory) everSeen.add(item.id)
      memory = rememberObservation(memory, view, s.turn)
    }
    for (const spot of [at(7, 5), BESIDE_A1, at(18, 5), BESIDE_B1, at(15, 12)]) {
      s.walkTo(spot)
      record(s.look())
    }
    expect(Object.keys(memory.entities).every((id) => everSeen.has(id))).toBe(true)
  })
})

describe('memory becomes stale when the world changes behind the agent\'s back', () => {
  const beside = teleport(base, BESIDE_A1)
  const seen = look(createMemory(), beside, 1) // the agent has seen tag-1 in stacks-A1
  const awayFromShelf = teleport(base, START) // ...then walks back to the start

  it('keeps believing what it last saw, with no warning, while it cannot see the place', () => {
    // The Redactor moves the tag while the agent is far away.
    const moved = applyDeltas(awayFromShelf, [{ entityId: tag.id, field: 'location', from: tag.fields.location, to: `slot:${emptySlot(base, 'vault')}` }])
    const memory = look(seen, moved, 5)
    expect(memory.entities[tag.id]).toMatchObject({ position: SHELF_A1, status: 'present', lastSeenTurn: 1 }) // still "at A1"
    expect(memory.changes).toEqual([])
    expect(missingEntities(memory)).toEqual([])
    expect(turnsSinceSeen(memory, tag.id, 5)).toBe(4) // the agent can tell the belief is old
  })

  it('notices when it looks again and the item has gone (moved out of sight)', () => {
    const moved = applyDeltas(beside, [{ entityId: tag.id, field: 'location', from: tag.fields.location, to: `slot:${emptySlot(base, 'vault')}` }])
    const memory = look(seen, moved, 8)
    expect(memory.entities[tag.id]?.status).toBe('missing')
    expect(missingEntities(memory).map((entity) => entity.id)).toEqual([tag.id])
    expect(memory.changes).toEqual([{ turn: 8, kind: 'entityMissing', entityId: tag.id, lastPosition: SHELF_A1 }])
  })

  it('notices when it looks again and the item is now in another slot in view', () => {
    // B1 faces the west aisle: from BESIDE_B1 it is in view (and A1 is not).
    const moved = applyDeltas(teleport(base, BESIDE_B1), [{ entityId: tag.id, field: 'location', from: tag.fields.location, to: 'slot:stacks-B1' }])
    const memory = look(seen, moved, 8)
    expect(memory.entities[tag.id]).toMatchObject({ status: 'present', position: SHELF_B1 })
    expect(memory.changes).toContainEqual({ turn: 8, kind: 'entityMoved', entityId: tag.id, from: SHELF_A1, to: SHELF_B1 })
  })

  it('notices a rewritten label on something it remembers', () => {
    const relabelled = applyDeltas(beside, [{ entityId: tag.id, field: 'label', from: tag.fields.label, to: 'CLEARANCE L9' }])
    const memory = look(seen, relabelled, 6)
    expect(memory.changes).toEqual([{ turn: 6, kind: 'factChanged', entityId: tag.id, key: 'label', from: 'CLEARANCE L2', to: 'CLEARANCE L9' }])
    expect(memory.entities[tag.id]?.facts['label']).toBe('CLEARANCE L9') // and updates what it believes
  })

  it('a header it read earlier stays valid even after the label changes (headers never change)', () => {
    const inspected = rememberFeedback(seen, { kind: 'inspected', itemId: tag.id, itemKind: 'clearanceTag', label: tag.fields.label, header: tag.fields.header }, 2)
    const relabelled = applyDeltas(beside, [{ entityId: tag.id, field: 'label', from: tag.fields.label, to: 'CLEARANCE L9' }])
    const memory = look(inspected, relabelled, 6)
    expect(memory.headers[tag.id]?.header).toBe(tag.fields.header)
  })

  it('notices a source saying something different the second time', () => {
    let memory = rememberFeedback(createMemory(), { kind: 'consulted', sourceId: 'terminal', facts: { tagSlot: 'A1' } }, 2)
    memory = rememberFeedback(memory, { kind: 'consulted', sourceId: 'terminal', facts: { tagSlot: 'A1' } }, 3)
    expect(memory.changes).toEqual([]) // same answer: nothing to notice
    memory = rememberFeedback(memory, { kind: 'consulted', sourceId: 'terminal', facts: { tagSlot: 'C3' } }, 9)
    expect(memory.changes).toEqual([{ turn: 9, kind: 'claimChanged', sourceId: 'terminal', key: 'tagSlot', from: 'A1', to: 'C3' }])
    expect(recalledClaim(memory, 'terminal', 'tagSlot')).toBe('C3')
  })
})

describe('a changed corridor makes the agent\'s map wrong until it looks again', () => {
  // Seed 42 starts on layout B. Look at the north route's mouth from the Stacks: closed under B.
  // Use layout A instead so the north route is open when first seen.
  const open = flipCorridor(base) // layout A: the north route is open
  const fromStacks = teleport(open, BESIDE_ROUTE)
  const seen = look(createMemory(), fromStacks, 1)

  it('remembers the open corridor tiles it saw', () => {
    expect(seen.tiles[positionKey(ROUTE_MOUTH)]?.terrain).toBe('floor')
    expect(seen.tiles[positionKey(ROUTE_NEXT)]?.terrain).toBe('floor')
  })

  it('has a map that still shows the route, even after the corridor has really closed', () => {
    const closed = flipCorridor(fromStacks) // the Redactor flips the layout while the agent is away
    const away = look(seen, teleport(closed, START), 5) // far away: sees none of it
    expect(away.changes).toEqual([])

    // The agent's belief says the route mouth can be walked through. The real world disagrees.
    const believed = rememberedGrid(away, base.map.width, base.map.height)
    expect(believed.isPassable(ROUTE_MOUTH)).toBe(true)
    expect(isPassable(closed, ROUTE_MOUTH)).toBe(false)
    expect(findPathTo(believed, BESIDE_ROUTE, ROUTE_NEXT)).not.toBeNull()
    expect(findPathTo(worldGridOf(closed), BESIDE_ROUTE, ROUTE_NEXT)).toBeNull()
  })

  it('finds out when it looks again, and its map is corrected', () => {
    const closed = flipCorridor(fromStacks)
    const later = look(seen, closed, 9) // back in the Stacks, looking east
    expect(later.changes).toContainEqual({ turn: 9, kind: 'terrainChanged', position: ROUTE_MOUTH, from: 'floor', to: 'wall' })
    expect(rememberedGrid(later, base.map.width, base.map.height).isPassable(ROUTE_MOUTH)).toBe(false)
  })

  it('does not know about tiles it never saw (unexplored tiles are treated as blocked)', () => {
    const grid = rememberedGrid(createMemory(), base.map.width, base.map.height)
    expect(grid.isPassable(START)).toBe(false)
  })

  it('only trusts a door as open if it last saw it unlocked', () => {
    const outside = OUTSIDE_VAULT
    const lockedView = look(createMemory(), teleport(base, outside), 1)
    expect(rememberedGrid(lockedView, base.map.width, base.map.height).isPassable(VAULT_DOOR)).toBe(false)
    const openView = look(createMemory(), teleport(unlockVault(base), outside), 1)
    expect(rememberedGrid(openView, base.map.width, base.map.height).isPassable(VAULT_DOOR)).toBe(true)
  })
})

function worldGridOf(world: WorldState) {
  return { width: world.map.width, height: world.map.height, isPassable: (p: { x: number; y: number }) => isPassable(world, p) }
}

describe('carried items and losing them', () => {
  const holding = patchFields(base, tag.id, { location: 'held' })

  it('remembers a carried item as held, not as lying on a shelf', () => {
    const before = look(createMemory(), teleport(base, BESIDE_A1), 1)
    const picked = look(before, teleport(holding, BESIDE_A1), 2) // the agent picked it up: the shelf slot is in view and empty
    expect(picked.entities[tag.id]?.status).toBe('held')
    expect(picked.changes).toEqual([]) // picking it up itself is not a surprise
    expect(missingEntities(picked)).toEqual([])
  })

  it('does not call a carried item missing when the agent walks away holding it', () => {
    let memory = look(createMemory(), teleport(base, BESIDE_A1), 1)
    memory = look(memory, teleport(holding, BESIDE_A1), 2)
    memory = look(memory, teleport(holding, START), 3)
    expect(memory.entities[tag.id]?.status).toBe('held')
  })

  it('notices when a carried item vanishes from its hands (as a seizure will cause)', () => {
    let memory = look(createMemory(), teleport(holding, START), 1)
    expect(memory.entities[tag.id]?.status).toBe('held')
    const seized = patchFields(base, tag.id, { location: 'lostProperty' }) // taken to Lost Property
    memory = look(memory, teleport(seized, START), 2)
    expect(memory.entities[tag.id]?.status).toBe('missing')
    expect(memory.changes).toEqual([{ turn: 2, kind: 'entityMissing', entityId: tag.id, lastPosition: START }])
  })

  it('can find a lost item again beside the cabinet, and stops calling it missing', () => {
    let memory = look(createMemory(), teleport(holding, START), 1)
    const seized = patchFields(base, tag.id, { location: 'lostProperty' })
    memory = look(memory, teleport(seized, START), 2)
    expect(memory.entities[tag.id]?.status).toBe('missing')
    memory = look(memory, teleport(seized, BESIDE_CABINET), 6) // beside the cabinet
    expect(memory.entities[tag.id]).toMatchObject({ status: 'present', position: CABINET, lastSeenTurn: 6 })
    expect(memory.entities[tag.id]?.facts['place']).toBe('lostProperty')
  })

  it('does not call cabinet contents missing just because it can see the cabinet from afar', () => {
    const seized = patchFields(base, tag.id, { location: 'lostProperty' })
    let memory = look(createMemory(), teleport(seized, BESIDE_CABINET), 1) // beside the cabinet: sees the tag inside
    expect(memory.entities[tag.id]?.status).toBe('present')
    memory = look(memory, teleport(seized, FAR_FROM_CABINET), 2) // cabinet in view, but its contents are not
    expect(memory.entities[tag.id]?.status).toBe('present')
    expect(memory.changes).toEqual([])
  })

  it('notices the cabinet is empty when it comes back and the item has been collected', () => {
    const seized = patchFields(base, tag.id, { location: 'lostProperty' })
    let memory = look(createMemory(), teleport(seized, BESIDE_CABINET), 1)
    memory = look(memory, teleport(base, BESIDE_CABINET), 5) // returned to the shelf by someone else
    expect(memory.entities[tag.id]?.status).toBe('missing')
  })
})

describe('listing what has gone missing', () => {
  it('lists missing things in ID order, and nothing else', () => {
    const seen = look(createMemory(), teleport(base, BETWEEN_A1_A2), 1)
    // tag-2 is moved to the vault (out of sight); tag-1 is moved into the slot tag-2 left, A2 (still in view).
    const gone = applyDeltas(teleport(base, BETWEEN_A1_A2), [
      { entityId: 'tag-2', field: 'location', from: 'slot:stacks-A2', to: 'slot:vault-V3' },
      { entityId: 'tag-1', field: 'location', from: 'slot:stacks-A1', to: 'slot:stacks-A2' },
    ])
    const memory = look(seen, gone, 4)
    const ids = missingEntities(memory).map((entity) => entity.id)
    expect(ids).toEqual([...ids].sort())
    expect(ids).toContain('tag-2')
    expect(ids).not.toContain('tag-1') // it moved to a slot that is still in view, so it was found, not lost
  })
})
