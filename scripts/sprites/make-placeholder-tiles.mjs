// Writes the three TEMPORARY placeholder tiles for the sprite pipeline spike (visual stage V3):
//   src/assets/sprites/placeholder/{floor,wall,door}.png, 16 × 16 pixels each.
//
// They are original, drawn here as text: one letter per pixel, from a small palette of the V1 simulation colours
// (src/styles/palette.css). They exist only to prove the pipeline; the real archive artwork replaces them later.
// Run from the project folder:   node scripts/sprites/make-placeholder-tiles.mjs
// Check that the files match the grids, without writing:   node scripts/sprites/make-placeholder-tiles.mjs --check
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodePng, encodePng } from './png.mjs'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '../../src/assets/sprites/placeholder')

/** The palette: each letter is one V1 simulation colour. */
export const PALETTE = {
  v: '#050607', // --sim-void      the archive's darkness (mortar, the door frame)
  k: '#0b0e10', // --sim-surface   near-black (plank seams, the threshold)
  s: '#1f2427', // --sim-stone     cold stone (floor)
  l: '#2b3439', // --sim-line      stone edges (floor grout and wear)
  d: '#263029', // --sim-damp      damp green (wall bricks)
  w: '#3b2e22', // --sim-wood      archive wood (the door)
  a: '#d9a54e', // --sim-lamp      the only warm light: the door's brass handle
}

/** The tiles, 16 rows of 16 letters each. */
export const TILES = {
  // Flagstones laid in a staggered bond, with a few worn spots.
  floor: [
    'sssssssssssLssss',
    'sssssssssssLssss',
    'ssslsssssssLssss',
    'sssssssssssLssss',
    'sssssssssssLsssl',
    'sssssssssssLssss',
    'sssssssssssLssss',
    'LLLLLLLLLLLLLLLL',
    'ssssLsssssssssss',
    'ssssLsssssssssss',
    'ssssLssssssslsss',
    'ssssLsssssssssss',
    'slssLsssssssssss',
    'ssssLsssssssssss',
    'ssssLsssssssssss',
    'LLLLLLLLLLLLLLLL',
  ],
  // Damp bricks in a running bond, dark mortar.
  wall: [
    'dddddddvdddddddv',
    'dddddddvdddddddv',
    'dddddddvdddddddv',
    'vvvvvvvvvvvvvvvv',
    'dddvdddddddvdddd',
    'dddvdddddddvdddd',
    'dddvdddddddvdddd',
    'vvvvvvvvvvvvvvvv',
    'dddddddvdddddddv',
    'dddddddvdddddddv',
    'dddddddvdddddddv',
    'vvvvvvvvvvvvvvvv',
    'dddvdddddddvdddd',
    'dddvdddddddvdddd',
    'dddvdddddddvdddd',
    'vvvvvvvvvvvvvvvv',
  ],
  // A plank door in a dark frame, with a brass handle.
  door: [
    'vvvvvvvvvvvvvvvv',
    'vwwwwkwwwwkwwwwv',
    'vwwwwkwwwwkwwwwv',
    'vwwwwkwwwwkwwwwv',
    'vwwwwkwwwwkwwwwv',
    'vwwwwkwwwwkwwwwv',
    'vwwwwkwwwwkwwwwv',
    'vwwwwkwwwwkwwawv',
    'vwwwwkwwwwkwwawv',
    'vwwwwkwwwwkwwwwv',
    'vwwwwkwwwwkwwwwv',
    'vwwwwkwwwwkwwwwv',
    'vwwwwkwwwwkwwwwv',
    'vwwwwkwwwwkwwwwv',
    'vwwwwkwwwwkwwwwv',
    'vkkkkkkkkkkkkkkv',
  ],
}

// Floor grout is drawn with capital L in the grid for readability; it is the same colour as l.
const letterColour = (letter) => PALETTE[letter.toLowerCase()]

/** The RGBA pixels of a tile, from its grid. */
export function tilePixels(name) {
  const rows = TILES[name]
  if (!rows || rows.length !== 16 || rows.some((row) => row.length !== 16)) throw new Error(`tile ${name} is not 16 × 16`)
  const rgba = new Uint8Array(16 * 16 * 4)
  rows.forEach((row, y) =>
    [...row].forEach((letter, x) => {
      const hex = letterColour(letter)
      if (!hex) throw new Error(`tile ${name}: unknown letter ${letter} at ${x},${y}`)
      rgba.set([parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), 255], (y * 16 + x) * 4)
    }),
  )
  return rgba
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const check = process.argv.includes('--check')
  let problems = 0
  for (const name of Object.keys(TILES)) {
    const file = join(OUT, `${name}.png`)
    const pixels = tilePixels(name)
    if (check) {
      const png = decodePng(readFileSync(file))
      const same = png.width === 16 && png.height === 16 && Buffer.from(png.rgba).equals(Buffer.from(pixels))
      console.log(`${same ? 'ok  ' : 'FAIL'} ${name}.png matches its grid`)
      if (!same) problems += 1
    } else {
      writeFileSync(file, encodePng(16, 16, pixels))
      console.log(`wrote ${file}`)
    }
  }
  if (problems) process.exitCode = 1
}
