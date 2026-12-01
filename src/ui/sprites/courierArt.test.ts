/// <reference types="vite/client" />
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { AGENT_COLOURS, AGENT_SYMBOLS } from '../../storage/agentProfile'
import { COURIER_FRAME_HEIGHT, COURIER_FRAME_WIDTH, COURIER_SHEET_COLUMNS, COURIER_SHEET_ROWS } from './courierManifest'
import { opaque, pixelAt, readPng } from './testPng'
import type { Pixels } from './testPng'

// The courier's artwork, checked as pixels: what the browser will actually draw. The sheets come in as data URLs
// (Vite's ?inline) and the generator's palette as text (?raw). palette.css is read from disk: in tests, Vitest turns
// every CSS import (even ?raw) into an empty string.
const FILES = import.meta.glob<string>('/src/assets/sprites/courier/*.png', { query: '?inline', import: 'default', eager: true })
const PALETTE_CSS = readFileSync(new URL('../../styles/palette.css', import.meta.url), 'utf8')
const COURIER_PALETTE = Object.values(import.meta.glob<string>('/scripts/sprites/courier/palette.mjs', { query: '?raw', import: 'default', eager: true }))[0] ?? ''

const BODIES = [...AGENT_COLOURS, 'neutral'] as const
const W = COURIER_FRAME_WIDTH
const H = COURIER_FRAME_HEIGHT

/** A colour in the generator's palette (palette.mjs), by its letter. */
function paletteColour(letter: string): string {
  const found = COURIER_PALETTE.match(new RegExp(`^\\s*${letter}: '(#[0-9a-f]{6})'`, 'm'))
  if (!found?.[1]) throw new Error(`palette.mjs has no colour ${letter}`)
  return found[1]
}
const LAMP_CORE = opaque(paletteColour('W'))
const LAMP_COLOURS = new Set([paletteColour('W'), paletteColour('F'), paletteColour('L')].map(opaque))
const INSIGNIA_COLOUR = opaque(COURIER_PALETTE.match(/INSIGNIA_COLOUR = '(#[0-9a-f]{6})'/)?.[1] ?? '#000000')

/** Relative luminance (WCAG 2) of "r,g,b,a". */
function luminance(colour: string): number {
  const [r = 0, g = 0, b = 0] = colour.split(',').map(Number)
  const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05)

const sheets: Record<string, Pixels> = {}
beforeAll(async () => {
  for (const [path, url] of Object.entries(FILES)) sheets[path.split('/').pop()?.replace('.png', '') ?? path] = await readPng(url)
})
const body = (colour: string) => sheets[`body-${colour}`] as Pixels
const insignia = (symbol: string) => sheets[`insignia-${symbol}`] as Pixels
const isOpaque = (p: Pixels, x: number, y: number) => p.rgba[(y * p.width + x) * 4 + 3] === 255
/** Every (x, y) in the style frame (south idle: column 0, row 0). */
const framePixels = Array.from({ length: W * H }, (_, i) => ({ x: i % W, y: Math.floor(i / W) }))
/** The pixels where the bodies differ: the accent. */
const accentAt = () => framePixels.filter(({ x, y }) => new Set(BODIES.map((c) => pixelAt(body(c), x, y))).size > 1)

describe('the courier sheets', () => {
  it('are the six bodies and four insignia, each 160 × 192 (5 × 4 frames of 32 × 48)', () => {
    expect(Object.keys(sheets).sort()).toEqual([...BODIES.map((c) => `body-${c}`), ...AGENT_SYMBOLS.map((s) => `insignia-${s}`)].sort())
    for (const [name, p] of Object.entries(sheets)) expect({ name, width: p.width, height: p.height }).toEqual({ name, width: W * COURIER_SHEET_COLUMNS, height: H * COURIER_SHEET_ROWS })
  })

  it('every pixel is fully opaque or fully transparent, so stacked layers never blend', () => {
    for (const [name, p] of Object.entries(sheets)) {
      const partial = Array.from({ length: p.width * p.height }, (_, i) => p.rgba[i * 4 + 3]).filter((a) => a !== 0 && a !== 255)
      expect(partial.length, name).toBe(0)
    }
  })

  it('V4a draws only the style frame (south, idle): every other cell of every sheet is empty', () => {
    for (const [name, p] of Object.entries(sheets)) {
      const outside = Array.from({ length: p.width * p.height }, (_, i) => ({ x: i % p.width, y: Math.floor(i / p.width) })).filter(({ x, y }) => (x >= W || y >= H) && isOpaque(p, x, y))
      expect(outside.length, name).toBe(0)
    }
  })
})

describe('the silhouette', () => {
  it('is exactly the same in all five colours and the neutral courier: appearance never changes the proportions', () => {
    const mask = (c: string) => framePixels.map(({ x, y }) => (isOpaque(body(c), x, y) ? '#' : '.')).join('')
    const reference = mask('neutral')
    expect(reference.includes('#')).toBe(true)
    for (const colour of AGENT_COLOURS) expect(mask(colour), colour).toBe(reference)
  })

  it('stands on the bottom of its frame at an adult height: the hood is at most a third of the figure (not chibi)', () => {
    const opaquePixels = framePixels.filter(({ x, y }) => isOpaque(body('neutral'), x, y))
    const top = Math.min(...opaquePixels.map((p) => p.y))
    const bottom = Math.max(...opaquePixels.map((p) => p.y))
    expect(bottom).toBe(H - 2) // boots on the last row but one
    expect(bottom - top + 1).toBeGreaterThanOrEqual(44) // the figure fills the frame's height
    const voidRows = framePixels.filter(({ x, y }) => pixelAt(body('neutral'), x, y) === opaque(paletteColour('K'))).map((p) => p.y)
    const hoodBottom = Math.max(...voidRows) // the hood ends where the face void does
    expect((hoodBottom - top + 1) / (bottom - top + 1)).toBeLessThanOrEqual(1 / 3)
  })

  it('separates from both the archive darkness and the stone floor along most of its edge (at least 1.5:1)', () => {
    const backgrounds = { darkness: '5,6,7,255', stone: '31,36,39,255' }
    const p = body('neutral')
    const inside = (x: number, y: number) => x >= 0 && x < W && y >= 0 && y < H && isOpaque(p, x, y)
    const near = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const
    const edge = framePixels.filter(({ x, y }) => inside(x, y) && near.some(([dx, dy]) => !inside(x + dx, y + dy)))
    for (const [name, bg] of Object.entries(backgrounds)) {
      // An edge pixel separates if it, or the pixel just inside it, stands out from the background.
      const separated = edge.filter(({ x, y }) => [[0, 0], ...near].some(([dx, dy]) => inside(x + dx, y + dy) && contrast(pixelAt(p, x + dx, y + dy), bg) >= 1.5))
      expect(separated.length / edge.length, name).toBeGreaterThanOrEqual(0.55)
    }
  })
})

describe('the appearance accent', () => {
  it('uses exactly the saved colours from palette.css (--hb-agent-*), each with one darker shade', () => {
    const accent = accentAt()
    for (const colour of AGENT_COLOURS) {
      const expected = PALETTE_CSS.match(new RegExp(`--hb-agent-${colour}: (#[0-9a-f]{6});`))?.[1]
      expect(expected, colour).toBeDefined()
      const used = [...new Set(accent.map(({ x, y }) => pixelAt(body(colour), x, y)))]
      expect(used, colour).toHaveLength(2)
      expect(used, colour).toContain(opaque(expected ?? ''))
      const shade = used.find((c) => c !== opaque(expected ?? '')) ?? ''
      expect(luminance(shade), `${colour} shade is darker`).toBeLessThan(luminance(opaque(expected ?? '')))
    }
  })

  it('is thin trim: 4–12% of the figure, so the courier stays the same character in every colour', () => {
    const figure = framePixels.filter(({ x, y }) => isOpaque(body('neutral'), x, y)).length
    const share = accentAt().length / figure
    expect(share).toBeGreaterThanOrEqual(0.04)
    expect(share).toBeLessThanOrEqual(0.12)
  })

  it('the neutral courier claims no colour: its accent pixels are coat colours found elsewhere on the figure', () => {
    const accent = accentAt()
    const accentKeys = new Set(accent.map(({ x, y }) => `${x},${y}`))
    const elsewhere = new Set(framePixels.filter(({ x, y }) => !accentKeys.has(`${x},${y}`) && isOpaque(body('neutral'), x, y)).map(({ x, y }) => pixelAt(body('neutral'), x, y)))
    for (const { x, y } of accent) expect(elsewhere.has(pixelAt(body('neutral'), x, y)), `${x},${y}`).toBe(true)
  })
})

describe('the insignia', () => {
  /** Where each insignia's stitches are, in the style frame. */
  const stitches = (symbol: string) => framePixels.filter(({ x, y }) => isOpaque(insignia(symbol), x, y))
  const box = () => {
    const all = AGENT_SYMBOLS.flatMap(stitches)
    return { x: Math.min(...all.map((p) => p.x)), y: Math.min(...all.map((p) => p.y)), right: Math.max(...all.map((p) => p.x)), bottom: Math.max(...all.map((p) => p.y)) }
  }

  it('each is a pin of one colour, inside the same 5 × 5 box on the shoulder cape (above the waist, off the centre line)', () => {
    const b = box()
    expect({ width: b.right - b.x + 1, height: b.bottom - b.y + 1 }).toEqual({ width: 5, height: 5 })
    expect(b.y).toBeLessThan(H / 2) // on the cape, not low on the coat
    expect(b.x).toBeGreaterThan(W / 2) // over the wearer's left breast, not a central emblem
    for (const symbol of AGENT_SYMBOLS) expect(new Set(stitches(symbol).map(({ x, y }) => pixelAt(insignia(symbol), x, y))), symbol).toEqual(new Set([INSIGNIA_COLOUR]))
  })

  it('sits on the plain cape in every body: one cape colour under it, and no accent within a pixel of it', () => {
    const b = box()
    const accent = new Set(accentAt().map(({ x, y }) => `${x},${y}`))
    for (const colour of BODIES) {
      const under = new Set<string>()
      for (let y = b.y; y <= b.bottom; y++) for (let x = b.x; x <= b.right; x++) under.add(pixelAt(body(colour), x, y))
      expect(under.size, colour).toBe(1)
      for (let y = b.y - 1; y <= b.bottom + 1; y++) for (let x = b.x - 1; x <= b.right + 1; x++) expect(accent.has(`${x},${y}`), `${colour} ${x},${y}`).toBe(false)
    }
  })

  it('stands out from the cape by at least 3:1 (WCAG 2 for graphical objects)', () => {
    const b = box()
    expect(contrast(INSIGNIA_COLOUR, pixelAt(body('neutral'), b.x, b.y))).toBeGreaterThanOrEqual(3)
  })

  it('the four symbols are told apart: every pair differs in at least 6 pixels and at least 20% of the 5 × 5 grid', () => {
    const mask = (symbol: string) => new Set(stitches(symbol).map(({ x, y }) => `${x},${y}`))
    for (let i = 0; i < AGENT_SYMBOLS.length; i++) {
      for (let j = i + 1; j < AGENT_SYMBOLS.length; j++) {
        const a = mask(AGENT_SYMBOLS[i] ?? ''), b = mask(AGENT_SYMBOLS[j] ?? '')
        const differ = [...a].filter((p) => !b.has(p)).length + [...b].filter((p) => !a.has(p)).length
        expect(differ, `${AGENT_SYMBOLS[i]} / ${AGENT_SYMBOLS[j]}`).toBeGreaterThanOrEqual(Math.max(6, Math.ceil(0.2 * 25)))
      }
    }
  })
})

describe('the lamp', () => {
  const lampPixels = (p: Pixels) => framePixels.filter(({ x, y }) => isOpaque(p, x, y) && LAMP_COLOURS.has(pixelAt(p, x, y)))

  it('its core is the brightest pixel on every courier, brighter than every accent and every insignia', () => {
    for (const colour of AGENT_COLOURS) {
      for (const symbol of AGENT_SYMBOLS) {
        const colours = new Set(framePixels.filter(({ x, y }) => isOpaque(body(colour), x, y)).map(({ x, y }) => (isOpaque(insignia(symbol), x, y) ? pixelAt(insignia(symbol), x, y) : pixelAt(body(colour), x, y))))
        const brightest = [...colours].sort((a, b) => luminance(b) - luminance(a))[0]
        expect(brightest, `${colour} ${symbol}`).toBe(LAMP_CORE)
        const runnerUp = [...colours].filter((c) => c !== LAMP_CORE).sort((a, b) => luminance(b) - luminance(a))[0] ?? ''
        expect(luminance(LAMP_CORE) - luminance(runnerUp), `${colour} ${symbol}`).toBeGreaterThan(0.1)
      }
    }
  })

  it('the glow sits inside the lamp frame: it never touches the accent or the insignia', () => {
    const accent = new Set(accentAt().map(({ x, y }) => `${x},${y}`))
    const glow = lampPixels(body('neutral')).filter(({ x, y }) => pixelAt(body('neutral'), x, y) !== opaque(paletteColour('L')))
    expect(glow.length).toBeGreaterThanOrEqual(3)
    for (const { x, y } of glow) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy
          expect(accent.has(`${nx},${ny}`), `${nx},${ny}`).toBe(false)
          for (const symbol of AGENT_SYMBOLS) expect(isOpaque(insignia(symbol), nx, ny)).toBe(false)
          if (isOpaque(body('neutral'), nx, ny)) expect(LAMP_COLOURS.has(pixelAt(body('neutral'), nx, ny)), `${nx},${ny}`).toBe(true)
        }
      }
    }
  })

  it('hangs clear of the coat: on every row it is on, the lamp is wholly to the left of the figure, breaking the silhouette', () => {
    const lamp = lampPixels(body('neutral'))
    for (const y of new Set(lamp.map((p) => p.y))) {
      const lampRight = Math.max(...lamp.filter((p) => p.y === y).map((p) => p.x))
      const figureLeft = Math.min(...framePixels.filter((p) => p.y === y && isOpaque(body('neutral'), p.x, p.y) && !LAMP_COLOURS.has(pixelAt(body('neutral'), p.x, p.y))).map((p) => p.x))
      expect(lampRight, `row ${y}`).toBeLessThan(figureLeft)
    }
  })
})

describe('the equipment and the hood, readable at 1×', () => {
  const p = () => body('neutral')
  const at = (letter: string) => framePixels.filter(({ x, y }) => pixelAt(p(), x, y) === opaque(paletteColour(letter)))
  const neighbours = (pixels: { x: number; y: number }[]) => {
    const own = new Set(pixels.map(({ x, y }) => `${x},${y}`))
    const out = new Set<string>()
    for (const { x, y } of pixels) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) if (!own.has(`${x + dx},${y + dy}`) && isOpaque(p(), x + dx, y + dy)) out.add(pixelAt(p(), x + dx, y + dy))
    return [...out]
  }
  const minContrast = (letter: string, others: string[]) => Math.min(...others.map((c) => contrast(opaque(paletteColour(letter)), c)))

  it('the face is a void: at least 30 pixels, no lit pixel inside the hood opening, darker than everything around it', () => {
    const face = at('K')
    expect(face.length).toBeGreaterThanOrEqual(30)
    const opening = { left: Math.min(...face.map((f) => f.x)), right: Math.max(...face.map((f) => f.x)), top: Math.min(...face.map((f) => f.y)), bottom: Math.max(...face.map((f) => f.y)) }
    for (const { x, y } of framePixels.filter((f) => f.x > opening.left && f.x < opening.right && f.y > opening.top && f.y < opening.bottom)) expect(pixelAt(p(), x, y), `${x},${y}`).toBe(opaque(paletteColour('K')))
    for (const colour of neighbours(face)) expect(luminance(colour)).toBeGreaterThan(luminance(opaque(paletteColour('K'))))
  })

  it('the paper tag is a pale block of at least 6 pixels: 4.5:1 against the coat, 3:1 where it is tied to the strap', () => {
    const tag = at('p')
    expect(tag.length).toBeGreaterThanOrEqual(6)
    const leather = [opaque(paletteColour('t')), opaque(paletteColour('T'))]
    const around = neighbours(tag).filter((c) => c !== opaque(paletteColour('P')))
    expect(minContrast('p', around.filter((c) => !leather.includes(c)))).toBeGreaterThanOrEqual(4.5)
    expect(minContrast('p', around.filter((c) => leather.includes(c)))).toBeGreaterThanOrEqual(3)
  })

  it('the satchel is a leather block of at least 20 pixels with a brass clasp, and its flap stands out from the coat (2:1)', () => {
    const satchel = [...at('t'), ...at('T'), ...at('l'), ...at('k')].filter(({ y }) => y >= 30)
    expect(satchel.length).toBeGreaterThanOrEqual(20)
    expect(at('k')).toHaveLength(1)
    expect(contrast(opaque(paletteColour('l')), opaque(paletteColour('c')))).toBeGreaterThanOrEqual(2)
  })

  it('the strap runs diagonally from the shoulder to the satchel, unbroken, and stands out from the cape (1.5:1)', () => {
    const strap = [...at('t'), ...at('T')].filter(({ y }) => y < 31)
    const rows = [...new Set(strap.map((s) => s.y))].sort((a, b) => a - b)
    expect(rows.length).toBeGreaterThanOrEqual(12)
    rows.forEach((y, i) => i > 0 && expect(y - (rows[i - 1] ?? 0)).toBe(1))
    const xAt = (y: number) => Math.min(...strap.filter((s) => s.y === y).map((s) => s.x))
    expect(xAt(rows[rows.length - 1] ?? 0) - xAt(rows[0] ?? 0)).toBeGreaterThanOrEqual(8) // diagonal, not vertical
    expect(contrast(opaque(paletteColour('t')), opaque(paletteColour('h')))).toBeGreaterThanOrEqual(1.5)
  })

  it('the lantern is 5 × 8 with a ring, a cage around its glass and a flame inside, and differs in hue from every trim', () => {
    const iron = at('L'), ring = at('R'), glass = at('F'), flame = at('W')
    const lantern = [...iron, ...glass, ...flame]
    expect(Math.max(...lantern.map((l) => l.x)) - Math.min(...lantern.map((l) => l.x)) + 1).toBe(5)
    expect(Math.max(...[...lantern, ...ring].map((l) => l.y)) - Math.min(...[...lantern, ...ring].map((l) => l.y)) + 1).toBe(8)
    expect(ring.length).toBeGreaterThanOrEqual(1)
    expect(glass.length).toBeGreaterThanOrEqual(3)
    expect(flame.length).toBeGreaterThanOrEqual(1)
    // Told apart from the trim by form, not colour (the brass trim has the glass's own hue): every trim is a line one
    // pixel thick, never a 2 × 2 block, while the lantern's light is a solid 3 × 3 block inside its iron cage.
    const isAccent = (x: number, y: number) => accent.has(`${x},${y}`)
    const accent = new Set(accentAt().map(({ x, y }) => `${x},${y}`))
    for (const { x, y } of accentAt()) expect(isAccent(x + 1, y) && isAccent(x, y + 1) && isAccent(x + 1, y + 1), `trim block at ${x},${y}`).toBe(false)
    const light = new Set([...glass, ...flame].map(({ x, y }) => `${x},${y}`))
    const lx = Math.min(...glass.map((g) => g.x)), ly = Math.min(...glass.map((g) => g.y))
    for (let y = ly; y < ly + 3; y++) for (let x = lx; x < lx + 3; x++) expect(light.has(`${x},${y}`), `light at ${x},${y}`).toBe(true)
    for (let y = ly - 1; y <= ly + 3; y++) for (let x = lx - 1; x <= lx + 3; x++) if (!light.has(`${x},${y}`)) expect(pixelAt(p(), x, y), `cage at ${x},${y}`).toBe(opaque(paletteColour('L')))
  })
})
