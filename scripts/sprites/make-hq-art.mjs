// Writes the headquarters art (the game experience pass) from scripts/sprites/hq/art.mjs into src/assets/sprites/hq/.
// Pixels are fully opaque or fully transparent.
//
// Run from the project folder:   node scripts/sprites/make-hq-art.mjs
// Check that the files match the drawings, without writing:   node scripts/sprites/make-hq-art.mjs --check
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PALETTE, art } from './hq/art.mjs'
import { decodePng, encodePng } from './png.mjs'
export const OUT = join(dirname(fileURLToPath(import.meta.url)), '../../src/assets/sprites/hq')
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
export function pixelsOf(drawing) {
  const rgba = new Uint8Array(drawing.w * drawing.h * 4)
  drawing.rows().forEach((row, y) => {
    if (row.length !== drawing.w) throw new Error(`row ${y} is ${row.length} wide, not ${drawing.w}`)
    ;[...row].forEach((letter, x) => {
      if (letter === '.') return
      const hex = PALETTE[letter]
      if (!hex) throw new Error(`unknown letter ${letter} at ${x},${y}`)
      rgba.set([...rgb(hex), 255], (y * drawing.w + x) * 4)
    })
  })
  return rgba
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const check = process.argv.includes('--check')
  mkdirSync(OUT, { recursive: true })
  for (const [name, drawing] of art()) {
    const file = join(OUT, name)
    const pixels = pixelsOf(drawing)
    if (check) {
      const png = decodePng(readFileSync(file))
      const same = png.width === drawing.w && png.height === drawing.h && Buffer.from(png.rgba).equals(Buffer.from(pixels))
      console.log(`${same ? 'ok  ' : 'FAIL'} ${name} matches its drawing`)
      if (!same) process.exitCode = 1
    } else {
      writeFileSync(file, encodePng(drawing.w, drawing.h, pixels))
      console.log(`wrote ${name} (${drawing.w} × ${drawing.h})`)
    }
  }
}
