import { describe, expect, it } from 'vitest'
import { AGENT_START, createNullArchiveWorld } from './missions/nullArchive'
import { canReachBeside, layoutIds, validateWorld } from './worldValidation'
import type { BaseTile, Entity, WorldState } from './world'

// The validity checker is only useful if it really notices broken worlds. So most
// of these tests take a good world, break ONE thing, and check the checker complains
// about exactly that thing.

const good = createNullArchiveWorld(3)

function withTile(world: WorldState, x: number, y: number, tile: BaseTile): WorldState {
  const tiles = world.map.tiles.map((row, rowY) => row.map((existing, colX) => (colX === x && rowY === y ? tile : existing)))
  return { ...world, map: { ...world.map, tiles } }
}

function withEntity(world: WorldState, entity: Entity): WorldState {
  return { ...world, entities: { ...world.entities, [entity.id]: entity } }
}

function withoutEntity(world: WorldState, id: string): WorldState {
  const { [id]: _removed, ...rest } = world.entities
  void _removed
  return { ...world, entities: rest }
}

function patchFields(world: WorldState, id: string, patch: Record<string, unknown>): WorldState {
  const entity = world.entities[id]
  if (!entity) throw new Error(`no entity ${id}`)
  return withEntity(world, { ...entity, fields: { ...entity.fields, ...patch } } as unknown as Entity)
}

describe('a good world', () => {
  it('has no problems', () => {
    expect(validateWorld(good)).toEqual([])
  })

  it('knows its two corridor layouts', () => {
    expect(layoutIds(good)).toEqual(['A', 'B'])
  })
})

describe('map problems', () => {
  it('flags rows of the wrong length', () => {
    const tiles = good.map.tiles.map((row, y) => (y === 5 ? row.slice(1) : row))
    expect(validateWorld({ ...good, map: { ...good.map, tiles } }).join('\n')).toMatch(/row 5 has 47 tiles but width is 48/)
  })

  it('flags a wrong number of rows', () => {
    const tiles = good.map.tiles.slice(1)
    expect(validateWorld({ ...good, map: { ...good.map, tiles } }).join('\n')).toMatch(/31 rows but height is 32/)
  })

  it('flags an opening in the outer wall', () => {
    expect(validateWorld(withTile(good, 0, 5, 'floor')).join('\n')).toMatch(/border tile \(0,5\) is not a wall/)
  })

  it('flags a walkable tile that belongs to no zone', () => {
    // (13,6) is a wall between the Index Hall and the Stacks and is in no zone.
    expect(validateWorld(withTile(good, 13, 6, 'floor')).join('\n')).toMatch(/\(13,6\) is not wall but belongs to no zone/)
  })

  it('flags zones that overlap', () => {
    const zones = good.map.zones.map((zone) => (zone.id === 'intakeHall' ? { ...zone, rects: [...zone.rects, { x: 3, y: 3, width: 1, height: 1 }] } : zone))
    expect(validateWorld({ ...good, map: { ...good.map, zones } }).join('\n')).toMatch(/\(3,3\) belongs to both/)
  })

  it('flags a zone rectangle outside the map', () => {
    const zones = good.map.zones.map((zone) => (zone.id === 'stacks' ? { ...zone, rects: [{ x: 7, y: 1, width: 45, height: 3 }] } : zone))
    expect(validateWorld({ ...good, map: { ...good.map, zones } }).join('\n')).toMatch(/rectangle outside the map/)
  })

  it('flags a corridor tile that no layout ever opens', () => {
    const corridorLayouts = { A: good.map.corridorLayouts.A.slice(0, -1), B: good.map.corridorLayouts.B }
    // The last tile of layout A is (37,11), where the north route enters the Records Hall.
    expect(good.map.corridorLayouts.A.at(-1)).toEqual({ x: 37, y: 11 })
    expect(validateWorld({ ...good, map: { ...good.map, corridorLayouts } }).join('\n')).toMatch(/\(37,11\) is never open in any layout/)
  })

  it('flags a layout that opens a tile that is not a corridor tile', () => {
    const corridorLayouts = { A: [...good.map.corridorLayouts.A, { x: 3, y: 3 }], B: good.map.corridorLayouts.B }
    expect(validateWorld({ ...good, map: { ...good.map, corridorLayouts } }).join('\n')).toMatch(/layout A opens \(3,3\), which is not a corridor tile/)
  })

  it('flags a layout that lists a tile twice', () => {
    const corridorLayouts = { A: [...good.map.corridorLayouts.A, { x: 32, y: 2 }], B: good.map.corridorLayouts.B }
    expect(validateWorld({ ...good, map: { ...good.map, corridorLayouts } }).join('\n')).toMatch(/layout A lists \(32,2\) twice/)
  })
})

describe('entity problems', () => {
  it('flags a shelf with no slot', () => {
    expect(validateWorld(withoutEntity(good, 'stacks-B2')).join('\n')).toMatch(/shelf tile \(20,8\) hosts 0 slots/)
  })

  it('flags two slots on one shelf', () => {
    const moved = patchFields(good, 'stacks-B2', { position: { x: 16, y: 8 } }) // where stacks-B1 stands
    expect(validateWorld(moved).join('\n')).toMatch(/shelf tile \(16,8\) hosts 2 slots/)
  })

  it('flags an entity standing on the wrong kind of tile', () => {
    expect(validateWorld(patchFields(good, 'agent', { position: { x: 0, y: 0 } })).join('\n')).toMatch(/agent "agent" at \(0,0\) is on wall/)
    expect(validateWorld(patchFields(good, 'terminal', { position: { x: 3, y: 3 } })).join('\n')).toMatch(/terminal "terminal" at \(3,3\) is on floor, needs furniture/)
  })

  it('flags an entity outside the map', () => {
    expect(validateWorld(patchFields(good, 'agent', { position: { x: 50, y: 2 } })).join('\n')).toMatch(/agent "agent" is outside the map/)
  })

  it('flags two entities on the same tile', () => {
    expect(validateWorld(patchFields(good, 'catalogue', { position: { x: 6, y: 5 } })).join('\n')).toMatch(/are on the same tile \(6,5\)/)
  })

  it('flags a duplicated slot designation', () => {
    expect(validateWorld(patchFields(good, 'stacks-A2', { designation: 'A1' })).join('\n')).toMatch(/designation "A1" is used twice/)
  })

  it('flags an item in a slot that does not exist', () => {
    expect(validateWorld(patchFields(good, 'tag-1', { location: 'slot:stacks-Z9' })).join('\n')).toMatch(/is in unknown slot "stacks-Z9"/)
  })

  it('flags two items in one slot', () => {
    const tag1 = good.entities['tag-1']
    const tag2 = good.entities['tag-2']
    if (tag1?.kind !== 'clearanceTag' || tag2?.kind !== 'clearanceTag') throw new Error('missing tags')
    expect(validateWorld(patchFields(good, 'tag-2', { location: tag1.fields.location })).join('\n')).toMatch(/are both in slot/)
  })

  it('flags a missing or doubled agent', () => {
    expect(validateWorld(withoutEntity(good, 'agent')).join('\n')).toMatch(/expected exactly one agent, found 0/)
    const second = { ...good.entities['agent'], id: 'agent-2' } as Entity
    expect(validateWorld(withEntity(good, second)).join('\n')).toMatch(/expected exactly one agent, found 2/)
  })

  it('flags a door tile with no door', () => {
    expect(validateWorld(withoutEntity(good, 'vault-door')).join('\n')).toMatch(/door tile \(43,19\) has no door entity/)
  })

  it('flags an unknown corridor layout', () => {
    expect(validateWorld(patchFields(good, 'corridor', { layout: 'C' })).join('\n')).toMatch(/unknown layout "C"/)
  })

  it('flags an entity stored under the wrong key', () => {
    const wrongKey = { ...good, entities: { ...good.entities, 'wrong-key': good.entities['terminal'] as Entity } }
    expect(validateWorld(wrongKey).join('\n')).toMatch(/stored under "wrong-key" says its id is "terminal"/)
  })
})

describe('connectivity problems', () => {
  it('flags a room that has been cut off', () => {
    // Seal both ways into the Index Hall: the hallway (three tiles wide) from the Intake Hall,
    // and the doorway at (13,4) from the Stacks.
    let sealed = withTile(good, 5, 12, 'wall')
    sealed = withTile(sealed, 6, 12, 'wall')
    sealed = withTile(sealed, 7, 12, 'wall')
    sealed = withTile(sealed, 13, 4, 'wall')
    const text = validateWorld(sealed).join('\n')
    expect(text).toMatch(/under layout A, walkable tile .* cannot be reached from the start/)
    expect(text).toMatch(/under layout B, .* cannot be reached from the start/)
  })

  it('flags a corridor layout that no longer connects the two halves', () => {
    // Move one tile out of the middle of the north route (layout A) and into layout B.
    // Every corridor tile is still used by some layout, so the map itself looks fine,
    // but layout A now has a gap and can no longer reach the Records Wing.
    const gap = { x: 36, y: 5 }
    const corridorLayouts = {
      A: good.map.corridorLayouts.A.filter((cell) => !(cell.x === gap.x && cell.y === gap.y)),
      B: [...good.map.corridorLayouts.B, gap],
    }
    const text = validateWorld({ ...good, map: { ...good.map, corridorLayouts } }).join('\n')
    expect(text).toMatch(/under layout A, walkable tile \(36,6\) cannot be reached from the start/)
    expect(text).toMatch(/under layout A, ledger "ledger" cannot be reached from the start/)
  })

  it('does not complain about connectivity when the map itself is malformed (it reports the simpler problem first)', () => {
    const corridorLayouts = { A: good.map.corridorLayouts.A.slice(0, -1), B: good.map.corridorLayouts.B }
    const text = validateWorld({ ...good, map: { ...good.map, corridorLayouts } }).join('\n')
    expect(text).toMatch(/never open in any layout/)
    expect(text).not.toMatch(/under layout/)
  })

  it('flags an entity that cannot be reached', () => {
    // Wall off every open neighbour of the Lost Property cabinet at (19,25). (Its east neighbour is a desk.)
    let boxedIn = withTile(good, 18, 25, 'wall')
    boxedIn = withTile(boxedIn, 19, 24, 'wall')
    boxedIn = withTile(boxedIn, 19, 26, 'wall')
    expect(validateWorld(boxedIn).join('\n')).toMatch(/lostProperty "lost-property" cannot be reached/)
  })

  it('can answer "is there a way to stand beside this?" for a given layout', () => {
    const start = AGENT_START
    const ledger = { x: 42, y: 3 }
    expect(canReachBeside(good, start, ledger, 'A', false)).toBe(true)
    expect(canReachBeside(good, start, ledger, 'B', false)).toBe(true)
    // Vault shelf V4 is only reachable once the door is open.
    const vaultShelf = { x: 43, y: 29 }
    expect(canReachBeside(good, start, vaultShelf, 'A', false)).toBe(false)
    expect(canReachBeside(good, start, vaultShelf, 'A', true)).toBe(true)
    expect(canReachBeside(good, start, vaultShelf, 'B', true)).toBe(true)
  })
})
