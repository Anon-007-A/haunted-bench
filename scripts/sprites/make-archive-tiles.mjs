// Writes the Null Archive's tile atlas (visual reboot) from the grids in scripts/sprites/archive/tiles.mjs:
//   src/assets/sprites/archive/atlas.png   16 × 16 tiles, ATLAS_COLUMNS to a row, in the order of TILES
// Pixels are fully opaque or fully transparent.
//
// Run from the project folder:   node scripts/sprites/make-archive-tiles.mjs
// Check that the file matches the grids, without writing:   node scripts/sprites/make-archive-tiles.mjs --check
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ATLAS_COLUMNS, PALETTE, TILES } from './archive/tiles.mjs'
import { decodePng, encodePng } from './png.mjs'

export const OUT = join(dirname(fileURLToPath(import.meta.url)), '../../src/assets/sprites/archive')
const SIZE = 16
export const ATLAS_WIDTH = ATLAS_COLUMNS * SIZE
export const ATLAS_HEIGHT = Math.ceil(TILES.length / ATLAS_COLUMNS) * SIZE
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))

export function atlasPixels() {
  const rgba = new Uint8Array(ATLAS_WIDTH * ATLAS_HEIGHT * 4)
  TILES.forEach(([name, rows], index) => {
    if (rows.length !== SIZE || rows.some((r) => r.length !== SIZE)) throw new Error(`tile ${name} is not 16 × 16`)
    const ox = (index % ATLAS_COLUMNS) * SIZE
    const oy = Math.floor(index / ATLAS_COLUMNS) * SIZE
    rows.forEach((row, y) => [...row].forEach((letter, x) => {
      if (letter === '.') return
      const hex = PALETTE[letter]
      if (!hex) throw new Error(`tile ${name}: unknown letter ${letter} at ${x},${y}`)
      rgba.set([...rgb(hex), 255], ((oy + y) * ATLAS_WIDTH + ox + x) * 4)
    }))
  })
  return rgba
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = join(OUT, 'atlas.png')
  const pixels = atlasPixels()
  if (process.argv.includes('--check')) {
    const png = decodePng(readFileSync(file))
    const same = png.width === ATLAS_WIDTH && png.height === ATLAS_HEIGHT && Buffer.from(png.rgba).equals(Buffer.from(pixels))
    console.log(`${same ? 'ok  ' : 'FAIL'} atlas.png matches its grids (${TILES.length} tiles)`)
    if (!same) process.exitCode = 1
  } else {
    mkdirSync(OUT, { recursive: true })
    writeFileSync(file, encodePng(ATLAS_WIDTH, ATLAS_HEIGHT, pixels))
    console.log(`wrote ${file} (${ATLAS_WIDTH} × ${ATLAS_HEIGHT}, ${TILES.length} tiles)`)
  }
}
