// The Null Archive's tileset (visual reboot): original 16 × 16 pixel art, as text grids. One letter per pixel, from
// PALETTE; '.' is transparent. Base tiles are opaque; overlays (props, items, the vault door) are drawn over a base.
//
// Floors and walls are built by small deterministic functions (a fixed hash, no randomness), so their texture is varied
// but reproducible; objects are drawn by hand. Original artwork, drawn for this project.

/** The palette: muted charcoal, dirty beige, dark green, oxidised brass and a restrained warning red. */
export const PALETTE = {
  K: '#080706', //  void and the deepest shadow
  k: '#110f0d', //  shadow
  d: '#1b1815', //  dark charcoal: wall caps, cast shadow
  D: '#25211c', //  charcoal: wall caps lit
  g: '#302b24', //  stone
  G: '#3e372e', //  stone lit
  h: '#544b3e', //  stone highlight, worn edges
  f: '#171916', //  floor grout
  F: '#222621', //  floor flagstone, damp green-grey
  s: '#2b302a', //  floor flagstone lit edge
  c: '#26352d', //  damp green: moss, dark glass
  C: '#4a6656', //  dim CRT green
  E: '#7fa08b', //  CRT phosphor
  w: '#2e2116', //  dark wood
  W: '#4a3522', //  wood
  o: '#6b4f31', //  wood lit
  p: '#9c8e6e', //  dirty paper
  P: '#cdbf9a', //  paper lit
  b: '#6a5530', //  tarnished brass
  B: '#b18a45', //  brass
  r: '#4e1d19', //  dark rust
  R: '#8e342d', //  rust: warning red
  y: '#d9a54e', //  lamp glow
}

const SIZE = 16
/** A blank grid of one letter. */
const fill = (letter) => Array.from({ length: SIZE }, () => Array(SIZE).fill(letter))
/** A fixed hash of a tile variant and a pixel: decoration only. */
const hash = (seed, x, y) => {
  let h = (seed * 374761393 + x * 668265263 + y * 2147483647) >>> 0
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
const toRows = (grid) => grid.map((row) => row.join(''))
/** Draws a hand-made grid (rows of letters, '.' transparent) over another, at (x, y). */
const stamp = (grid, rows, x = 0, y = 0) => {
  rows.forEach((row, j) => [...row].forEach((ch, i) => { if (ch !== '.' && grid[y + j] && x + i < SIZE) grid[y + j][x + i] = ch }))
  return grid
}

// ---- Floor: worn flagstones, staggered, with grout, lit edges, speckle; the variants add a crack and debris ----
function floor(seed) {
  const g = fill('F')
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const row = Math.floor(y / 8)
      const sx = (x + (row % 2) * 4) % 8
      const sy = y % 8
      if (sx === 0 || sy === 0) g[y][x] = 'f'
      else if (sx === 1 || sy === 1) g[y][x] = hash(seed, x, y) < 0.7 ? 's' : 'F'
      else if (hash(seed + 7, x, y) < 0.06) g[y][x] = 'f'
      else if (hash(seed + 13, x, y) < 0.04) g[y][x] = 's'
    }
  }
  return g
}
function floorCracked() {
  const g = floor(2)
  for (const [x, y] of [[3, 3], [4, 4], [5, 4], [6, 5], [7, 6], [7, 7], [9, 10], [10, 11], [11, 11]]) g[y][x] = 'k'
  return g
}
function floorDebris() {
  const g = floor(3)
  return stamp(g, ['PPp.', 'pPPp', '.ppp'], 9, 10)
}

// ---- Walls: a heavy stone cap seen from above; where floor lies below, the wall's lit brick face shows ----
function wallCap(seed) {
  // Large dressed capstones: a dark block with a faint lit edge on two sides and a dark seam on the others.
  const g = fill('k')
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const bx = (x + (Math.floor(y / 8) % 2) * 8 + seed * 3) % 16
      const by = y % 8
      if (by === 7 || bx === 15) g[y][x] = 'K'
      else if (by === 0 || bx === 0) g[y][x] = 'd'
      else if (hash(seed, x, y) < 0.05) g[y][x] = 'd'
    }
  }
  return g
}
function wallFace(seed) {
  const g = wallCap(seed)
  for (let x = 0; x < SIZE; x++) g[7][x] = 'h' // the lit top edge of the face
  for (let y = 8; y < SIZE; y++) {
    const course = Math.floor((y - 8) / 4)
    for (let x = 0; x < SIZE; x++) {
      const bx = (x + (course % 2) * 4) % 8
      const by = (y - 8) % 4
      if (by === 3 || bx === 0) g[y][x] = 'k' // mortar
      else g[y][x] = by === 0 ? 'G' : hash(seed + 3, x, y) < 0.15 ? 'G' : 'g'
    }
  }
  for (let x = 0; x < SIZE; x++) g[15][x] = 'K' // where the wall meets the floor
  if (seed === 2) stamp(g, ['.c..', 'cCc.', '.c.c'], 10, 10) // moss on the stone
  return g
}

// ---- Shelving: a tall wooden archive stack seen from the front, two shelves of spines ----
const SPINES = ['r', 'R', 'c', 'C', 'b', 'p', 'G', 'W', 'w', 'r', 'c']
function shelf(seed) {
  const g = fill('w')
  for (let x = 0; x < SIZE; x++) { g[0][x] = 'o'; g[1][x] = 'W'; g[8][x] = 'o'; g[15][x] = 'K' }
  for (let y = 0; y < 15; y++) { g[y][0] = 'w'; g[y][1] = 'o'; g[y][14] = 'W'; g[y][15] = 'k' }
  for (const [top, bottom] of [[2, 7], [9, 14]]) {
    let x = 2
    let last = ''
    let n = seed * 5 + top
    while (x < 14) {
      const width = hash(n, x, top) < 0.45 ? 1 : 2
      let colour = SPINES[Math.floor(hash(n + 1, x, top) * SPINES.length)]
      if (colour === last) colour = SPINES[(SPINES.indexOf(colour) + 3) % SPINES.length] // neighbours always differ
      last = colour
      const height = hash(n + 2, x, top) < 0.3 ? 1 : 0 // a shorter spine
      const gap = hash(n + 3, x, top) < 0.12
      for (let i = 0; i < width && x < 14; i++, x++) {
        for (let y = top; y < bottom; y++) {
          if (gap) g[y][x] = 'k'
          else if (y < top + height) g[y][x] = 'k'
          else g[y][x] = colour
        }
        if (!gap) g[top + height + 2][x] = colour === 'R' || colour === 'r' ? 'b' : colour === 'c' ? 'B' : g[top + height + 2][x] // a gilt band
      }
      n += 1
    }
    for (let x2 = 2; x2 < 14; x2++) g[bottom][x2] = 'k' // the shadow under each row
  }
  return g
}

// ---- Desk: a heavy wooden desk over the floor, with its shadow ----
function desk() {
  const g = floor(5)
  const top = [
    '................',
    '................',
    '.oooooooooooooo.',
    '.WWWWWWWWWWWWWW.',
    '.WWwWWWWWWWwWWW.',
    '.WWWWWWwWWWWWWW.',
    '.WWWWWWWWWWWWWW.',
    '.WwWWWWWWWWWWwW.',
    '.WWWWWWWWWWWWWW.',
    '.WWWWWwWWWWWWWW.',
    '.WWWWWWWWWWWWWW.',
    '.wwwwwwwwwwwwww.',
    '.wkkkkkkkkkkkkw.',
    '.w.kkkkkkkkkk.w.',
    '.w............w.',
    '..kkkkkkkkkkkk..',
  ]
  return stamp(g, top)
}

// ---- Doorway into the vault: a reinforced frame set into the stone wall ----
function doorFrame() {
  const g = wallCap(9)
  const frame = [
    '................',
    '................',
    '................',
    '..hhhhhhhhhhhh..',
    '..hGGGGGGGGGGh..',
    '..hGkkkkkkkkGh..',
    '..hGkkkkkkkkGh..',
    '..hGkkkkkkkkGh..',
    '..hGkkkkkkkkGh..',
    '..hGkkkkkkkkGh..',
    '..hGkkkkkkkkGh..',
    '..hGkkkkkkkkGh..',
    '..hGkkkkkkkkGh..',
    '..hGkkkkkkkkGh..',
    '..hGkkkkkkkkGh..',
    'KKhhhhhhhhhhhhKK',
  ]
  return stamp(g, frame)
}

// ---- Exit: a stairwell going down, its steps fading into the dark ----
function exitStairs() {
  const g = fill('K')
  const rows = [
    'ddhhhhhhhhhhhhdd',
    'dDGGGGGGGGGGGGDd',
    'dDggggggggggggDd',
    'dDkkkkkkkkkkkkDd',
    'dDhhhhhhhhhhhhDd',
    'dDggggggggggggDd',
    'dDkkkkkkkkkkkkDd',
    'dDGGGGGGGGGGGGDd',
    'dDddddddddddddDd',
    'dDkkkkkkkkkkkkDd',
    'dDggggggggggggDd',
    'dDkkkkkkkkkkkkDd',
    'dDddddddddddddDd',
    'dDKKKKKKKKKKKKDd',
    'dDKKKKKKKKKKKKDd',
    'dDKKKKKKKKKKKKDd',
  ]
  return stamp(g, rows)
}

function voidTile() {
  const g = fill('K')
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (hash(41, x, y) < 0.05) g[y][x] = 'k'
  return g
}

// ---- Overlays: props on desks, items on shelves, the vault door, the exit sign ----
const TERMINAL = [
  '................',
  '...dddddddddd...',
  '...dGGGGGGGGd...',
  '...dGcccccccGd..',
  '...dGcEECcccGd..',
  '...dGcccccccGd..',
  '...dGcCECcccGd..',
  '...dGcccccccGd..',
  '...dGGGGGGGGd...',
  '....dddddddd....',
  '......dGGd......',
  '..dhhhhhhhhhhd..',
  '..dGkGkGkGkGkd..',
  '..ddddddddddd...',
  '................',
  '................',
]
const CATALOGUE = [
  '................',
  '..oooooooooooo..',
  '..WWWWWWWWWWWW..',
  '..WoooWoooWoooW.',
  '..WpBpWpBpWpBpW.',
  '..WwwwWwwwWwwwW.',
  '..WoooWoooWoooW.',
  '..WpBpWpBpWpBpW.',
  '..WwwwWwwwWwwwW.',
  '..WoooWoooWoooW.',
  '..WpBpWpBpWpBpW.',
  '..WwwwWwwwWwwwW.',
  '..wwwwwwwwwwwwww',
  '..wk........kw..',
  '................',
  '................',
]
const LEDGER = [
  '................',
  '................',
  '................',
  '...PPPPPbPPPPP..',
  '..PPgPgPbPgPPPP.',
  '..PpppppbppgppP.',
  '..PPgPgPbPgPgPP.',
  '..PpppppbppppgP.',
  '..PPgPgPbPgPPPP.',
  '..PpppppbpppppP.',
  '..ppppppbppppppR',
  '...kkkkkkkkkkkR.',
  '................',
  '................',
  '................',
  '................',
]
const LOST_PROPERTY = [
  '................',
  '...pPP..........',
  '..pPPPp..BB.....',
  '..oooooooooooo..',
  '..WwWwWwWwWwWW..',
  '..WWWWWWWWWWWW..',
  '..WwWwWwWwWwWW..',
  '..WWWRRRRRWWWW..',
  '..WwWRPPPRWwWW..',
  '..WWWRRRRRWWWW..',
  '..WwWwWwWwWwWW..',
  '..WWWWWWWWWWWW..',
  '..wwwwwwwwwwwww.',
  '...kkkkkkkkkkk..',
  '................',
  '................',
]
const VAULT_LOCKED = [
  '................',
  '................',
  '................',
  '................',
  '......hhhh......',
  '....hhGGGGhh....',
  '...hGGgbbgGGh...',
  '...hGgbBBbgGh...',
  '..hGgbBkkBbgGh..',
  '..hGgbBkkBbgGhR.',
  '...hGgbBBbgGh...',
  '...hGGgbbgGGh...',
  '....hhGGGGhh....',
  '......hhhh......',
  '................',
  '................',
]
const VAULT_OPEN = [
  '................',
  '................',
  '................',
  '................',
  '....hh..........',
  '....hGh.........',
  '....hGgh........',
  '....hGbgh.......',
  '....hGBbgh......',
  '....hGbBbh....C.',
  '....hGBbgh......',
  '....hGbgh.......',
  '....hGgh........',
  '....hGh.........',
  '....hh..........',
  '................',
]
const EXIT_SIGN = [
  '................',
  '.....cccccc.....',
  '.....cEEEEc.....',
  '.....cCCECc.....',
  '.....cccccc.....',
  '................',
]
const RECORD = [
  '...pppppppp.....',
  '...pPPPPPPp.....',
  '...pPkkkkPp.....',
  '...pPPPPPPp.....',
  '...pppppppp.....',
]
const CLEARANCE_TAG = [
  '..........p.....',
  '.........p......',
  '........bBBb....',
  '........BkBB....',
  '........BBBB....',
  '........bBBb....',
]

/** Every tile in the atlas, in order: [name, grid rows]. Overlays have transparent pixels. */
export const TILES = [
  ['floor', toRows(floor(1))],
  ['floor-cracked', toRows(floorCracked())],
  ['floor-debris', toRows(floorDebris())],
  ['wall', toRows(wallCap(1))],
  ['wall-b', toRows(wallCap(4))],
  ['wall-face', toRows(wallFace(1))],
  ['wall-face-b', toRows(wallFace(2))],
  ['shelf', toRows(shelf(1))],
  ['shelf-b', toRows(shelf(2))],
  ['shelf-c', toRows(shelf(3))],
  ['desk', toRows(desk())],
  ['door', toRows(doorFrame())],
  ['exit', toRows(exitStairs())],
  ['void', toRows(voidTile())],
  ['prop-terminal', TERMINAL],
  ['prop-catalogue', CATALOGUE],
  ['prop-ledger', LEDGER],
  ['prop-lost-property', LOST_PROPERTY],
  ['prop-vault-locked', VAULT_LOCKED],
  ['prop-vault-open', VAULT_OPEN],
  ['prop-exit-sign', [...EXIT_SIGN, ...Array(10).fill('.'.repeat(16))]],
  ['item-record', [...Array(9).fill('.'.repeat(16)), ...RECORD, ...Array(2).fill('.'.repeat(16))]],
  ['item-clearance-tag', [...Array(8).fill('.'.repeat(16)), ...CLEARANCE_TAG, ...Array(2).fill('.'.repeat(16))]],
]

/** Columns in the atlas. */
export const ATLAS_COLUMNS = 8
