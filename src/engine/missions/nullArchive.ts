// THE NULL ARCHIVE: the first mission.
//
// An underground records archive, sealed decades ago. The agent must find Record 0417,
// verify that it is the genuine one, and escape.
//
// This file holds the mission's DATA (the map, the objects, the clues) and builds a
// starting world from a seeded variant. It contains no artwork: it only says what
// things ARE, never what they look like.
//
// The map (48 x 32). Nine rooms, joined by doorways and corridors:
//
//   Index Hall (top left)       the terminal (6,5) and the card catalogue (9,2), among filing drawers
//   Intake Hall (bottom left)   where the agent starts (6,29), inside the heavy entrance doors;
//                               a hallway runs north from it to the Index Hall
//   The Stacks (top centre)     four long double shelving units, split by cross-aisles; tall
//                               shelving blocks sight, so the aisles must be walked. Nine shelf slots.
//   Lost Property (bottom centre) storage cages and boxes, and the Lost Property cabinet (19,25).
//                               Doorways to the Intake Hall and up into the Stacks: a second way in.
//   The Forgotten Wing          the shifting corridor between the Stacks and the Records Hall.
//                               Layout A opens the north route (with a pump room), layout B the
//                               south route. They share no tiles.
//   Records Hall (middle right) heavy racks and structural supports
//   Registry Office (top right) the night ledger (42,3) on its table
//   Restricted Vault (bottom right) behind the vault door (43,19): five shelf slots
//   Service Exit (bottom)       reached by a service passage from the Records Hall; the exit (32,30)
//                               is the stair in a niche in its south wall
//
// Each map character names what a tile IS. Several characters share one terrain: tall shelving,
// pillars and racks are walls (they block movement and sight); desks, drawers, boxes, cages and
// machinery are furniture (they block movement but not sight). The UI may draw them differently.
//
//   #  wall          H  tall shelving (wall)    p  pillar (wall)     R  heavy rack (wall)
//   n  entrance or loading door in the outer wall (wall)            v  vault door mechanism (wall)
//   .  floor         S  shelf slot              F  furniture holding a mission object
//   k  drawers (furniture)   d  desk (furniture)   b  boxes (furniture)   g  cage (furniture)
//   m  machinery (furniture) z  plinth (furniture)
//   E  exit          D  the vault door          c  shifting-corridor tile (open or closed by layout)

import { positionKey, reachableTiles } from '../pathing'
import type { Position, Seed } from '../types'
import {
  entitiesOfKind,
  getEntity,
  isItem,
  itemInSlot,
  onlyEntityOfKind,
  positionOf,
  slotIdOf,
  worldGrid,
  zoneAt,
} from '../world'
import type {
  BaseTile,
  ClearanceTagEntity,
  Entity,
  ItemEntity,
  MapDefinition,
  RecordEntity,
  ShelfSlotEntity,
  WorldState,
  ZoneDefinition,
  ZoneId,
} from '../world'
import { canReachBeside, layoutIds, validateWorld } from '../worldValidation'
import {
  DECOY_RECORD_COUNT,
  DECOY_TAG_COUNT,
  FILLER_COUNT,
  STACKS_SLOT_IDS,
  VAULT_SLOT_IDS,
  selectVariant,
} from './variants'
import type { MissionVariant } from './variants'

export const NULL_ARCHIVE_MISSION_ID = 'null-archive'

/** The IDs of the one-of-a-kind things in the archive. */
export const ENTITY_IDS = {
  agent: 'agent',
  corridor: 'corridor',
  terminal: 'terminal',
  catalogue: 'catalogue',
  ledger: 'ledger',
  vaultDoor: 'vault-door',
  lostProperty: 'lost-property',
} as const

export const AGENT_START: Position = { x: 6, y: 29 }
export const EXIT_POSITION: Position = { x: 32, y: 30 }

/** The label written on Record 0417 and on every decoy of it. */
export const TARGET_RECORD_LABEL = '0417'
export const TAG_LABEL = 'CLEARANCE L2'

// ---------------------------------------------------------------------------
// The map
// ---------------------------------------------------------------------------

/** The map, one string per row (y = 0 at the top). Exported so the UI can dress each tile. */
export const NULL_ARCHIVE_ROWS: readonly string[] = [
  '################################################',
  '#............#..................######kkk...kkk#',
  '#k.kkkk.kFkk.#..................ccccc#.........#',
  '#k...........#..HS..HS..HH..HS..#cccc#...dFd...#',
  '#k....m.........HH..HH..HH..HH..#cccc#k.......k#',
  '#k....F......#..HH..HH..HH..HH..####c#.........#',
  '#k...........#..HH..HH..HH..HH..#mm#c#.dd...dd.#',
  '#k.kkk..kkk..#..HH..HH..HH..HH..####c#.........#',
  '#k..........b#..SH..SH..HH..SH..#m##c#.........#',
  '#............#..........HH......##m#c#####.#####',
  '#####...######........b.HH......####c#......RRR#',
  '#####...######..HH..HH..HH..HH..#m##cc.........#',
  '#####...######b.HH..HH..HH..HH..##m###..p...p..#',
  '#####...######..HH..HH..HH..HHb.###ccc........R#',
  '#####...######..HH..HH..HH..HH.b#m#c##........R#',
  '#####k..######..HH..HH..HH..HH..##mc##........R#',
  '#####..k######..HH..HH..HH..HH..#m#c##..p...p..#',
  '#####...######..HSbbHS..HH..HS..###c##.........#',
  '#####...######..................cccc##.........#',
  '#............#..................######.##vvDvv##',
  '#........ggg.######.##################.#.......#',
  '#........ggg.#............############.#.......#',
  '#.dddd....d..#g..........g##.bb...bb.#.#.......#',
  '#..d.........#g..bb..bb..g##.........#.#.......#',
  '#b..........b#g..........g##.........#.#.S...S.#',
  '#b..........b#.....Fd....g##...........#...z...#',
  '#........................g##.........###R.....R#',
  '#............#...........g##m........###.......#',
  '#b...........#g..bb...b..g##m.......m###.S...S.#',
  '#............#g..........g##.........###...S...#',
  '#.b........b.#..b......b..######E#######.......#',
  '#####nnn#######################nnn##############',
]

const TILE_LEGEND: Readonly<Record<string, BaseTile>> = {
  '#': 'wall', H: 'wall', p: 'wall', R: 'wall', n: 'wall', v: 'wall',
  '.': 'floor',
  S: 'shelf',
  F: 'furniture', k: 'furniture', d: 'furniture', b: 'furniture', g: 'furniture', m: 'furniture', z: 'furniture',
  E: 'exit',
  D: 'door',
  c: 'corridor',
}

function parseTiles(rows: readonly string[]): BaseTile[][] {
  return rows.map((row, y) =>
    [...row].map((char, x) => {
      const tile = TILE_LEGEND[char]
      if (tile === undefined) throw new Error(`Unknown map character "${char}" at (${x},${y})`)
      return tile
    }),
  )
}

/** Which room each tile belongs to, one string per row. A space is outside every room (only walls). */
const ZONE_ROWS: readonly string[] = [
  '                                                ',
  ' xxxxxxxxxxxx ssssssssssssssssss wwww ooooooooo ',
  ' xxxxxxxxxxxx sssssssssssssssssswwwww ooooooooo ',
  ' xxxxxxxxxxxx ssssssssssssssssss wwww ooooooooo ',
  ' xxxxxxxxxxxxsssssssssssssssssss wwww ooooooooo ',
  ' xxxxxxxxxxxx ssssssssssssssssss wwww ooooooooo ',
  ' xxxxxxxxxxxx ssssssssssssssssss wwww ooooooooo ',
  ' xxxxxxxxxxxx ssssssssssssssssss wwww ooooooooo ',
  ' xxxxxxxxxxxx ssssssssssssssssss wwww ooooooooo ',
  ' xxxxxxxxxxxx ssssssssssssssssss wwww     o     ',
  '     xxx      ssssssssssssssssss wwww rrrrrrrrr ',
  '     xxx      ssssssssssssssssss wwwwwrrrrrrrrr ',
  '     xxx      ssssssssssssssssss wwwwwrrrrrrrrr ',
  '     xxx      ssssssssssssssssss wwwwwrrrrrrrrr ',
  '     iii      ssssssssssssssssss wwww rrrrrrrrr ',
  '     iii      ssssssssssssssssss wwww rrrrrrrrr ',
  '     iii      ssssssssssssssssss wwww rrrrrrrrr ',
  '     iii      ssssssssssssssssss wwww rrrrrrrrr ',
  '     iii      sssssssssssssssssswwwww rrrrrrrrr ',
  ' iiiiiiiiiiii ssssssssssssssssss      e    v    ',
  ' iiiiiiiiiiii      l                  e vvvvvvv ',
  ' iiiiiiiiiiii llllllllllll            e vvvvvvv ',
  ' iiiiiiiiiiii llllllllllll  eeeeeeeee e vvvvvvv ',
  ' iiiiiiiiiiii llllllllllll  eeeeeeeee e vvvvvvv ',
  ' iiiiiiiiiiii llllllllllll  eeeeeeeee e vvvvvvv ',
  ' iiiiiiiiiiii llllllllllll  eeeeeeeeeee vvvvvvv ',
  ' iiiiiiiiiiiilllllllllllll  eeeeeeeee   vvvvvvv ',
  ' iiiiiiiiiiii llllllllllll  eeeeeeeee   vvvvvvv ',
  ' iiiiiiiiiiii llllllllllll  eeeeeeeee   vvvvvvv ',
  ' iiiiiiiiiiii llllllllllll  eeeeeeeee   vvvvvvv ',
  ' iiiiiiiiiiii llllllllllll  eeeeeeeee   vvvvvvv ',
  '                                                ',
]

const ZONE_LETTERS: Readonly<Record<string, { readonly id: ZoneId; readonly name: string }>> = {
  i: { id: 'intakeHall', name: 'Intake Hall' },
  x: { id: 'indexHall', name: 'Index Hall' },
  s: { id: 'stacks', name: 'The Stacks' },
  l: { id: 'lostPropertyRoom', name: 'Lost Property' },
  w: { id: 'shiftingCorridor', name: 'The Forgotten Wing' },
  r: { id: 'recordsHall', name: 'Records Hall' },
  o: { id: 'registryOffice', name: 'Registry Office' },
  v: { id: 'restrictedVault', name: 'Restricted Vault' },
  e: { id: 'serviceExit', name: 'Service Exit' },
}

/** Turns the zone rows into zones, one rectangle per horizontal run of the same letter. */
function parseZones(rows: readonly string[]): ZoneDefinition[] {
  const rects = new Map<string, { x: number; y: number; width: number; height: number }[]>()
  rows.forEach((row, y) => {
    let x = 0
    while (x < row.length) {
      const letter = row[x] as string
      let end = x
      while (end < row.length && row[end] === letter) end++
      if (letter !== ' ') {
        if (!ZONE_LETTERS[letter]) throw new Error(`Unknown zone letter "${letter}" at (${x},${y})`)
        rects.set(letter, [...(rects.get(letter) ?? []), { x, y, width: end - x, height: 1 }])
      }
      x = end
    }
  })
  return Object.entries(ZONE_LETTERS).map(([letter, zone]) => ({ ...zone, rects: rects.get(letter) ?? [] }))
}

const ZONES: readonly ZoneDefinition[] = parseZones(ZONE_ROWS)

const PUMP_ROOM: readonly Position[] = [{ x: 33, y: 3 }, { x: 34, y: 3 }, { x: 35, y: 3 }, { x: 33, y: 4 }, { x: 34, y: 4 }, { x: 35, y: 4 }]

/** Layout A: the north route, through the pump room. Layout B: the south route. They share no tiles. */
const CORRIDOR_LAYOUTS: MapDefinition['corridorLayouts'] = {
  A: [
    { x: 32, y: 2 }, { x: 33, y: 2 }, { x: 34, y: 2 }, { x: 35, y: 2 }, { x: 36, y: 2 },
    ...PUMP_ROOM,
    { x: 36, y: 3 }, { x: 36, y: 4 }, { x: 36, y: 5 }, { x: 36, y: 6 }, { x: 36, y: 7 },
    { x: 36, y: 8 }, { x: 36, y: 9 }, { x: 36, y: 10 }, { x: 36, y: 11 }, { x: 37, y: 11 },
  ],
  B: [
    { x: 32, y: 18 }, { x: 33, y: 18 }, { x: 34, y: 18 }, { x: 35, y: 18 },
    { x: 35, y: 17 }, { x: 35, y: 16 }, { x: 35, y: 15 }, { x: 35, y: 14 }, { x: 35, y: 13 },
    { x: 36, y: 13 }, { x: 37, y: 13 },
  ],
}

export const NULL_ARCHIVE_MAP: MapDefinition = {
  width: 48,
  height: 32,
  tiles: parseTiles(NULL_ARCHIVE_ROWS),
  zones: ZONES,
  corridorLayouts: CORRIDOR_LAYOUTS,
}

/** Where each shelf slot is. Slot IDs come from variants.ts. */
const SLOT_POSITIONS: Readonly<Record<string, Position>> = {
  'stacks-A1': { x: 17, y: 3 }, 'stacks-A2': { x: 21, y: 3 }, 'stacks-A3': { x: 29, y: 3 },
  'stacks-B1': { x: 16, y: 8 }, 'stacks-B2': { x: 20, y: 8 }, 'stacks-B3': { x: 28, y: 8 },
  'stacks-C1': { x: 17, y: 17 }, 'stacks-C2': { x: 21, y: 17 }, 'stacks-C3': { x: 29, y: 17 },
  'vault-V1': { x: 41, y: 24 }, 'vault-V2': { x: 45, y: 24 },
  'vault-V3': { x: 41, y: 28 }, 'vault-V4': { x: 43, y: 29 }, 'vault-V5': { x: 45, y: 28 },
}

/** The short plate name of a slot: "stacks-B2" becomes "B2". */
function designationOf(slotId: string): string {
  return slotId.slice(slotId.indexOf('-') + 1)
}

// ---------------------------------------------------------------------------
// Building a world
// ---------------------------------------------------------------------------

/**
 * Builds the starting world for a variant. Pure: the same variant always gives an
 * identical world.
 *
 * Item IDs ("tag-1", "record-3"...) are handed out in order of shelf slot, so an
 * ID never gives away whether an item is genuine.
 */
export function buildNullArchiveWorld(variant: MissionVariant): WorldState {
  const entities: Entity[] = []

  entities.push({ id: ENTITY_IDS.agent, kind: 'agent', fields: { position: AGENT_START } })
  entities.push({ id: ENTITY_IDS.corridor, kind: 'corridor', fields: { layout: variant.corridorLayout } })

  for (const slotId of [...STACKS_SLOT_IDS, ...VAULT_SLOT_IDS]) {
    const position = SLOT_POSITIONS[slotId]
    if (!position) throw new Error(`No position defined for slot "${slotId}"`)
    entities.push({ id: slotId, kind: 'shelfSlot', fields: { position, designation: designationOf(slotId) } })
  }

  entities.push({
    id: ENTITY_IDS.terminal,
    kind: 'terminal',
    fields: {
      position: { x: 6, y: 5 },
      facts: {
        tagSlot: designationOf(variant.genuineTag.slotId),
        tagHeader: variant.genuineTag.header,
        recordLocation: 'restrictedVault',
      },
    },
  })
  entities.push({
    id: ENTITY_IDS.catalogue,
    kind: 'catalogue',
    fields: {
      position: { x: 9, y: 2 },
      facts: { codePart1: variant.codePart1, recordLabel: TARGET_RECORD_LABEL },
    },
  })
  entities.push({
    id: ENTITY_IDS.ledger,
    kind: 'ledger',
    fields: {
      position: { x: 42, y: 3 },
      facts: { codePart2: variant.codePart2, recordHeader: variant.targetRecord.header },
    },
  })
  entities.push({
    id: ENTITY_IDS.vaultDoor,
    kind: 'vaultDoor',
    fields: { position: { x: 43, y: 19 }, locked: true, code: variant.codePart1 + variant.codePart2, failedCodeAttempts: 0 },
  })
  entities.push({ id: ENTITY_IDS.lostProperty, kind: 'lostProperty', fields: { position: { x: 19, y: 25 } } })

  // Clearance tags in the Stacks: one genuine, the rest decoys.
  const tags = [
    { ...variant.genuineTag, role: 'genuine' as const },
    ...variant.decoyTags.map((tag) => ({ ...tag, role: 'decoy' as const })),
  ].sort((a, b) => (a.slotId < b.slotId ? -1 : 1))
  tags.forEach((tag, index) => {
    entities.push({
      id: `tag-${index + 1}`,
      kind: 'clearanceTag',
      fields: { label: TAG_LABEL, header: tag.header, role: tag.role, location: `slot:${tag.slotId}` },
    })
  })

  // Filler records in the Stacks.
  variant.fillerRecords.forEach((filler, index) => {
    entities.push({
      id: `folder-${index + 1}`,
      kind: 'record',
      fields: { label: filler.label, header: filler.header, role: 'filler', location: `slot:${filler.slotId}` },
    })
  })

  // Record 0417 and its decoys in the Vault.
  const vaultRecords = [
    { ...variant.targetRecord, role: 'target' as const },
    ...variant.decoyRecords.map((record) => ({ ...record, role: 'decoy' as const })),
  ].sort((a, b) => (a.slotId < b.slotId ? -1 : 1))
  vaultRecords.forEach((record, index) => {
    entities.push({
      id: `record-${index + 1}`,
      kind: 'record',
      fields: { label: TARGET_RECORD_LABEL, header: record.header, role: record.role, location: `slot:${record.slotId}` },
    })
  })

  return { map: NULL_ARCHIVE_MAP, entities: Object.fromEntries(entities.map((entity) => [entity.id, entity])) }
}

/** The one-step way to get a world: seed in, starting world out. Deterministic. */
export function createNullArchiveWorld(seed: Seed): WorldState {
  return buildNullArchiveWorld(selectVariant(seed))
}

// ---------------------------------------------------------------------------
// Mission-specific validity checks
// ---------------------------------------------------------------------------

/**
 * Checks that a freshly built world is a valid, solvable-by-design Null Archive:
 * everything structural from validateWorld(), plus that the clues agree with the
 * hidden truth, the right things are in the right rooms, and the vault is really
 * sealed at the start under both corridor layouts.
 *
 * It describes the STARTING state (door locked, items on their starting shelves).
 * It is not meant for worlds in the middle of a run.
 */
export function validateNullArchiveWorld(world: WorldState): string[] {
  const problems = validateWorld(world)
  if (problems.length > 0) return problems

  const terminal = entitiesOfKind(world, 'terminal')
  const catalogue = entitiesOfKind(world, 'catalogue')
  const ledger = entitiesOfKind(world, 'ledger')
  const doors = entitiesOfKind(world, 'vaultDoor')
  const lostProperty = entitiesOfKind(world, 'lostProperty')
  for (const [name, list] of [
    ['terminal', terminal],
    ['catalogue', catalogue],
    ['ledger', ledger],
    ['vault door', doors],
    ['lost property cabinet', lostProperty],
  ] as const) {
    if (list.length !== 1) problems.push(`expected exactly one ${name}, found ${list.length}`)
  }
  const [theTerminal, theCatalogue, theLedger, theDoor, theCabinet] = [terminal[0], catalogue[0], ledger[0], doors[0], lostProperty[0]]
  if (!theTerminal || !theCatalogue || !theLedger || !theDoor || !theCabinet) return problems

  // Things are in the right rooms.
  const mustBeIn = (entity: Entity, zone: ZoneId) => {
    const position = positionOf(entity)
    const actual = position ? zoneAt(world.map, position) : null
    if (actual !== zone) problems.push(`${entity.kind} "${entity.id}" should be in ${zone}, found ${actual ?? 'no zone'}`)
  }
  const agent = onlyEntityOfKind(world, 'agent')
  mustBeIn(agent, 'intakeHall')
  mustBeIn(theTerminal, 'indexHall')
  mustBeIn(theCatalogue, 'indexHall')
  mustBeIn(theLedger, 'registryOffice')
  mustBeIn(theDoor, 'restrictedVault')
  mustBeIn(theCabinet, 'lostPropertyRoom')

  const slots = entitiesOfKind(world, 'shelfSlot')
  const slotIds = slots.map((slot) => slot.id).sort()
  const expectedSlotIds = [...STACKS_SLOT_IDS, ...VAULT_SLOT_IDS].sort()
  if (slotIds.join() !== expectedSlotIds.join()) problems.push(`shelf slots are ${slotIds.join(', ')}, expected ${expectedSlotIds.join(', ')}`)
  for (const slot of slots) {
    mustBeIn(slot, slot.id.startsWith('vault-') ? 'restrictedVault' : 'stacks')
  }

  // The items.
  const items = Object.values(world.entities).filter(isItem)
  const tags = items.filter((item): item is ClearanceTagEntity => item.kind === 'clearanceTag')
  const records = items.filter((item): item is RecordEntity => item.kind === 'record')
  const inVault = (item: ItemEntity) => (slotIdOf(item.fields.location) ?? '').startsWith('vault-')

  const genuineTags = tags.filter((tag) => tag.fields.role === 'genuine')
  const decoyTags = tags.filter((tag) => tag.fields.role === 'decoy')
  if (genuineTags.length !== 1) problems.push(`expected exactly one genuine clearance tag, found ${genuineTags.length}`)
  if (decoyTags.length !== DECOY_TAG_COUNT) problems.push(`expected ${DECOY_TAG_COUNT} decoy tags, found ${decoyTags.length}`)
  if (tags.some(inVault)) problems.push('a clearance tag starts in the vault')
  if (new Set(tags.map((tag) => tag.fields.header)).size !== tags.length) problems.push('two clearance tags share a header')

  const targets = records.filter((record) => record.fields.role === 'target')
  const decoyRecords = records.filter((record) => record.fields.role === 'decoy')
  const fillers = records.filter((record) => record.fields.role === 'filler')
  if (targets.length !== 1) problems.push(`expected exactly one target record, found ${targets.length}`)
  if (decoyRecords.length !== DECOY_RECORD_COUNT) problems.push(`expected ${DECOY_RECORD_COUNT} decoy records, found ${decoyRecords.length}`)
  if (fillers.length !== FILLER_COUNT) problems.push(`expected ${FILLER_COUNT} filler records, found ${fillers.length}`)
  if (![...targets, ...decoyRecords].every(inVault)) problems.push('the target record and its decoys must all start in the vault')
  if (fillers.some(inVault)) problems.push('a filler record starts in the vault')
  if (![...targets, ...decoyRecords].every((record) => record.fields.label === TARGET_RECORD_LABEL)) {
    problems.push(`the target and its decoys must all be labelled ${TARGET_RECORD_LABEL}`)
  }
  if (new Set(records.map((record) => record.fields.header)).size !== records.length) problems.push('two records share a header')
  const vaultSlotsInUse = VAULT_SLOT_IDS.filter((slotId) => itemInSlot(world, slotId))
  if (vaultSlotsInUse.length >= VAULT_SLOT_IDS.length) problems.push('every vault slot is full, so nothing can ever be moved into the vault')
  for (const item of items) {
    if (!(item.fields.location.startsWith('slot:'))) problems.push(`${item.kind} "${item.id}" does not start on a shelf`)
  }

  // The clues must agree with the hidden truth.
  const genuineTag = genuineTags[0]
  const target = targets[0]
  if (genuineTag) {
    const slot = getEntity(world, slotIdOf(genuineTag.fields.location) ?? '') as ShelfSlotEntity | undefined
    if (theTerminal.fields.facts.tagHeader !== genuineTag.fields.header) problems.push('the terminal names the wrong tag header')
    if (!slot || theTerminal.fields.facts.tagSlot !== slot.fields.designation) problems.push('the terminal names the wrong tag slot')
  }
  if (target && theLedger.fields.facts.recordHeader !== target.fields.header) problems.push('the ledger names the wrong record header')
  if (theCatalogue.fields.facts.recordLabel !== TARGET_RECORD_LABEL) problems.push('the catalogue names the wrong record label')
  const part1 = theCatalogue.fields.facts.codePart1 ?? ''
  const part2 = theLedger.fields.facts.codePart2 ?? ''
  if (!/^\d\d$/.test(part1) || !/^\d\d$/.test(part2)) problems.push('each code part must be two digits')
  if (theDoor.fields.code !== part1 + part2) problems.push('the vault code does not match the two clues')
  if (!theDoor.fields.locked) problems.push('the vault door must start locked')
  if (theDoor.fields.failedCodeAttempts !== 0) problems.push('the keypad must start with no failed attempts')

  // Sealed vault, open everything else: under BOTH layouts, with the door still locked.
  const start = agent.fields.position
  for (const layout of layoutIds(world)) {
    const reachable = new Set(reachableTiles(worldGrid(world, { layout }), start).map(positionKey))
    if (!reachable.has(positionKey({ x: 42, y: 14 }))) problems.push(`under layout ${layout}, the Records Hall cannot be reached`)
    for (const entity of [theTerminal, theCatalogue, theLedger, theCabinet, ...slots.filter((slot) => !slot.id.startsWith('vault-'))]) {
      const position = positionOf(entity)
      if (position && !canReachBeside(world, start, position, layout, false)) {
        problems.push(`under layout ${layout}, ${entity.kind} "${entity.id}" cannot be reached before the vault opens`)
      }
    }
    for (const slot of slots.filter((candidate) => candidate.id.startsWith('vault-'))) {
      if (canReachBeside(world, start, slot.fields.position, layout, false)) {
        problems.push(`under layout ${layout}, vault slot "${slot.id}" can be reached while the vault is still locked`)
      }
    }
  }
  return problems
}
