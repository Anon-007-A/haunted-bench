import { describe, expect, it } from 'vitest'
import { AGENT_START, ENTITY_IDS, createNullArchiveWorld } from './missions/nullArchive'
import {
  applyDeltas,
  corridorLayout,
  entitiesOfKind,
  getEntity,
  isItem,
  isPassable,
  itemInSlot,
  itemTile,
  listEntities,
  onlyEntityOfKind,
  positionOf,
  renderAscii,
  requireEntity,
  slotIdOf,
  terrainAt,
  worldGrid,
  zoneAt,
} from './world'
import type { WorldState } from './world'
import { findPathTo, pathLength } from './pathing'
import type { StateDelta } from './types'

const at = (x: number, y: number) => ({ x, y })

/** A world with a chosen corridor layout, made through the normal change mechanism. */
function withLayout(world: WorldState, layout: 'A' | 'B'): WorldState {
  const current = corridorLayout(world)
  if (current === layout) return world
  return applyDeltas(world, [{ entityId: ENTITY_IDS.corridor, field: 'layout', from: current, to: layout }])
}

const world = createNullArchiveWorld(1)
const worldA = withLayout(world, 'A')
const worldB = withLayout(world, 'B')

describe('terrain and walking', () => {
  it('treats anything outside the map as wall', () => {
    expect(terrainAt(world, at(-1, 0))).toBe('wall')
    expect(terrainAt(world, at(0, -1))).toBe('wall')
    expect(terrainAt(world, at(20, 5))).toBe('wall')
    expect(terrainAt(world, at(5, 14))).toBe('wall')
  })

  it('reads basic terrain correctly', () => {
    expect(terrainAt(world, at(0, 0))).toBe('wall')
    expect(terrainAt(world, AGENT_START)).toBe('floor')
    expect(terrainAt(world, at(1, 12))).toBe('exit')
    expect(terrainAt(world, at(8, 3))).toBe('shelf')
    expect(terrainAt(world, at(2, 1))).toBe('furniture')
    expect(terrainAt(world, at(17, 9))).toBe('door')
  })

  it('opens and closes corridor tiles according to the active layout', () => {
    // Layout A (north route)
    for (const tile of [at(12, 2), at(14, 4), at(14, 7), at(15, 7)]) expect(terrainAt(worldA, tile)).toBe('floor')
    for (const tile of [at(12, 11), at(14, 9), at(14, 8), at(15, 8)]) expect(terrainAt(worldA, tile)).toBe('wall')
    // Layout B (south route)
    for (const tile of [at(12, 11), at(14, 9), at(14, 8), at(15, 8)]) expect(terrainAt(worldB, tile)).toBe('floor')
    for (const tile of [at(12, 2), at(14, 4), at(14, 7), at(15, 7)]) expect(terrainAt(worldB, tile)).toBe('wall')
  })

  it('can look at the map under a different layout without changing the world', () => {
    expect(terrainAt(worldA, at(14, 9), { layout: 'B' })).toBe('floor')
    expect(terrainAt(worldA, at(14, 9))).toBe('wall')
  })

  it('lets the agent stand only on floor, the exit, and unlocked doors', () => {
    expect(isPassable(world, AGENT_START)).toBe(true)
    expect(isPassable(world, at(1, 12))).toBe(true)
    expect(isPassable(world, at(0, 0))).toBe(false)
    expect(isPassable(world, at(8, 3))).toBe(false) // shelf
    expect(isPassable(world, at(2, 1))).toBe(false) // furniture
  })

  it('keeps a locked door shut, opens it when unlocked, and can pretend it is open', () => {
    const door = at(17, 9)
    expect(isPassable(world, door)).toBe(false)
    expect(isPassable(world, door, { lockedDoorsOpen: true })).toBe(true)
    const unlocked = applyDeltas(world, [{ entityId: ENTITY_IDS.vaultDoor, field: 'locked', from: true, to: false }])
    expect(isPassable(unlocked, door)).toBe(true)
  })

  it('finds different routes under the two layouts', () => {
    const gridA = worldGrid(worldA, { lockedDoorsOpen: true })
    const gridB = worldGrid(worldB, { lockedDoorsOpen: true })
    // From the top of the Stacks to the Records Hall, and from the bottom.
    expect(pathLength(findPathTo(gridA, at(11, 2), at(16, 7)) ?? [])).toBe(10)
    expect(pathLength(findPathTo(gridB, at(11, 11), at(16, 8)) ?? [])).toBe(8)
    // Under the "wrong" layout the same trip is far longer: you must walk round to the other end.
    expect(pathLength(findPathTo(gridA, at(11, 11), at(16, 8)) ?? [])).toBe(20)
    expect(pathLength(findPathTo(gridB, at(11, 2), at(16, 7)) ?? [])).toBe(18)
  })
})

describe('zones', () => {
  it.each([
    [at(3, 10), 'intakeHall'],
    [at(1, 12), 'intakeHall'],
    [at(2, 2), 'indexHall'],
    [at(3, 7), 'indexHall'],
    [at(9, 4), 'stacks'],
    [at(6, 4), 'stacks'],
    [at(11, 12), 'stacks'],
    [at(14, 4), 'shiftingCorridor'],
    [at(12, 11), 'shiftingCorridor'],
    [at(17, 2), 'registryOffice'],
    [at(17, 5), 'registryOffice'],
    [at(17, 7), 'recordsHall'],
    [at(17, 9), 'restrictedVault'],
    [at(17, 11), 'restrictedVault'],
  ] as const)('puts %j in %s', (position, zone) => {
    expect(zoneAt(world.map, position)).toBe(zone)
  })

  it('puts the walls between rooms in no zone', () => {
    expect(zoneAt(world.map, at(0, 0))).toBeNull()
    expect(zoneAt(world.map, at(6, 8))).toBeNull()
  })
})

describe('finding entities', () => {
  it('lists entities in a fixed, sorted order', () => {
    const ids = listEntities(world).map((entity) => entity.id)
    expect(ids).toEqual([...ids].sort())
  })

  it('looks up by id and kind', () => {
    expect(getEntity(world, 'agent')?.kind).toBe('agent')
    expect(getEntity(world, 'nope')).toBeUndefined()
    expect(getEntity(world, 'toString')).toBeUndefined() // not fooled by inherited object properties
    expect(requireEntity(world, 'agent', 'agent').fields.position).toEqual(AGENT_START)
    expect(() => requireEntity(world, 'nope', 'agent')).toThrow(/No entity/)
    expect(() => requireEntity(world, 'agent', 'terminal')).toThrow(/expected a terminal/)
  })

  it('finds the one-of-a-kind entities', () => {
    expect(onlyEntityOfKind(world, 'vaultDoor').id).toBe(ENTITY_IDS.vaultDoor)
    expect(() => onlyEntityOfKind(world, 'shelfSlot')).toThrow(/exactly one/)
  })

  it('knows which entities are items and where they are', () => {
    const items = listEntities(world).filter(isItem)
    expect(items.length).toBe(4 + 2 + 4) // tags, fillers, vault records
    expect(positionOf(requireEntity(world, 'agent', 'agent'))).toEqual(AGENT_START)
    expect(positionOf(items[0]!)).toBeUndefined() // items have no position of their own
  })

  it('maps items to slots and to the shelf tile that holds them', () => {
    for (const item of listEntities(world).filter(isItem)) {
      const slotId = slotIdOf(item.fields.location)
      expect(slotId).toBeDefined()
      expect(itemInSlot(world, slotId as string)?.id).toBe(item.id)
      const tile = itemTile(world, item)
      expect(tile && terrainAt(world, tile)).toBe('shelf')
    }
    expect(slotIdOf('held')).toBeUndefined()
    expect(slotIdOf('lostProperty')).toBeUndefined()
    expect(slotIdOf('slot:stacks-A1')).toBe('stacks-A1')
  })

  it('has no item for an empty slot', () => {
    const emptyVaultSlots = entitiesOfKind(world, 'shelfSlot').filter((slot) => slot.id.startsWith('vault-') && !itemInSlot(world, slot.id))
    expect(emptyVaultSlots).toHaveLength(1)
  })
})

describe('applyDeltas', () => {
  const move: StateDelta = { entityId: 'agent', field: 'position', from: AGENT_START, to: at(3, 9) }

  it('returns a new world and leaves the old one untouched', () => {
    const moved = applyDeltas(world, [move])
    expect(requireEntity(moved, 'agent', 'agent').fields.position).toEqual(at(3, 9))
    expect(requireEntity(world, 'agent', 'agent').fields.position).toEqual(AGENT_START)
    expect(moved).not.toBe(world)
  })

  it('shares the unchanged map and entities instead of copying everything', () => {
    const moved = applyDeltas(world, [move])
    expect(moved.map).toBe(world.map)
    expect(moved.entities['terminal']).toBe(world.entities['terminal'])
  })

  it('applies several changes in order, each checked against the one before', () => {
    const there = applyDeltas(world, [move, { entityId: 'agent', field: 'position', from: at(3, 9), to: at(3, 8) }])
    expect(requireEntity(there, 'agent', 'agent').fields.position).toEqual(at(3, 8))
    expect(() => applyDeltas(world, [move, move])).toThrow(/expected/)
  })

  it('can be undone by applying the reverse change', () => {
    const moved = applyDeltas(world, [move])
    const back = applyDeltas(moved, [{ ...move, from: move.to, to: move.from }])
    expect(back).toEqual(world)
  })

  it('refuses a change whose "from" does not match the world', () => {
    expect(() => applyDeltas(world, [{ ...move, from: at(9, 9) }])).toThrow(/expected .* but found/)
  })

  it('refuses unknown entities and unknown fields', () => {
    expect(() => applyDeltas(world, [{ ...move, entityId: 'ghost-agent' }])).toThrow(/unknown entity/)
    expect(() => applyDeltas(world, [{ ...move, field: 'mood' }])).toThrow(/no field "mood"/)
    expect(() => applyDeltas(world, [{ ...move, entityId: 'toString' }])).toThrow(/unknown entity/)
  })

  it('refuses a change that would turn one kind of value into another', () => {
    expect(() => applyDeltas(world, [{ entityId: 'vault-door', field: 'locked', from: true, to: 'no' }])).toThrow(/turn a boolean into a string/)
  })

  it('rewrites a label without touching the header (this is what the Relabel rule will do)', () => {
    const record = listEntities(world).find((e) => e.kind === 'record' && e.fields.role === 'target')
    if (record?.kind !== 'record') throw new Error('no target record')
    const relabelled = applyDeltas(world, [{ entityId: record.id, field: 'label', from: record.fields.label, to: '0471' }])
    const after = requireEntity(relabelled, record.id, 'record')
    expect(after.fields.label).toBe('0471')
    expect(after.fields.header).toBe(record.fields.header)
    expect(after.fields.role).toBe('target')
  })

  it('moves an item to another slot (this is what the Shelf Shuffle rule will do)', () => {
    const tag = listEntities(world).find((e) => e.kind === 'clearanceTag')
    if (tag?.kind !== 'clearanceTag') throw new Error('no tag')
    const empty = entitiesOfKind(world, 'shelfSlot').find((slot) => slot.id.startsWith('stacks-') && !itemInSlot(world, slot.id))
    if (!empty) throw new Error('no empty slot')
    const moved = applyDeltas(world, [{ entityId: tag.id, field: 'location', from: tag.fields.location, to: `slot:${empty.id}` }])
    expect(itemInSlot(moved, empty.id)?.id).toBe(tag.id)
  })

  it('switching the corridor layout changes the terrain, and nothing else', () => {
    const flipped = withLayout(worldA, 'B')
    expect(corridorLayout(flipped)).toBe('B')
    expect(terrainAt(flipped, at(14, 4))).toBe('wall')
    expect(terrainAt(flipped, at(14, 9))).toBe('floor')
    expect(flipped.entities['agent']).toBe(worldA.entities['agent'])
  })
})

describe('renderAscii', () => {
  /** Shelves print as 's' (empty) or 'o' (full); this hides that so the layout can be compared. */
  const flat = (w: WorldState) => renderAscii(w).replace(/[so]/g, 'S')

  it('draws the whole map with layout A open', () => {
    expect(flat(worldA)).toBe(
      [
        '####################',
        '#.F.F.#.....####.F.#',
        '#.....#........#...#',
        '#.....#.SSS.##.#...#',
        '#...........##.#...#',
        '#.....#.....##.##.##',
        '#.....#.SSS.##.#...#',
        '###.###.....##.....#',
        '#.....#.....####...#',
        '#.....#.SSS.#####D##',
        '#..@..#.....####S.S#',
        '#.....#.....####...#',
        '#E....#....F####SSS#',
        '####################',
      ].join('\n'),
    )
  })

  it('draws the whole map with layout B open', () => {
    expect(flat(worldB)).toBe(
      [
        '####################',
        '#.F.F.#.....####.F.#',
        '#.....#.....####...#',
        '#.....#.SSS.####...#',
        '#...........####...#',
        '#.....#.....#####.##',
        '#.....#.SSS.####...#',
        '###.###.....####...#',
        '#.....#.....##.....#',
        '#.....#.SSS.##.##D##',
        '#..@..#.....##.#S.S#',
        '#.....#........#...#',
        '#E....#....F####SSS#',
        '####################',
      ].join('\n'),
    )
  })

  it('shows an unlocked door as "d"', () => {
    const unlocked = applyDeltas(world, [{ entityId: 'vault-door', field: 'locked', from: true, to: false }])
    expect(renderAscii(unlocked).split('\n')[9]?.[17]).toBe('d')
    expect(renderAscii(world).split('\n')[9]?.[17]).toBe('D')
  })

  it('marks occupied and empty shelf slots differently', () => {
    const text = renderAscii(world)
    expect((text.match(/o/g) ?? []).length).toBe(10)
    expect((text.match(/s/g) ?? []).length).toBe(14 - 10)
  })
})
