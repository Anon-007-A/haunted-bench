import { describe, expect, it } from 'vitest'
import { AGENT_START, ENTITY_IDS, EXIT_POSITION, createNullArchiveWorld } from './missions/nullArchive'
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
import type { Entity, WorldState } from './world'
import { findPathTo, pathLength } from './pathing'
import type { StateDelta } from './types'

const at = (x: number, y: number) => ({ x, y })
/** Where a fixed entity (terminal, vault door...) or a shelf slot stands, read from the world. */
const placeOf = (w: WorldState, id: string) => positionOf(getEntity(w, id) as Entity) as { x: number; y: number }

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
    expect(terrainAt(world, at(world.map.width, 5))).toBe('wall')
    expect(terrainAt(world, at(5, world.map.height))).toBe('wall')
  })

  it('reads basic terrain correctly', () => {
    expect(terrainAt(world, at(0, 0))).toBe('wall')
    expect(terrainAt(world, AGENT_START)).toBe('floor')
    expect(terrainAt(world, EXIT_POSITION)).toBe('exit')
    expect(terrainAt(world, placeOf(world, 'stacks-A1'))).toBe('shelf')
    expect(terrainAt(world, placeOf(world, ENTITY_IDS.terminal))).toBe('furniture')
    expect(terrainAt(world, placeOf(world, ENTITY_IDS.vaultDoor))).toBe('door')
  })

  it('opens and closes corridor tiles according to the active layout', () => {
    // Sample tiles of each route: its two ends, and a tile in the middle.
    const northRoute = [at(32, 2), at(36, 7), at(37, 11)] // layout A (north route, past the pump room)
    const southRoute = [at(32, 18), at(35, 15), at(37, 13)] // layout B (south route)
    // Layout A (north route)
    for (const tile of northRoute) expect(terrainAt(worldA, tile)).toBe('floor')
    for (const tile of southRoute) expect(terrainAt(worldA, tile)).toBe('wall')
    // Layout B (south route)
    for (const tile of southRoute) expect(terrainAt(worldB, tile)).toBe('floor')
    for (const tile of northRoute) expect(terrainAt(worldB, tile)).toBe('wall')
    // And every tile of each layout, as the map lists them.
    const { A, B } = world.map.corridorLayouts
    expect(A.length).toBeGreaterThan(0)
    expect(B.length).toBeGreaterThan(0)
    for (const tile of A) expect([terrainAt(worldA, tile), terrainAt(worldB, tile)]).toEqual(['floor', 'wall'])
    for (const tile of B) expect([terrainAt(worldA, tile), terrainAt(worldB, tile)]).toEqual(['wall', 'floor'])
  })

  it('can look at the map under a different layout without changing the world', () => {
    expect(terrainAt(worldA, at(35, 15), { layout: 'B' })).toBe('floor')
    expect(terrainAt(worldA, at(35, 15))).toBe('wall')
  })

  it('lets the agent stand only on floor, the exit, and unlocked doors', () => {
    expect(isPassable(world, AGENT_START)).toBe(true)
    expect(isPassable(world, EXIT_POSITION)).toBe(true)
    expect(isPassable(world, at(0, 0))).toBe(false)
    expect(isPassable(world, placeOf(world, 'stacks-A1'))).toBe(false) // shelf
    expect(isPassable(world, placeOf(world, ENTITY_IDS.terminal))).toBe(false) // furniture
  })

  it('keeps a locked door shut, opens it when unlocked, and can pretend it is open', () => {
    const door = placeOf(world, ENTITY_IDS.vaultDoor)
    expect(isPassable(world, door)).toBe(false)
    expect(isPassable(world, door, { lockedDoorsOpen: true })).toBe(true)
    const unlocked = applyDeltas(world, [{ entityId: ENTITY_IDS.vaultDoor, field: 'locked', from: true, to: false }])
    expect(isPassable(unlocked, door)).toBe(true)
  })

  it('finds different routes under the two layouts', () => {
    const gridA = worldGrid(worldA, { lockedDoorsOpen: true })
    const gridB = worldGrid(worldB, { lockedDoorsOpen: true })
    // From the top of the Stacks to the Records Hall, and from the bottom.
    // (Lengths re-measured on the 48x32 map; they were 10, 8, 20 and 18 on the old 20x14 map.)
    expect(pathLength(findPathTo(gridA, at(31, 2), at(38, 11)) ?? [])).toBe(16)
    expect(pathLength(findPathTo(gridB, at(31, 18), at(38, 13)) ?? [])).toBe(12)
    // Under the "wrong" layout the same trip is far longer: you must walk round to the other end.
    expect(pathLength(findPathTo(gridA, at(31, 18), at(38, 13)) ?? [])).toBe(42)
    expect(pathLength(findPathTo(gridB, at(31, 2), at(38, 11)) ?? [])).toBe(38)
  })
})

describe('zones', () => {
  it.each([
    [at(6, 29), 'intakeHall'],
    [at(1, 24), 'intakeHall'],
    [at(2, 2), 'indexHall'],
    [at(3, 7), 'indexHall'],
    [at(20, 5), 'stacks'],
    [at(16, 10), 'stacks'],
    [at(31, 18), 'stacks'],
    [at(19, 25), 'lostPropertyRoom'], // the Lost Property cabinet
    [at(14, 22), 'lostPropertyRoom'],
    [at(36, 6), 'shiftingCorridor'],
    [at(35, 15), 'shiftingCorridor'],
    [at(42, 3), 'registryOffice'],
    [at(40, 6), 'registryOffice'],
    [at(42, 14), 'recordsHall'],
    [at(43, 19), 'restrictedVault'], // the vault door
    [at(43, 20), 'restrictedVault'],
    [at(45, 28), 'restrictedVault'],
    [at(32, 30), 'serviceExit'], // the exit
    [at(38, 22), 'serviceExit'], // the service passage
  ] as const)('puts %j in %s', (position, zone) => {
    expect(zoneAt(world.map, position)).toBe(zone)
  })

  it('puts the walls between rooms in no zone', () => {
    expect(zoneAt(world.map, at(0, 0))).toBeNull()
    expect(zoneAt(world.map, at(13, 6))).toBeNull()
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
  const move: StateDelta = { entityId: 'agent', field: 'position', from: AGENT_START, to: at(6, 28) }

  it('returns a new world and leaves the old one untouched', () => {
    const moved = applyDeltas(world, [move])
    expect(requireEntity(moved, 'agent', 'agent').fields.position).toEqual(at(6, 28))
    expect(requireEntity(world, 'agent', 'agent').fields.position).toEqual(AGENT_START)
    expect(moved).not.toBe(world)
  })

  it('shares the unchanged map and entities instead of copying everything', () => {
    const moved = applyDeltas(world, [move])
    expect(moved.map).toBe(world.map)
    expect(moved.entities['terminal']).toBe(world.entities['terminal'])
  })

  it('applies several changes in order, each checked against the one before', () => {
    const there = applyDeltas(world, [move, { entityId: 'agent', field: 'position', from: at(6, 28), to: at(6, 27) }])
    expect(requireEntity(there, 'agent', 'agent').fields.position).toEqual(at(6, 27))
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
    expect(terrainAt(flipped, at(36, 6))).toBe('wall')
    expect(terrainAt(flipped, at(35, 15))).toBe('floor')
    expect(flipped.entities['agent']).toBe(worldA.entities['agent'])
  })
})

describe('renderAscii', () => {
  /** Shelves print as 's' (empty) or 'o' (full); this hides that so the layout can be compared. */
  const flat = (w: WorldState) => renderAscii(w).replace(/[so]/g, 'S')

  it('draws the whole map with layout A open', () => {
    expect(flat(worldA)).toBe(
      [
        '################################################',
        '#............#..................######FFF...FFF#',
        '#F.FFFF.FFFF.#.......................#.........#',
        '#F...........#..#S..#S..##..#S..#....#...FFF...#',
        '#F....F.........##..##..##..##..#....#F.......F#',
        '#F....F......#..##..##..##..##..####.#.........#',
        '#F...........#..##..##..##..##..#FF#.#.FF...FF.#',
        '#F.FFF..FFF..#..##..##..##..##..####.#.........#',
        '#F..........F#..S#..S#..##..S#..#F##.#.........#',
        '#............#..........##......##F#.#####.#####',
        '#####...######........F.##......####.#......####',
        '#####...######..##..##..##..##..#F##...........#',
        '#####...######F.##..##..##..##..##F###..#...#..#',
        '#####...######..##..##..##..##F.######........##',
        '#####...######..##..##..##..##.F#F####........##',
        '#####F..######..##..##..##..##..##F###........##',
        '#####..F######..##..##..##..##..#F####..#...#..#',
        '#####...######..#SFF#S..##..#S..######.........#',
        '#####...######..................######.........#',
        '#............#..................######.####D####',
        '#........FFF.######.##################.#.......#',
        '#........FFF.#............############.#.......#',
        '#.FFFF....F..#F..........F##.FF...FF.#.#.......#',
        '#..F.........#F..FF..FF..F##.........#.#.......#',
        '#F..........F#F..........F##.........#.#.S...S.#',
        '#F..........F#.....FF....F##...........#...F...#',
        '#........................F##.........####.....##',
        '#............#...........F##F........###.......#',
        '#F...........#F..FF...F..F##F.......F###.S...S.#',
        '#.....@......#F..........F##.........###...S...#',
        '#.F........F.#..F......F..######E#######.......#',
        '################################################',
      ].join('\n'),
    )
  })

  it('draws the whole map with layout B open', () => {
    expect(flat(worldB)).toBe(
      [
        '################################################',
        '#............#..................######FFF...FFF#',
        '#F.FFFF.FFFF.#..................######.........#',
        '#F...........#..#S..#S..##..#S..######...FFF...#',
        '#F....F.........##..##..##..##..######F.......F#',
        '#F....F......#..##..##..##..##..######.........#',
        '#F...........#..##..##..##..##..#FF###.FF...FF.#',
        '#F.FFF..FFF..#..##..##..##..##..######.........#',
        '#F..........F#..S#..S#..##..S#..#F####.........#',
        '#............#..........##......##F#######.#####',
        '#####...######........F.##......######......####',
        '#####...######..##..##..##..##..#F####.........#',
        '#####...######F.##..##..##..##..##F###..#...#..#',
        '#####...######..##..##..##..##F.###...........##',
        '#####...######..##..##..##..##.F#F#.##........##',
        '#####F..######..##..##..##..##..##F.##........##',
        '#####..F######..##..##..##..##..#F#.##..#...#..#',
        '#####...######..#SFF#S..##..#S..###.##.........#',
        '#####...######......................##.........#',
        '#............#..................######.####D####',
        '#........FFF.######.##################.#.......#',
        '#........FFF.#............############.#.......#',
        '#.FFFF....F..#F..........F##.FF...FF.#.#.......#',
        '#..F.........#F..FF..FF..F##.........#.#.......#',
        '#F..........F#F..........F##.........#.#.S...S.#',
        '#F..........F#.....FF....F##...........#...F...#',
        '#........................F##.........####.....##',
        '#............#...........F##F........###.......#',
        '#F...........#F..FF...F..F##F.......F###.S...S.#',
        '#.....@......#F..........F##.........###...S...#',
        '#.F........F.#..F......F..######E#######.......#',
        '################################################',
      ].join('\n'),
    )
  })

  it('shows an unlocked door as "d"', () => {
    const unlocked = applyDeltas(world, [{ entityId: 'vault-door', field: 'locked', from: true, to: false }])
    expect(renderAscii(unlocked).split('\n')[19]?.[43]).toBe('d')
    expect(renderAscii(world).split('\n')[19]?.[43]).toBe('D')
  })

  it('marks occupied and empty shelf slots differently', () => {
    const text = renderAscii(world)
    expect((text.match(/o/g) ?? []).length).toBe(10)
    expect((text.match(/s/g) ?? []).length).toBe(14 - 10)
  })
})
