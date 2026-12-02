/// <reference types="vite/client" />
import { beforeAll, describe, expect, it } from 'vitest'
import type { CellKind, MarkerKind } from '../mapModel'
import { ARCHIVE_ATLAS_COLUMNS, ARCHIVE_ATLAS_ROWS, ARCHIVE_CELLS, ARCHIVE_TILE, ITEM_CELL, MARKER_CELL, NO_NEIGHBOURS, atlasPosition, baseCell, decorCell, shadeOf } from './archiveManifest'
import { readPng } from './testPng'
import type { Pixels } from './testPng'

const ATLAS = Object.values(import.meta.glob<string>('/src/assets/sprites/archive/atlas.png', { query: '?inline', import: 'default', eager: true }))[0] ?? ''
const TILES_SOURCE = Object.values(import.meta.glob<string>('/scripts/sprites/archive/tiles.mjs', { query: '?raw', import: 'default', eager: true }))[0] ?? ''
const SOURCE = Object.values(import.meta.glob<string>('./archiveManifest.ts', { query: '?raw', import: 'default', eager: true }))[0] ?? ''
let atlas: Pixels
beforeAll(async () => (atlas = await readPng(ATLAS)))
const alpha = (x: number, y: number) => atlas.rgba[(y * atlas.width + x) * 4 + 3]

describe('the archive atlas', () => {
  it('is 8 × 6 cells of 16 × 16, in the generator’s order', () => {
    expect([atlas.width, atlas.height]).toEqual([ARCHIVE_ATLAS_COLUMNS * ARCHIVE_TILE, ARCHIVE_ATLAS_ROWS * ARCHIVE_TILE])
    const generatorOrder = [...TILES_SOURCE.matchAll(/^\s*\['([a-z0-9-]+)',/gm)].map((m) => m[1])
    expect(generatorOrder).toEqual([...ARCHIVE_CELLS])
  })
  it('every pixel is fully opaque or fully transparent; base tiles are fully opaque; overlays are not', () => {
    for (let i = 0; i < atlas.width * atlas.height; i++) expect([0, 255]).toContain(atlas.rgba[i * 4 + 3])
    for (const cell of ARCHIVE_CELLS) {
      const { x, y } = atlasPosition(cell)
      let opaque = 0
      for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) if (alpha(x + i, y + j) === 255) opaque += 1
      if (/^(prop|item|decor)-/.test(cell)) expect(opaque, cell).toBeLessThan(256)
      else expect(opaque, cell).toBe(256)
      expect(opaque, cell).toBeGreaterThan(10)
    }
  })
  it('a tile’s pixels never repeat one colour: every base has texture (at least 3 colours)', () => {
    for (const cell of ARCHIVE_CELLS.filter((c) => !/^(prop|item|decor)-/.test(c) && c !== 'void')) {
      const { x, y } = atlasPosition(cell)
      const colours = new Set<string>()
      for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) colours.add(atlas.rgba.slice(((y + j) * atlas.width + x + i) * 4, ((y + j) * atlas.width + x + i) * 4 + 3).join())
      expect(colours.size, cell).toBeGreaterThanOrEqual(3)
    }
  })
})

describe('the manifest', () => {
  it('has a base for every kind of map square', () => {
    const kinds: CellKind[] = ['wall', 'floor', 'corridorOpen', 'corridorClosed', 'shelf', 'furniture', 'door', 'exit']
    const arounds = [NO_NEIGHBOURS, { above: 'floor', below: 'floor', left: 'shelf', right: 'shelf' }, { above: 'wall', below: 'wall', left: 'wall', right: null }] as const
    for (const kind of kinds) for (const around of arounds) for (const [x, y] of [[3, 4], [4, 4], [3, 5], [8, 1]] as const) expect(ARCHIVE_CELLS).toContain(baseCell(kind, x, y, around))
    for (let x = 0; x < 20; x++) {
      expect(baseCell('wall', x, 5, { ...NO_NEIGHBOURS, below: 'floor' }), 'open ground below: the face').toMatch(/^wall-face/)
      expect(baseCell('wall', x, 5, { ...NO_NEIGHBOURS, below: 'wall' })).toMatch(/^wall(-b)?$/)
      expect(baseCell('wall', x, 5, NO_NEIGHBOURS), 'nothing known below: no face').toMatch(/^wall(-b)?$/)
    }
    expect(baseCell('shelf', 4, 3, { ...NO_NEIGHBOURS, right: 'shelf' })).toBe('shelf-l')
    expect(baseCell('shelf', 4, 3, { ...NO_NEIGHBOURS, left: 'shelf' })).toBe('shelf-r')
    expect(baseCell('shelf', 4, 3, NO_NEIGHBOURS)).toBe('shelf-s')
  })
  it('wear goes only on plain floor, and shadows only on walked-on ground beside something solid it knows of', () => {
    const kinds: CellKind[] = ['wall', 'corridorOpen', 'corridorClosed', 'shelf', 'furniture', 'door', 'exit']
    for (const kind of kinds) for (let x = 0; x < 20; x++) for (let y = 0; y < 14; y++) expect(decorCell(kind, x, y)).toBeNull()
    expect(shadeOf('floor', NO_NEIGHBOURS)).toBe('')
    expect(shadeOf('floor', { above: 'wall', below: null, left: 'wall', right: 'corridorClosed' })).toBe('n w e')
    expect(shadeOf('wall', { above: 'wall', below: null, left: 'wall', right: 'wall' })).toBe('')
  })
  it('has a prop for every marker except the agent, and an overlay for both item types', () => {
    const markers: MarkerKind[] = ['agent', 'terminal', 'catalogue', 'ledger', 'lostProperty', 'vaultDoorLocked', 'vaultDoorOpen', 'exit']
    for (const m of markers) expect(m === 'agent' ? MARKER_CELL[m] === null : ARCHIVE_CELLS.includes(MARKER_CELL[m] as never), m).toBe(true)
    expect(ITEM_CELL).toEqual({ record: 'item-record', clearanceTag: 'item-clearance-tag' })
  })
  it('imports nothing from the engine, and from the map model only types', () => {
    const imports = [...SOURCE.matchAll(/^import (type )?.*from\s+'([^']+)'/gm)].map((m) => ({ type: Boolean(m[1]), path: m[2] ?? '' }))
    expect(imports.filter((i) => /engine/.test(i.path))).toEqual([])
    for (const i of imports.filter((i) => /mapModel/.test(i.path))) expect(i.type).toBe(true)
  })
})
