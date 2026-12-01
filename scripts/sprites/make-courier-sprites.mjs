// Writes the Hooded Archive Courier's layered sprite sheets (visual stage V4) from the grids in scripts/sprites/courier:
//   src/assets/sprites/courier/body-{paper,brass,verdigris,slate,rust,neutral}.png   the figure, one per accent
//   src/assets/sprites/courier/insignia-{circle,square,diamond,triangle}.png         the insignia alone, per frame
// Each is a 160 × 192 sheet of 32 × 48 frames (see frames.mjs). The browser stacks one body and one insignia sheet.
// Pixels are fully opaque or fully transparent: no partial alpha, so nothing blends when the layers are stacked.
//
// Run from the project folder:   node scripts/sprites/make-courier-sprites.mjs
// Check that the files match the grids, without writing:   node scripts/sprites/make-courier-sprites.mjs --check
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ACCENTS, BODY, INSIGNIA_COLOUR, NEUTRAL } from './courier/palette.mjs'
import { FRAMES, FRAME_HEIGHT, FRAME_WIDTH, SHEET_COLUMNS, SHEET_ROWS } from './courier/frames.mjs'
import { INSIGNIA, INSIGNIA_SIZE } from './courier/insignia.mjs'
import { decodePng, encodePng } from './png.mjs'

export const OUT = join(dirname(fileURLToPath(import.meta.url)), '../../src/assets/sprites/courier')
export const SHEET_WIDTH = FRAME_WIDTH * SHEET_COLUMNS
export const SHEET_HEIGHT = FRAME_HEIGHT * SHEET_ROWS

const rgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]

function checkGrid(frame) {
  const { grid } = frame
  if (grid.length !== FRAME_HEIGHT || grid.some((row) => row.length !== FRAME_WIDTH)) throw new Error(`frame ${frame.facing} ${frame.pose} ${frame.frame} is not ${FRAME_WIDTH} × ${FRAME_HEIGHT}`)
}

/** The body sheet for one accent ({ A, a }). */
export function bodySheet(accent) {
  const rgba = new Uint8Array(SHEET_WIDTH * SHEET_HEIGHT * 4)
  for (const frame of FRAMES) {
    checkGrid(frame)
    frame.grid.forEach((row, y) =>
      [...row].forEach((letter, x) => {
        if (letter === '.') return
        const hex = letter === 'A' || letter === 'a' ? accent[letter] : BODY[letter]
        if (!hex) throw new Error(`unknown letter ${letter} at ${x},${y}`)
        const at = ((frame.row * FRAME_HEIGHT + y) * SHEET_WIDTH + frame.column * FRAME_WIDTH + x) * 4
        rgba.set([...rgb(hex), 255], at)
      }),
    )
  }
  return rgba
}

/** The insignia sheet for one symbol: the symbol at each frame's insignia position, nothing else. */
export function insigniaSheet(symbol) {
  const rows = INSIGNIA[symbol]
  if (!rows || rows.length !== INSIGNIA_SIZE || rows.some((row) => row.length !== INSIGNIA_SIZE)) throw new Error(`insignia ${symbol} is not ${INSIGNIA_SIZE} × ${INSIGNIA_SIZE}`)
  const rgba = new Uint8Array(SHEET_WIDTH * SHEET_HEIGHT * 4)
  for (const frame of FRAMES) {
    rows.forEach((row, y) =>
      [...row].forEach((mark, x) => {
        if (mark !== '#') return
        const at = ((frame.row * FRAME_HEIGHT + frame.insignia.y + y) * SHEET_WIDTH + frame.column * FRAME_WIDTH + frame.insignia.x + x) * 4
        rgba.set([...rgb(INSIGNIA_COLOUR), 255], at)
      }),
    )
  }
  return rgba
}

/** Every file this generator writes, and its pixels. */
export function sheets() {
  return [
    ...Object.entries(ACCENTS).map(([colour, accent]) => [`body-${colour}.png`, bodySheet(accent)]),
    ['body-neutral.png', bodySheet(NEUTRAL)],
    ...Object.keys(INSIGNIA).map((symbol) => [`insignia-${symbol}.png`, insigniaSheet(symbol)]),
  ]
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const check = process.argv.includes('--check')
  let problems = 0
  if (!check) mkdirSync(OUT, { recursive: true })
  for (const [name, pixels] of sheets()) {
    const file = join(OUT, name)
    if (check) {
      const png = decodePng(readFileSync(file))
      const same = png.width === SHEET_WIDTH && png.height === SHEET_HEIGHT && Buffer.from(png.rgba).equals(Buffer.from(pixels))
      console.log(`${same ? 'ok  ' : 'FAIL'} ${name} matches its grids`)
      if (!same) problems += 1
    } else {
      writeFileSync(file, encodePng(SHEET_WIDTH, SHEET_HEIGHT, pixels))
      console.log(`wrote ${file}`)
    }
  }
  if (problems) process.exitCode = 1
}
