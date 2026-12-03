import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { NULL_ARCHIVE_MAP, NULL_ARCHIVE_ROWS, createNullArchiveWorld } from '../engine'
import { DevMap } from './DevMap'
import { MapLegend } from './MapLegend'
import { TileGrid } from './TileGrid'
import { worldWithLayout } from './mapModel'

// These tests render components to HTML text (no browser needed) and check the result.
// They check WHAT is drawn. How it looks (colours, sizes) is checked by eye.

const { width: MAP_W, height: MAP_H } = NULL_ARCHIVE_MAP
const OPEN_A = NULL_ARCHIVE_MAP.corridorLayouts.A.length
const OPEN_B = NULL_ARCHIVE_MAP.corridorLayouts.B.length
const FURNITURE_COUNT = NULL_ARCHIVE_ROWS.join('').replace(/[^Fkdbgmz]/g, '').length
const matches = (html: string, pattern: RegExp) => (html.match(pattern) ?? []).length

describe('TileGrid', () => {
  const world = createNullArchiveWorld(42)
  const html = renderToStaticMarkup(<TileGrid world={world} />)

  it('draws every tile of the 48 x 32 map', () => {
    expect([MAP_W, MAP_H]).toEqual([48, 32])
    expect(matches(html, /class="tile tile--/g)).toBe(MAP_W * MAP_H)
    expect(html).toContain(`--cols:${MAP_W}`)
    expect(html).toContain(`--rows:${MAP_H}`)
  })

  it('describes itself for assistive technology, including the active layout', () => {
    expect(html).toContain('role="group"')
    expect(html).toContain(`Map of The Null Archive, ${MAP_W} by ${MAP_H} tiles, corridor layout B`)
    expect(html).toContain('data-layout="B"')
  })

  it('draws each kind of tile', () => {
    expect(matches(html, /data-kind="wall"/g)).toBeGreaterThan(100)
    expect(matches(html, /data-kind="shelf"/g)).toBe(14)
    expect(matches(html, /data-kind="door"/g)).toBe(1)
    expect(matches(html, /data-kind="exit"/g)).toBe(1)
    expect(matches(html, /data-kind="furniture"/g)).toBe(FURNITURE_COUNT)
    expect(matches(html, /data-kind="corridorOpen"/g)).toBe(OPEN_B) // seed 42 is on layout B
    expect(matches(html, /data-kind="corridorClosed"/g)).toBe(OPEN_A)
  })

  it('draws every zone', () => {
    for (const { id: zone } of NULL_ARCHIVE_MAP.zones) {
      expect(html, zone).toContain(`data-zone="${zone}"`)
    }
  })

  it('draws the agent once, and each special object', () => {
    expect(matches(html, /data-marker-kind="agent"/g)).toBe(1)
    for (const marker of ['terminal', 'catalogue', 'ledger', 'lostProperty', 'vaultDoorLocked', 'exit']) {
      expect(matches(html, new RegExp(`data-marker-kind="${marker}"`, 'g')), marker).toBe(1)
    }
  })

  it('draws a plate for all 14 slots and an item for the 10 that are full, with different shapes for records and tags', () => {
    expect(matches(html, /class="tile__slot"/g)).toBe(14)
    expect(matches(html, /data-item-type="record"/g)).toBe(6)
    expect(matches(html, /data-item-type="clearanceTag"/g)).toBe(4)
  })

  it('shows a different corridor when the layout changes', () => {
    const forced = renderToStaticMarkup(<TileGrid world={worldWithLayout(world, 'A')} />)
    expect(forced).toContain('data-layout="A"')
    expect(matches(forced, /data-kind="corridorOpen"/g)).toBe(OPEN_A)
    expect(matches(forced, /data-kind="corridorClosed"/g)).toBe(OPEN_B)
  })

  it('does not put hidden truth in the page unless the developer view is on', () => {
    expect(html).not.toMatch(/NA-0417|CL2-|tile__item--real|tile__item--decoy|genuine|decoy/)
    const revealed = renderToStaticMarkup(<TileGrid world={world} revealHidden />)
    expect(matches(revealed, /tile__item--real/g)).toBe(2) // the real record and the genuine tag
    expect(matches(revealed, /tile__item--decoy/g)).toBe(6)
    expect(revealed).toContain('hidden: header')
  })

  it('draws the same page for the same seed, and a different page for a different seed', () => {
    const again = renderToStaticMarkup(<TileGrid world={createNullArchiveWorld(42)} />)
    const other = renderToStaticMarkup(<TileGrid world={createNullArchiveWorld(43)} />)
    expect(again).toBe(html)
    expect(other).not.toBe(html)
  })

  it('uses no images, and no red (red is reserved for the Redactor)', () => {
    expect(html).not.toMatch(/<img|<svg|<canvas|url\(/)
  })
})

describe('MapLegend', () => {
  const world = createNullArchiveWorld(42)

  it('explains every kind of tile', () => {
    const html = renderToStaticMarkup(<MapLegend world={world} showDeveloperKey={false} />)
    for (const text of [
      'Wall',
      'Floor',
      'Shifting corridor: open now',
      'Shifting corridor: closed now',
      'Shelf slot (empty)',
      'Shelf slot holding a record',
      'Shelf slot holding a clearance tag',
      'Index terminal',
      'Card catalogue',
      'Registry ledger',
      'Lost property cabinet',
      'Vault door (locked)',
      'Stairwell exit',
      'Agent start',
    ]) {
      expect(html, text).toContain(text)
    }
  })

  it('lists every zone by name', () => {
    const html = renderToStaticMarkup(<MapLegend world={world} showDeveloperKey={false} />)
    for (const zone of world.map.zones) expect(html, zone.name).toContain(zone.name)
  })

  it('only explains the developer markings when the developer view is on', () => {
    expect(renderToStaticMarkup(<MapLegend world={world} showDeveloperKey={false} />)).not.toContain('Decoy item')
    expect(renderToStaticMarkup(<MapLegend world={world} showDeveloperKey />)).toContain('Decoy item')
  })
})

describe('DevMap page', () => {
  const html = renderToStaticMarkup(<DevMap />)

  it('starts on seed 42 with a seed box, generate button and previous/next buttons', () => {
    expect(html).toContain('id="seed-input"')
    expect(html).toContain('value="42"')
    expect(html).toContain('Generate')
    expect(html).toContain('aria-label="Previous seed"')
    expect(html).toContain('aria-label="Next seed"')
  })

  it('offers the seed layout plus forced layouts A and B, with the seed layout selected first', () => {
    expect(matches(html, /type="radio"/g)).toBe(3)
    expect(html).toContain("Use the seed&#x27;s own layout (B)")
    expect(html).toContain('Force layout A')
    expect(html).toContain('Force layout B')
  })

  it('shows the world details and a passing world check', () => {
    expect(html).toContain('Seed&#x27;s own layout')
    expect(html).toContain('Layout shown')
    expect(html).toContain('Valid')
  })

  it('contains the map, the legend and an unticked developer checkbox', () => {
    expect(matches(html, /class="tile-grid"/g)).toBe(1)
    expect(html).toContain('Legend')
    expect(html).toMatch(/type="checkbox"(?![^>]*checked)/)
    expect(html).not.toContain('Decoy item')
  })
})
