import { describe, expect, it } from 'vitest'
import {
  AGENT_START,
  ENTITY_IDS,
  EXIT_POSITION,
  NULL_ARCHIVE_MAP,
  NULL_ARCHIVE_ROWS,
  createNullArchiveWorld,
  getEntity,
  hashJson,
  positionOf,
  renderAscii,
} from '../engine'
import type { CorridorLayoutId, WorldState } from '../engine'
import { buildMapModel, countFilledSlots, worldWithLayout } from './mapModel'
import type { CellModel } from './mapModel'

const cellAt = (cells: readonly CellModel[], x: number, y: number): CellModel => {
  const cell = cells.find((candidate) => candidate.x === x && candidate.y === y)
  if (!cell) throw new Error(`no cell at (${x},${y})`)
  return cell
}

const { width: MAP_W, height: MAP_H } = NULL_ARCHIVE_MAP
const AREA = MAP_W * MAP_H
const OPEN_A = NULL_ARCHIVE_MAP.corridorLayouts.A.length
const OPEN_B = NULL_ARCHIVE_MAP.corridorLayouts.B.length
// Furniture characters in the map rows (F holds a mission object; the rest are drawers, desks, boxes...).
const FURNITURE_COUNT = NULL_ARCHIVE_ROWS.join('').replace(/[^Fkdbgmz]/g, '').length
const SEEDS = Array.from({ length: 40 }, (_, i) => i)
const count = (cells: readonly CellModel[], test: (cell: CellModel) => boolean) => cells.filter(test).length

describe('buildMapModel: the whole map is present', () => {
  const world = createNullArchiveWorld(42)
  const model = buildMapModel(world)

  it('covers every tile of the 48 x 32 map, row by row', () => {
    expect(model.width).toBe(MAP_W)
    expect(model.height).toBe(MAP_H)
    expect([MAP_W, MAP_H]).toEqual([48, 32])
    expect(model.cells).toHaveLength(AREA)
    model.cells.forEach((cell, index) => {
      expect(cell.x).toBe(index % MAP_W)
      expect(cell.y).toBe(Math.floor(index / MAP_W))
    })
    expect(new Set(model.cells.map((cell) => cell.key)).size).toBe(AREA)
  })

  it('shows each kind of tile the right number of times', () => {
    expect(count(model.cells, (c) => c.kind === 'shelf')).toBe(14)
    expect(count(model.cells, (c) => c.kind === 'door')).toBe(1)
    expect(count(model.cells, (c) => c.kind === 'exit')).toBe(1)
    expect(count(model.cells, (c) => c.kind === 'furniture')).toBe(FURNITURE_COUNT)
    // Corridor tiles in total (layout A and B share none), split between "open now" and "closed now".
    expect(count(model.cells, (c) => c.kind === 'corridorOpen' || c.kind === 'corridorClosed')).toBe(OPEN_A + OPEN_B)
  })

  it('marks the agent start exactly once, on the start tile', () => {
    const agents = model.cells.filter((cell) => cell.marker === 'agent')
    expect(agents).toHaveLength(1)
    expect(agents[0]).toMatchObject({ x: AGENT_START.x, y: AGENT_START.y, kind: 'floor' })
  })

  it('marks the terminal, catalogue, ledger, lost property, vault door and exit where the engine put them', () => {
    const at = (id: string) => {
      const entity = getEntity(world, id)
      const position = entity && positionOf(entity)
      if (!position) throw new Error(`${id} has no position`)
      return cellAt(model.cells, position.x, position.y)
    }
    expect(at(ENTITY_IDS.terminal).marker).toBe('terminal')
    expect(at(ENTITY_IDS.catalogue).marker).toBe('catalogue')
    expect(at(ENTITY_IDS.ledger).marker).toBe('ledger')
    expect(at(ENTITY_IDS.lostProperty).marker).toBe('lostProperty')
    expect(at(ENTITY_IDS.vaultDoor)).toMatchObject({ kind: 'door', marker: 'vaultDoorLocked' })
    expect(cellAt(model.cells, EXIT_POSITION.x, EXIT_POSITION.y)).toMatchObject({ kind: 'exit', marker: 'exit' })
    // The positions the engine header documents for the 48 x 32 map.
    expect(cellAt(model.cells, 6, 5).marker).toBe('terminal')
    expect(cellAt(model.cells, 9, 2).marker).toBe('catalogue')
    expect(cellAt(model.cells, 42, 3).marker).toBe('ledger')
    expect(cellAt(model.cells, 19, 25).marker).toBe('lostProperty')
    expect(cellAt(model.cells, 43, 19)).toMatchObject({ kind: 'door', marker: 'vaultDoorLocked' })
    expect(cellAt(model.cells, 32, 30)).toMatchObject({ kind: 'exit', marker: 'exit' })
  })

  it('shows 14 shelf slots with plate names, 10 of them holding something', () => {
    const slots = model.cells.filter((cell) => cell.slot)
    expect(slots).toHaveLength(14)
    expect(slots.every((cell) => cell.kind === 'shelf')).toBe(true)
    expect(slots.map((cell) => cell.slot?.designation).sort()).toEqual(
      ['A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'C1', 'C2', 'C3', 'V1', 'V2', 'V3', 'V4', 'V5'],
    )
    const items = slots.flatMap((cell) => (cell.slot?.item ? [cell.slot.item] : []))
    expect(items).toHaveLength(10)
    expect(items.filter((item) => item.type === 'clearanceTag')).toHaveLength(4)
    expect(items.filter((item) => item.type === 'record')).toHaveLength(6)
    expect(countFilledSlots(world)).toBe(10)
  })

  it('gives every walkable or special tile a zone (only plain walls may have none)', () => {
    for (const cell of model.cells) {
      if (cell.kind !== 'wall') expect(cell.zone, `(${cell.x},${cell.y})`).not.toBeNull()
    }
    const zones = new Set(model.cells.map((cell) => cell.zone).filter(Boolean))
    expect(zones).toEqual(
      new Set(NULL_ARCHIVE_MAP.zones.map((zone) => zone.id)),
    )
  })

  it('writes a tooltip for every tile', () => {
    for (const cell of model.cells) expect(cell.description).toMatch(/^\(\d+,\d+\) /)
    expect(cellAt(model.cells, 43, 19).description).toContain('vault door (locked)')
    expect(cellAt(model.cells, 17, 3).description).toContain('shelf slot A1')
  })
})

describe('buildMapModel agrees with the engine on what each tile is', () => {
  it.each(SEEDS)('seed %i matches the engine\'s own text rendering', (seed) => {
    const world = createNullArchiveWorld(seed)
    const model = buildMapModel(world)
    const rows = renderAscii(world).split('\n')
    for (const cell of model.cells) {
      const ascii = rows[cell.y]?.[cell.x]
      if (cell.marker === 'agent') expect(ascii).toBe('@')
      else if (cell.kind === 'wall' || cell.kind === 'corridorClosed') expect(ascii).toBe('#')
      else if (cell.kind === 'shelf') expect(ascii).toBe(cell.slot?.item ? 'o' : 's')
      else if (cell.kind === 'exit') expect(ascii).toBe('E')
      else if (cell.kind === 'furniture') expect(ascii).toBe('F')
      else if (cell.kind === 'door') expect(ascii).toBe('D')
      else expect(ascii).toBe('.')
    }
  })
})

describe('the active corridor layout', () => {
  const world = createNullArchiveWorld(42) // seed 42 starts on layout B (re-checked on the 48x32 map)
  const tilesOf = (w: WorldState, kind: 'corridorOpen' | 'corridorClosed') =>
    buildMapModel(w).cells.filter((cell) => cell.kind === kind).map((cell) => cell.key)

  it('reports the layout the world is using', () => {
    expect(buildMapModel(world).activeLayout).toBe('B')
    expect(buildMapModel(worldWithLayout(world, 'A')).activeLayout).toBe('A')
  })

  it('opens 21 corridor tiles under layout A and 11 under layout B, and closes the rest', () => {
    const a = worldWithLayout(world, 'A')
    expect([OPEN_A, OPEN_B]).toEqual([21, 11])
    expect(tilesOf(a, 'corridorOpen')).toHaveLength(OPEN_A)
    expect(tilesOf(a, 'corridorClosed')).toHaveLength(OPEN_B)
    expect(tilesOf(world, 'corridorOpen')).toHaveLength(OPEN_B)
    expect(tilesOf(world, 'corridorClosed')).toHaveLength(OPEN_A)
  })

  it('swaps exactly which tiles are open when the layout changes', () => {
    const a = worldWithLayout(world, 'A')
    const openA = tilesOf(a, 'corridorOpen')
    const openB = tilesOf(world, 'corridorOpen')
    expect(openA.filter((key) => openB.includes(key))).toEqual([]) // the two routes share no tiles
    expect([...openA].sort()).toEqual([...tilesOf(world, 'corridorClosed')].sort())
  })

  it('does not change anything else on the map when only the layout changes', () => {
    const a = buildMapModel(worldWithLayout(world, 'A'))
    const b = buildMapModel(world)
    const unchanged = (cell: CellModel) => cell.kind !== 'corridorOpen' && cell.kind !== 'corridorClosed'
    const strip = (cell: CellModel) => ({ ...cell, description: '' })
    expect(a.cells.filter(unchanged).map(strip)).toEqual(b.cells.filter(unchanged).map(strip))
  })
})

describe('forcing a layout does not touch the seeded world', () => {
  it('returns the same world when the layout already matches', () => {
    const world = createNullArchiveWorld(42)
    expect(worldWithLayout(world, 'B')).toBe(world)
  })

  it('returns a new world and leaves the original untouched', () => {
    const world = createNullArchiveWorld(42)
    const before = hashJson(world)
    const forced = worldWithLayout(world, 'A')
    expect(forced).not.toBe(world)
    expect(hashJson(world)).toBe(before)
    expect(buildMapModel(world).activeLayout).toBe('B')
  })

  it('changes only the corridor entity: every other entity is the very same object', () => {
    const world = createNullArchiveWorld(7)
    const other: CorridorLayoutId = buildMapModel(world).activeLayout === 'A' ? 'B' : 'A'
    const forced = worldWithLayout(world, other)
    for (const [id, entity] of Object.entries(world.entities)) {
      if (id === ENTITY_IDS.corridor) expect(forced.entities[id]).not.toBe(entity)
      else expect(forced.entities[id]).toBe(entity)
    }
    expect(forced.map).toBe(world.map)
  })

  it('is the same world as the seed would build, apart from the layout', () => {
    for (const seed of SEEDS) {
      const world = createNullArchiveWorld(seed)
      const forced = worldWithLayout(worldWithLayout(world, 'A'), 'B')
      const back = worldWithLayout(forced, buildMapModel(world).activeLayout)
      expect(back).toEqual(world)
    }
  })

  it('keeps the generated world valid-looking whichever layout is forced', () => {
    for (const seed of SEEDS) {
      for (const layout of ['A', 'B'] as const) {
        const model = buildMapModel(worldWithLayout(createNullArchiveWorld(seed), layout))
        expect(model.cells).toHaveLength(AREA)
        expect(count(model.cells, (c) => c.kind === 'corridorOpen')).toBe(layout === 'A' ? OPEN_A : OPEN_B)
      }
    }
  })
})

describe('seeds', () => {
  it('draws the same picture for the same seed', () => {
    expect(buildMapModel(createNullArchiveWorld(99))).toEqual(buildMapModel(createNullArchiveWorld(99)))
  })

  it('draws different pictures for different seeds', () => {
    const pictures = new Set(SEEDS.map((seed) => hashJson(buildMapModel(createNullArchiveWorld(seed)))))
    expect(pictures.size).toBeGreaterThan(30)
  })

  it('building the picture never changes the world', () => {
    const world = createNullArchiveWorld(5)
    const before = hashJson(world)
    buildMapModel(world, { revealHidden: true })
    buildMapModel(world)
    expect(hashJson(world)).toBe(before)
  })
})

describe('hidden truth', () => {
  const world = createNullArchiveWorld(42)
  const itemsOf = (revealHidden: boolean) =>
    buildMapModel(world, { revealHidden }).cells.flatMap((cell) => (cell.slot?.item ? [cell.slot.item] : []))

  it('is left out of the picture by default', () => {
    for (const item of itemsOf(false)) expect(item.truth).toBeNull()
    expect(JSON.stringify(buildMapModel(world))).not.toMatch(/NA-0417|CL2-|genuine|target|decoy/)
  })

  it('shows only labels by default: the real record and its decoys look identical', () => {
    const vaultLabels = itemsOf(false).filter((item) => item.type === 'record' && item.label === '0417')
    expect(vaultLabels).toHaveLength(4)
  })

  it('appears only in the developer view, with exactly one real record and one genuine tag', () => {
    const revealed = itemsOf(true)
    expect(revealed.every((item) => item.truth !== null)).toBe(true)
    expect(revealed.filter((item) => item.truth?.role === 'target')).toHaveLength(1)
    expect(revealed.filter((item) => item.truth?.role === 'genuine')).toHaveLength(1)
    expect(revealed.filter((item) => item.truth?.role === 'decoy')).toHaveLength(6)
  })
})
