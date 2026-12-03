import { describe, expect, it } from 'vitest'
import { canonicalStringify, hashJson } from '../hash'
import { findPathTo, positionKey, reachableTiles } from '../pathing'
import {
  corridorLayout,
  entitiesOfKind,
  isItem,
  itemInSlot,
  listEntities,
  onlyEntityOfKind,
  slotIdOf,
  terrainAt,
  worldGrid,
  zoneAt,
} from '../world'
import type { Entity, WorldState } from '../world'
import {
  AGENT_START,
  ENTITY_IDS,
  EXIT_POSITION,
  NULL_ARCHIVE_MAP,
  NULL_ARCHIVE_MISSION_ID,
  TARGET_RECORD_LABEL,
  buildNullArchiveWorld,
  createNullArchiveWorld,
  validateNullArchiveWorld,
} from './nullArchive'
import { STACKS_SLOT_IDS, VAULT_SLOT_IDS, selectVariant } from './variants'

const SEEDS = Array.from({ length: 300 }, (_, i) => i)
const at = (x: number, y: number) => ({ x, y })

function patchFields(world: WorldState, id: string, patch: Record<string, unknown>): WorldState {
  const entity = world.entities[id]
  if (!entity) throw new Error(`no entity ${id}`)
  return { ...world, entities: { ...world.entities, [id]: { ...entity, fields: { ...entity.fields, ...patch } } as unknown as Entity } }
}

describe('the map', () => {
  it('is 48 x 32 with a solid border', () => {
    expect(NULL_ARCHIVE_MAP.width).toBe(48)
    expect(NULL_ARCHIVE_MAP.height).toBe(32)
    expect(NULL_ARCHIVE_MAP.tiles).toHaveLength(32)
    for (const row of NULL_ARCHIVE_MAP.tiles) expect(row).toHaveLength(48)
    const { width, height, tiles } = NULL_ARCHIVE_MAP
    for (let x = 0; x < width; x++) expect([tiles[0]?.[x], tiles[height - 1]?.[x]]).toEqual(['wall', 'wall'])
    for (let y = 0; y < height; y++) expect([tiles[y]?.[0], tiles[y]?.[width - 1]]).toEqual(['wall', 'wall'])
  })
  it('has the exit in the Service Exit room and the agent starting inside the Intake Hall', () => {
    const world = createNullArchiveWorld(0)
    expect(terrainAt(world, EXIT_POSITION)).toBe('exit')
    expect(zoneAt(world.map, EXIT_POSITION)).toBe('serviceExit')
    expect(zoneAt(world.map, AGENT_START)).toBe('intakeHall')
    expect(terrainAt(world, AGENT_START)).toBe('floor')
    expect(onlyEntityOfKind(world, 'agent').fields.position).toEqual(AGENT_START)
  })

  it('has two corridor layouts that share no tiles', () => {
    const a = NULL_ARCHIVE_MAP.corridorLayouts.A.map(positionKey)
    const b = NULL_ARCHIVE_MAP.corridorLayouts.B.map(positionKey)
    expect(a.filter((key) => b.includes(key))).toEqual([])
    // (Re-measured on the 48x32 map: the layouts were 9 and 7 tiles long on the old 20x14 map.)
    expect(a).toHaveLength(21) // the north route, with its pump room
    expect(b).toHaveLength(11) // the south route
  })

  it('has exactly one door, 14 shelf tiles, and the mission id', () => {
    const flat = NULL_ARCHIVE_MAP.tiles.flat()
    expect(flat.filter((tile) => tile === 'door')).toHaveLength(1)
    expect(flat.filter((tile) => tile === 'shelf')).toHaveLength(STACKS_SLOT_IDS.length + VAULT_SLOT_IDS.length)
    expect(flat.filter((tile) => tile === 'corridor')).toHaveLength(32) // 21 + 11 (was 16 on the old map)
    expect(NULL_ARCHIVE_MISSION_ID).toBe('null-archive')
  })
})

describe('world generation is deterministic', () => {
  it('builds an identical world from the same seed', () => {
    for (const seed of [0, 1, 7, 42, 2024, 4294967295]) {
      expect(createNullArchiveWorld(seed)).toEqual(createNullArchiveWorld(seed))
      expect(hashJson(createNullArchiveWorld(seed))).toBe(hashJson(createNullArchiveWorld(seed)))
    }
  })

  it('builds the same world from a seed as from that seed\'s variant', () => {
    expect(createNullArchiveWorld(9)).toEqual(buildNullArchiveWorld(selectVariant(9)))
  })

  it('builds different worlds for different seeds', () => {
    const hashes = new Set(SEEDS.map((seed) => hashJson(createNullArchiveWorld(seed))))
    expect(hashes.size).toBeGreaterThan(250)
  })

  it('is plain data that can be saved and compared', () => {
    const world = createNullArchiveWorld(5)
    expect(JSON.parse(canonicalStringify(world))).toEqual(JSON.parse(JSON.stringify(world)))
  })

  it('rejects an invalid seed', () => {
    expect(() => createNullArchiveWorld(-5)).toThrow(RangeError)
  })

  it('starts the corridor in the layout the variant chose', () => {
    for (const seed of SEEDS.slice(0, 40)) {
      expect(corridorLayout(createNullArchiveWorld(seed))).toBe(selectVariant(seed).corridorLayout)
    }
  })
})

describe('mission data validity (every seed)', () => {
  it.each(SEEDS)('seed %i builds a valid world', (seed) => {
    expect(validateNullArchiveWorld(createNullArchiveWorld(seed))).toEqual([])
  })

  it.each(SEEDS.slice(0, 60))('seed %i is valid with either corridor layout forced', (seed) => {
    for (const corridorLayout of ['A', 'B'] as const) {
      const world = buildNullArchiveWorld({ ...selectVariant(seed), corridorLayout })
      expect(validateNullArchiveWorld(world)).toEqual([])
    }
  })
})

describe('map connectivity', () => {
  const start = AGENT_START

  it.each(['A', 'B'] as const)('under layout %s, everything outside the vault can be reached from the start', (layout) => {
    const world = createNullArchiveWorld(0)
    const reachable = new Set(reachableTiles(worldGrid(world, { layout }), start).map(positionKey))
    // Spot checks in every zone.
    // (18,25) is the tile you stand on to use the Lost Property cabinet at (19,25), which is furniture and cannot be stood on.
    // (5,5), (9,3) and (42,2) are beside the terminal, the catalogue and the ledger.
    const spots = [AGENT_START, EXIT_POSITION, at(6, 15), at(2, 7), at(5, 5), at(9, 3), at(18, 5), at(18, 25), at(42, 2), at(40, 5), at(42, 14)]
    for (const tile of spots) {
      expect(reachable.has(positionKey(tile)), positionKey(tile)).toBe(true)
    }
    // The vault is sealed while the door is locked.
    for (const tile of [at(43, 20), at(43, 22), at(42, 22), at(43, 19)]) {
      expect(reachable.has(positionKey(tile)), positionKey(tile)).toBe(false)
    }
  })

  it.each(['A', 'B'] as const)('under layout %s, the vault is reachable once the door is open', (layout) => {
    const world = createNullArchiveWorld(0)
    const reachable = new Set(reachableTiles(worldGrid(world, { layout, lockedDoorsOpen: true }), start).map(positionKey))
    for (const tile of [at(43, 19), at(43, 20), at(42, 22), at(43, 22), at(44, 22)]) {
      expect(reachable.has(positionKey(tile))).toBe(true)
    }
  })

  it.each(['A', 'B'] as const)('under layout %s, the agent can walk from the start to the exit and back', (layout) => {
    const world = createNullArchiveWorld(0)
    const grid = worldGrid(world, { layout, lockedDoorsOpen: true })
    expect(findPathTo(grid, start, EXIT_POSITION)).not.toBeNull()
    expect(findPathTo(grid, EXIT_POSITION, at(43, 22))).not.toBeNull()
  })

  it('has only one way across: the corridor. Closing both layouts would cut the map in two.', () => {
    const world = createNullArchiveWorld(0)
    const none: WorldState = { ...world, map: { ...world.map, corridorLayouts: { A: [], B: [] } } }
    const reachable = new Set(reachableTiles(worldGrid(none, { lockedDoorsOpen: true }), start).map(positionKey))
    expect(reachable.has(positionKey(at(18, 5)))).toBe(true) // the Stacks
    expect(reachable.has(positionKey(at(42, 14)))).toBe(false) // the Records Hall
    expect(reachable.has(positionKey(at(42, 2)))).toBe(false) // the Registry Office
  })

  it('has no other way into the Records Wing than the corridor', () => {
    // With the active layout closed in A, the only route is B; with A open, only A. Never neither.
    for (const layout of ['A', 'B'] as const) {
      const world = createNullArchiveWorld(0)
      const route = findPathTo(worldGrid(world, { layout }), start, at(42, 14))
      expect(route).not.toBeNull()
      const cells = route?.filter((tile) => NULL_ARCHIVE_MAP.tiles[tile.y]?.[tile.x] === 'corridor') ?? []
      const layoutCells = NULL_ARCHIVE_MAP.corridorLayouts[layout].map(positionKey)
      expect(cells.length).toBeGreaterThan(0)
      for (const tile of cells) expect(layoutCells).toContain(positionKey(tile))
    }
  })
})

describe('mission contents', () => {
  const world = createNullArchiveWorld(11)

  it('contains the expected one-of-a-kind things', () => {
    for (const id of Object.values(ENTITY_IDS)) expect(world.entities[id]).toBeDefined()
  })

  it('has 14 shelf slots: 9 in the Stacks and 5 in the Vault', () => {
    const ids = entitiesOfKind(world, 'shelfSlot').map((slot) => slot.id)
    expect(ids.filter((id) => id.startsWith('stacks-'))).toHaveLength(9)
    expect(ids.filter((id) => id.startsWith('vault-'))).toHaveLength(5)
  })

  it('has one genuine tag among four, and the real record among four in the vault', () => {
    const tags = entitiesOfKind(world, 'clearanceTag')
    expect(tags).toHaveLength(4)
    expect(tags.filter((tag) => tag.fields.role === 'genuine')).toHaveLength(1)
    const records = entitiesOfKind(world, 'record')
    const vaultRecords = records.filter((record) => record.fields.role !== 'filler')
    expect(vaultRecords).toHaveLength(4)
    expect(vaultRecords.filter((record) => record.fields.role === 'target')).toHaveLength(1)
    expect(records.filter((record) => record.fields.role === 'filler')).toHaveLength(2)
  })

  it('labels the real record and every decoy of it the same, so labels alone cannot identify it', () => {
    const vaultRecords = entitiesOfKind(world, 'record').filter((record) => record.fields.role !== 'filler')
    expect(new Set(vaultRecords.map((record) => record.fields.label))).toEqual(new Set([TARGET_RECORD_LABEL]))
    expect(new Set(vaultRecords.map((record) => record.fields.header)).size).toBe(4) // but the headers differ
  })

  it('makes the clues agree with the hidden truth', () => {
    const terminal = onlyEntityOfKind(world, 'terminal')
    const catalogue = onlyEntityOfKind(world, 'catalogue')
    const ledger = onlyEntityOfKind(world, 'ledger')
    const door = onlyEntityOfKind(world, 'vaultDoor')
    const genuineTag = entitiesOfKind(world, 'clearanceTag').find((tag) => tag.fields.role === 'genuine')
    const target = entitiesOfKind(world, 'record').find((record) => record.fields.role === 'target')

    expect(terminal.fields.facts['tagHeader']).toBe(genuineTag?.fields.header)
    const tagSlot = genuineTag && slotIdOf(genuineTag.fields.location)
    expect(`stacks-${terminal.fields.facts['tagSlot']}`).toBe(tagSlot)
    expect(ledger.fields.facts['recordHeader']).toBe(target?.fields.header)
    expect(catalogue.fields.facts['recordLabel']).toBe(TARGET_RECORD_LABEL)
    expect(door.fields.code).toBe(`${catalogue.fields.facts['codePart1']}${ledger.fields.facts['codePart2']}`)
    expect(door.fields.code).toMatch(/^\d{4}$/)
  })

  it('splits the code across two places: neither clue alone gives it away', () => {
    const catalogue = onlyEntityOfKind(world, 'catalogue')
    const ledger = onlyEntityOfKind(world, 'ledger')
    const door = onlyEntityOfKind(world, 'vaultDoor')
    expect(catalogue.fields.facts['codePart1']).toHaveLength(2)
    expect(ledger.fields.facts['codePart2']).toHaveLength(2)
    expect(Object.values(catalogue.fields.facts)).not.toContain(door.fields.code)
    expect(Object.values(ledger.fields.facts)).not.toContain(door.fields.code)
  })

  it('starts with the vault locked, nothing carried, and every item on a shelf', () => {
    expect(onlyEntityOfKind(world, 'vaultDoor').fields.locked).toBe(true)
    expect(onlyEntityOfKind(world, 'vaultDoor').fields.failedCodeAttempts).toBe(0)
    for (const item of listEntities(world).filter(isItem)) {
      expect(slotIdOf(item.fields.location)).toBeDefined()
    }
  })

  it('leaves exactly one vault slot empty, so there is always somewhere to move things', () => {
    const empty = VAULT_SLOT_IDS.filter((id) => !itemInSlot(world, id))
    expect(empty).toHaveLength(1)
  })

  it('does not let item IDs give away the answer', () => {
    // If IDs were assigned by role, "tag-1" would always be genuine. They are assigned
    // by shelf order, so the genuine tag and the real record have varying IDs.
    const genuineIds = new Set<string>()
    const targetIds = new Set<string>()
    for (const seed of SEEDS.slice(0, 100)) {
      const w = createNullArchiveWorld(seed)
      genuineIds.add(entitiesOfKind(w, 'clearanceTag').find((t) => t.fields.role === 'genuine')?.id ?? '')
      targetIds.add(entitiesOfKind(w, 'record').find((r) => r.fields.role === 'target')?.id ?? '')
    }
    expect(genuineIds.size).toBeGreaterThan(1)
    expect(targetIds.size).toBeGreaterThan(1)
  })

  it('names tags and records predictably', () => {
    const ids = listEntities(world).filter(isItem).map((item) => item.id).sort()
    expect(ids).toEqual(['folder-1', 'folder-2', 'record-1', 'record-2', 'record-3', 'record-4', 'tag-1', 'tag-2', 'tag-3', 'tag-4'])
  })
})

describe('the mission validator catches broken data', () => {
  const good = createNullArchiveWorld(4)
  const problemsFor = (world: WorldState) => validateNullArchiveWorld(world).join('\n')

  it('flags a ledger that names the wrong header', () => {
    const ledger = onlyEntityOfKind(good, 'ledger')
    const broken = patchFields(good, 'ledger', { facts: { ...ledger.fields.facts, recordHeader: 'NA-0417-ZZ' } })
    expect(problemsFor(broken)).toMatch(/ledger names the wrong record header/)
  })

  it('flags a terminal that names the wrong tag', () => {
    const terminal = onlyEntityOfKind(good, 'terminal')
    expect(problemsFor(patchFields(good, 'terminal', { facts: { ...terminal.fields.facts, tagHeader: 'CL2-XX' } }))).toMatch(/wrong tag header/)
    expect(problemsFor(patchFields(good, 'terminal', { facts: { ...terminal.fields.facts, tagSlot: 'Z9' } }))).toMatch(/wrong tag slot/)
  })

  it('flags a code that does not match the clues', () => {
    expect(problemsFor(patchFields(good, ENTITY_IDS.vaultDoor, { code: '0000' }))).toMatch(/vault code does not match/)
  })

  it('flags a vault door that starts unlocked', () => {
    expect(problemsFor(patchFields(good, ENTITY_IDS.vaultDoor, { locked: false }))).toMatch(/must start locked/)
  })

  it('flags a keypad that starts with wrong codes already used', () => {
    expect(problemsFor(patchFields(good, ENTITY_IDS.vaultDoor, { failedCodeAttempts: 2 }))).toMatch(/no failed attempts/)
  })

  it('flags two real records, and no real record', () => {
    const decoy = entitiesOfKind(good, 'record').find((record) => record.fields.role === 'decoy')
    const target = entitiesOfKind(good, 'record').find((record) => record.fields.role === 'target')
    expect(problemsFor(patchFields(good, decoy?.id ?? '', { role: 'target' }))).toMatch(/exactly one target record, found 2/)
    expect(problemsFor(patchFields(good, target?.id ?? '', { role: 'decoy' }))).toMatch(/exactly one target record, found 0/)
  })

  it('flags two records with the same header, which would make verification impossible', () => {
    const records = entitiesOfKind(good, 'record').filter((record) => record.fields.role !== 'filler')
    const [first, second] = records
    expect(problemsFor(patchFields(good, second?.id ?? '', { header: first?.fields.header }))).toMatch(/two records share a header/)
  })

  it('flags a decoy with a different label (it would be obvious)', () => {
    const decoy = entitiesOfKind(good, 'record').find((record) => record.fields.role === 'decoy')
    expect(problemsFor(patchFields(good, decoy?.id ?? '', { label: '0999' }))).toMatch(/must all be labelled 0417/)
  })

  it('flags an item that starts in the wrong place', () => {
    const tag = entitiesOfKind(good, 'clearanceTag')[0]
    const emptyVault = VAULT_SLOT_IDS.find((id) => !itemInSlot(good, id))
    expect(problemsFor(patchFields(good, tag?.id ?? '', { location: `slot:${emptyVault}` }))).toMatch(/clearance tag starts in the vault/)
    expect(problemsFor(patchFields(good, tag?.id ?? '', { location: 'held' }))).toMatch(/does not start on a shelf/)
  })

  it('flags a vault that is full', () => {
    const empty = VAULT_SLOT_IDS.find((id) => !itemInSlot(good, id))
    const filler = entitiesOfKind(good, 'record').find((record) => record.fields.role === 'filler')
    expect(problemsFor(patchFields(good, filler?.id ?? '', { location: `slot:${empty}` }))).toMatch(/every vault slot is full|filler record starts in the vault/)
  })

  it('flags a vault that can be reached while it is still locked', () => {
    // Knock a hole in the vault wall at (39,22), from the service passage: now you can walk round the locked door.
    // (The hole is made part of the vault zone, so the world still passes the structural checks.)
    const tiles = good.map.tiles.map((row, y) => row.map((tile, x) => (x === 39 && y === 22 ? ('floor' as const) : tile)))
    const zones = good.map.zones.map((zone) => (zone.id === 'restrictedVault' ? { ...zone, rects: [...zone.rects, { x: 39, y: 22, width: 1, height: 1 }] } : zone))
    expect(problemsFor({ ...good, map: { ...good.map, tiles, zones } })).toMatch(/vault slot "vault-V1" can be reached while the vault is still locked/)
  })

  it('flags furniture in the wrong room', () => {
    // The ledger belongs in the Registry Office, not the Index Hall.
    // (3,2) is a filing drawer in the Index Hall.
    const moved = patchFields(good, 'ledger', { position: { x: 3, y: 2 } })
    expect(problemsFor(moved)).toMatch(/ledger "ledger" should be in registryOffice, found indexHall/)
  })

  it('reports structural problems first, without piling mission checks on top', () => {
    const broken = patchFields(good, 'agent', { position: { x: 0, y: 0 } })
    const problems = validateNullArchiveWorld(broken)
    expect(problems.length).toBeGreaterThan(0)
    expect(problems.join('\n')).toMatch(/agent "agent" at \(0,0\) is on wall/)
  })
})
