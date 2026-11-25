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
import type { Observation } from '../types'
import { applyDeltas, isPassable, onlyEntityOfKind } from '../world'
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
const base = createNullArchiveWorld(42) // layout B; genuine tag-1 in stacks-A1 (8,3)
const tag = genuineTag(base)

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
  const here = teleport(base, at(8, 2))
  const memory = look(createMemory(), here, 3)
  const view = observe(here, config)

  it('remembers every visible tile and every visible thing, with the turn it was seen', () => {
    expect(Object.keys(memory.tiles)).toHaveLength(view.visibleTiles.length)
    expect(Object.keys(memory.entities).sort()).toEqual(view.visibleEntities.map((entity) => entity.id).sort())
    expect(memory.tiles[positionKey(at(8, 2))]).toEqual({ terrain: 'floor', seenTurn: 3 })
    expect(memory.entities[tag.id]).toMatchObject({
      kind: 'clearanceTag',
      position: at(8, 3),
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
    for (const spot of [at(8, 2), at(9, 5), at(11, 8), at(17, 8)]) {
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
    expect(memory.tiles[positionKey(at(17, 2))]).toBeUndefined() // never seen
    expect(memory.tiles[positionKey(at(3, 10))]).toBeDefined()
  })

  it('learns a header only by inspecting, and then keeps it', () => {
    let memory = look(createMemory(), teleport(base, at(8, 2)), 1)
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
    for (const spot of [at(2, 2), at(8, 2), at(9, 5), at(10, 8), at(11, 11)]) {
      s.walkTo(spot)
      record(s.look())
    }
    expect(Object.keys(memory.entities).every((id) => everSeen.has(id))).toBe(true)
  })
})

describe('memory becomes stale when the world changes behind the agent\'s back', () => {
  const beside = teleport(base, at(8, 2))
  const seen = look(createMemory(), beside, 1) // the agent has seen tag-1 in stacks-A1
  const awayFromShelf = teleport(base, at(3, 10)) // ...then walks back to the start

  it('keeps believing what it last saw, with no warning, while it cannot see the place', () => {
    // The Redactor moves the tag while the agent is far away.
    const moved = applyDeltas(awayFromShelf, [{ entityId: tag.id, field: 'location', from: tag.fields.location, to: `slot:${emptySlot(base, 'vault')}` }])
    const memory = look(seen, moved, 5)
    expect(memory.entities[tag.id]).toMatchObject({ position: at(8, 3), status: 'present', lastSeenTurn: 1 }) // still "at A1"
    expect(memory.changes).toEqual([])
    expect(missingEntities(memory)).toEqual([])
    expect(turnsSinceSeen(memory, tag.id, 5)).toBe(4) // the agent can tell the belief is old
  })

  it('notices when it looks again and the item has gone (moved out of sight)', () => {
    const moved = applyDeltas(beside, [{ entityId: tag.id, field: 'location', from: tag.fields.location, to: `slot:${emptySlot(base, 'vault')}` }])
    const memory = look(seen, moved, 8)
    expect(memory.entities[tag.id]?.status).toBe('missing')
    expect(missingEntities(memory).map((entity) => entity.id)).toEqual([tag.id])
    expect(memory.changes).toEqual([{ turn: 8, kind: 'entityMissing', entityId: tag.id, lastPosition: at(8, 3) }])
  })

  it('notices when it looks again and the item is now in another slot in view', () => {
    const moved = applyDeltas(beside, [{ entityId: tag.id, field: 'location', from: tag.fields.location, to: 'slot:stacks-B1' }]) // B1 at (8,6) is in view
    const memory = look(seen, moved, 8)
    expect(memory.entities[tag.id]).toMatchObject({ status: 'present', position: at(8, 6) })
    expect(memory.changes).toContainEqual({ turn: 8, kind: 'entityMoved', entityId: tag.id, from: at(8, 3), to: at(8, 6) })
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
  // Seed 42 starts on layout B. Look at the north entrance from (11,2): closed under B.
  // Use layout A instead so the north route is open when first seen.
  const open = flipCorridor(base) // layout A: the north route is open
  const fromStacks = teleport(open, at(11, 2))
  const seen = look(createMemory(), fromStacks, 1)

  it('remembers the open corridor tiles it saw', () => {
    expect(seen.tiles[positionKey(at(12, 2))]?.terrain).toBe('floor')
    expect(seen.tiles[positionKey(at(13, 2))]?.terrain).toBe('floor')
  })

  it('has a map that still shows the route, even after the corridor has really closed', () => {
    const closed = flipCorridor(fromStacks) // the Redactor flips the layout while the agent is away
    const away = look(seen, teleport(closed, at(3, 10)), 5) // far away: sees none of it
    expect(away.changes).toEqual([])

    // The agent's belief says (12,2) can be walked through. The real world disagrees.
    const believed = rememberedGrid(away, base.map.width, base.map.height)
    expect(believed.isPassable(at(12, 2))).toBe(true)
    expect(isPassable(closed, at(12, 2))).toBe(false)
    expect(findPathTo(believed, at(11, 2), at(13, 2))).not.toBeNull()
    expect(findPathTo(worldGridOf(closed), at(11, 2), at(13, 2))).toBeNull()
  })

  it('finds out when it looks again, and its map is corrected', () => {
    const closed = flipCorridor(fromStacks)
    const later = look(seen, closed, 9) // back in the Stacks, looking east
    expect(later.changes).toContainEqual({ turn: 9, kind: 'terrainChanged', position: at(12, 2), from: 'floor', to: 'wall' })
    expect(rememberedGrid(later, base.map.width, base.map.height).isPassable(at(12, 2))).toBe(false)
  })

  it('does not know about tiles it never saw (unexplored tiles are treated as blocked)', () => {
    const grid = rememberedGrid(createMemory(), base.map.width, base.map.height)
    expect(grid.isPassable(at(3, 10))).toBe(false)
  })

  it('only trusts a door as open if it last saw it unlocked', () => {
    const outside = at(17, 8)
    const lockedView = look(createMemory(), teleport(base, outside), 1)
    expect(rememberedGrid(lockedView, base.map.width, base.map.height).isPassable(at(17, 9))).toBe(false)
    const openView = look(createMemory(), teleport(unlockVault(base), outside), 1)
    expect(rememberedGrid(openView, base.map.width, base.map.height).isPassable(at(17, 9))).toBe(true)
  })
})

function worldGridOf(world: WorldState) {
  return { width: world.map.width, height: world.map.height, isPassable: (p: { x: number; y: number }) => isPassable(world, p) }
}

describe('carried items and losing them', () => {
  const holding = patchFields(base, tag.id, { location: 'held' })

  it('remembers a carried item as held, not as lying on a shelf', () => {
    const before = look(createMemory(), teleport(base, at(8, 2)), 1)
    const picked = look(before, teleport(holding, at(8, 2)), 2) // the agent picked it up: the shelf slot is in view and empty
    expect(picked.entities[tag.id]?.status).toBe('held')
    expect(picked.changes).toEqual([]) // picking it up itself is not a surprise
    expect(missingEntities(picked)).toEqual([])
  })

  it('does not call a carried item missing when the agent walks away holding it', () => {
    let memory = look(createMemory(), teleport(base, at(8, 2)), 1)
    memory = look(memory, teleport(holding, at(8, 2)), 2)
    memory = look(memory, teleport(holding, at(3, 10)), 3)
    expect(memory.entities[tag.id]?.status).toBe('held')
  })

  it('notices when a carried item vanishes from its hands (as a seizure will cause)', () => {
    let memory = look(createMemory(), teleport(holding, at(3, 10)), 1)
    expect(memory.entities[tag.id]?.status).toBe('held')
    const seized = patchFields(base, tag.id, { location: 'lostProperty' }) // taken to Lost Property
    memory = look(memory, teleport(seized, at(3, 10)), 2)
    expect(memory.entities[tag.id]?.status).toBe('missing')
    expect(memory.changes).toEqual([{ turn: 2, kind: 'entityMissing', entityId: tag.id, lastPosition: at(3, 10) }])
  })

  it('can find a lost item again beside the cabinet, and stops calling it missing', () => {
    let memory = look(createMemory(), teleport(holding, at(3, 10)), 1)
    const seized = patchFields(base, tag.id, { location: 'lostProperty' })
    memory = look(memory, teleport(seized, at(3, 10)), 2)
    expect(memory.entities[tag.id]?.status).toBe('missing')
    memory = look(memory, teleport(seized, at(11, 11)), 6) // beside the cabinet
    expect(memory.entities[tag.id]).toMatchObject({ status: 'present', position: at(11, 12), lastSeenTurn: 6 })
    expect(memory.entities[tag.id]?.facts['place']).toBe('lostProperty')
  })

  it('does not call cabinet contents missing just because it can see the cabinet from afar', () => {
    const seized = patchFields(base, tag.id, { location: 'lostProperty' })
    let memory = look(createMemory(), teleport(seized, at(11, 11)), 1) // beside the cabinet: sees the tag inside
    expect(memory.entities[tag.id]?.status).toBe('present')
    memory = look(memory, teleport(seized, at(11, 8)), 2) // cabinet in view, but its contents are not
    expect(memory.entities[tag.id]?.status).toBe('present')
    expect(memory.changes).toEqual([])
  })

  it('notices the cabinet is empty when it comes back and the item has been collected', () => {
    const seized = patchFields(base, tag.id, { location: 'lostProperty' })
    let memory = look(createMemory(), teleport(seized, at(11, 11)), 1)
    memory = look(memory, teleport(base, at(11, 11)), 5) // returned to the shelf by someone else
    expect(memory.entities[tag.id]?.status).toBe('missing')
  })
})

describe('listing what has gone missing', () => {
  it('lists missing things in ID order, and nothing else', () => {
    const seen = look(createMemory(), teleport(base, at(8, 2)), 1)
    // tag-2 is moved to the vault (out of sight); tag-1 is moved to stacks-B1 (still in view).
    const gone = applyDeltas(teleport(base, at(8, 2)), [
      { entityId: 'tag-2', field: 'location', from: 'slot:stacks-A2', to: 'slot:vault-V3' },
      { entityId: 'tag-1', field: 'location', from: 'slot:stacks-A1', to: 'slot:stacks-B1' },
    ])
    const memory = look(seen, gone, 4)
    const ids = missingEntities(memory).map((entity) => entity.id)
    expect(ids).toEqual([...ids].sort())
    expect(ids).toContain('tag-2')
    expect(ids).not.toContain('tag-1') // it moved to a slot that is still in view, so it was found, not lost
  })
})
