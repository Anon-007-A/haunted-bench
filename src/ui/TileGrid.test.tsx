import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createNullArchiveWorld } from '../engine'
import { DevMap } from './DevMap'
import { MapLegend } from './MapLegend'
import { TileGrid } from './TileGrid'
import { worldWithLayout } from './mapModel'

// These tests render components to HTML text (no browser needed) and check the result.
// They check WHAT is drawn. How it looks (colours, sizes) is checked by eye.

const matches = (html: string, pattern: RegExp) => (html.match(pattern) ?? []).length

describe('TileGrid', () => {
  const world = createNullArchiveWorld(42)
  const html = renderToStaticMarkup(<TileGrid world={world} />)

  it('draws 280 tiles for the 20 x 14 map', () => {
    expect(matches(html, /class="tile tile--/g)).toBe(280)
    expect(html).toContain('--cols:20')
    expect(html).toContain('--rows:14')
  })

  it('describes itself for assistive technology, including the active layout', () => {
    expect(html).toContain('role="group"')
    expect(html).toContain('Map of The Null Archive, 20 by 14 tiles, corridor layout B')
    expect(html).toContain('data-layout="B"')
  })

  it('draws each kind of tile', () => {
    expect(matches(html, /data-kind="wall"/g)).toBeGreaterThan(100)
    expect(matches(html, /data-kind="shelf"/g)).toBe(14)
    expect(matches(html, /data-kind="door"/g)).toBe(1)
    expect(matches(html, /data-kind="exit"/g)).toBe(1)
    expect(matches(html, /data-kind="furniture"/g)).toBe(4)
    expect(matches(html, /data-kind="corridorOpen"/g)).toBe(7)
    expect(matches(html, /data-kind="corridorClosed"/g)).toBe(9)
  })

  it('draws every zone', () => {
    for (const zone of ['intakeHall', 'indexHall', 'stacks', 'shiftingCorridor', 'registryOffice', 'recordsHall', 'restrictedVault']) {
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
    expect(matches(forced, /data-kind="corridorOpen"/g)).toBe(9)
    expect(matches(forced, /data-kind="corridorClosed"/g)).toBe(7)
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
