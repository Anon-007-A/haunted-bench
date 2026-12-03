// The Null Archive's tileset (visual reboot, second pass): original 16 × 16 pixel art, as text grids. One letter per
// pixel, from PALETTE; '.' is transparent. Base tiles are opaque; overlays (decor-, prop-, item-) are drawn over a base.
//
// The archive is an underground government records facility seen in a top-down 3/4 view: concrete slab floors (each
// slab spans 2 × 2 tiles, so the floor does not read as a grid), steel grating in the service passages, thick slate
// walls whose south faces carry pipes, lamps and notices, sealed bulkheads, and long runs of steel shelving full of
// archive boxes (end and middle pieces join up). Floors and walls are built by small deterministic functions (a fixed
// hash, no randomness), so their texture is varied but reproducible; objects are drawn by hand. Original artwork, drawn
// for this project.
/** The palette: charcoal and slate shadow, blue-grey and green-grey stone and steel, aged paper, oxidised brass, a
 *  muted amber for practical light and a restrained rust red. */
export const PALETTE = {
  K: '#07080a', //  void, the deepest shadow
  k: '#0e1013', //  shadow, seams
  d: '#181b1f', //  slate cap, dark
  D: '#22272c', //  slate cap
  e: '#323840', //  slate cap, lit lip
  g: '#2b3033', //  concrete, shaded
  G: '#3b4245', //  concrete wall face
  h: '#566064', //  concrete, lit edge
  f: '#14171a', //  floor seam
  m: '#1b2021', //  floor, damp shadow
  F: '#242a2b', //  floor slab
  s: '#2b3233', //  floor slab, second tone
  S: '#3a4342', //  floor, lit bevel and specks
  u: '#4a463b', //  dim paper on the floor
  c: '#1f3a30', //  dark green glass, moss
  C: '#4c7a63', //  dim CRT green
  E: '#9fd4a8', //  phosphor
  w: '#2a1f17', //  dark wood
  W: '#45311f', //  wood
  o: '#6a4c2e', //  wood, lit
  t: '#323a42', //  steel, dark
  T: '#56626c', //  steel
  I: '#8b98a0', //  steel highlight
  p: '#857659', //  archive box, shaded
  q: '#a89571', //  archive box
  P: '#cdbb92', //  paper, lit
  b: '#5d4826', //  tarnished brass
  B: '#a98140', //  brass
  r: '#4a1c18', //  dark rust
  R: '#8e332a', //  rust red
  y: '#d99a45', //  amber lamp
  Y: '#f4d48c', //  lamp core
  // The rooms (the multi-room pass)
  a: '#34463b', //  institutional green paint, shaded
  A: '#4d6455', //  institutional green paint
  l: '#7d7a6c', //  linoleum, light square
  L: '#9a9684', //  linoleum, lit edge
  n: '#262825', //  linoleum, dark square
  v: '#2e1717', //  carpet, dark wine
  V: '#381c1a', //  carpet
  x: '#55302a', //  carpet pattern
  H: '#a8862c', //  hazard yellow
  j: '#1a241d', //  oily damp
  J: '#33402a', //  moss, slime
  M: '#6b777d', //  steel plate, raised
  i: '#3f484e', //  steel plate
  O: '#b0382b', //  warning lamp
  Q: '#f07a5c', //  warning lamp core
  U: '#16222c', //  dark glass, standing water
  X: '#dfe8da', //  tube light
}
const SIZE = 16
const fill = (letter) => Array.from({ length: SIZE }, () => Array(SIZE).fill(letter))
/** A fixed hash of a variant and a pixel: decoration only. */
const hash = (seed, x, y) => {
  let h = (seed * 374761393 + x * 668265263 + y * 2147483647) >>> 0
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
const toRows = (grid) => grid.map((row) => row.join(''))
const blank = () => fill('.')
/** Draws rows of letters ('.' transparent) over a grid, at (x, y). */
const stamp = (grid, rows, x = 0, y = 0) => {
  rows.forEach((row, j) => [...row].forEach((ch, i) => { if (ch !== '.' && grid[y + j] && x + i < SIZE) grid[y + j][x + i] = ch }))
  return grid
}
/** An overlay drawn by hand on rows `top` onwards of an otherwise transparent tile. */
const overlay = (rows, top = 0) => toRows(stamp(blank(), rows, 0, top))

// ---- Floor: worn flagstones of uneven size laid in a running bond over a 32 × 32 source-pixel pattern (2 × 2
// tiles), so the joints cross the tile edges and the floor never reads as a grid ----
// Quadrant (qx, qy) of the pattern, in tone set A or B. Each stone has a dark joint on its top and left, a lit edge
// inside it, a damp edge along its bottom and right, its own tone, and a little fine wear.
function floorQuad(set, qx, qy) {
  const seed = set === 'a' ? 11 : 23
  const tones = set === 'a' ? ['F', 's', 'F', 'F'] : ['s', 'F', 's', 's']
  const g = fill('F')
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const X = qx * 16 + x
      const Y = qy * 16 + y
      // Courses: Y 0–12 and 13–31. Joints: X 0 and 19 in the first course, X 9 and 27 in the second.
      const course = Y < 13 ? 0 : 1
      const top = course === 0 ? 0 : 13
      const bottom = course === 0 ? 12 : 31
      const joints = course === 0 ? [0, 19] : [9, 27]
      const start = X >= joints[1] ? joints[1] : X >= joints[0] ? joints[0] : joints[1] - 32
      const end = (start === joints[1] ? joints[0] + 32 : joints[1]) - 1
      const stone = course * 2 + (start === joints[0] ? 0 : 1)
      if (Y === top || X === start || X === start + 32) g[y][x] = 'f'
      else if (Y === bottom || X === end || X === end - 32) g[y][x] = 'm'
      else if (Y === top + 1 || X === start + 1 || X === start + 33) g[y][x] = hash(seed, X, Y) < 0.75 ? 'S' : tones[stone]
      else {
        g[y][x] = tones[stone]
        if (hash(seed + 2, X, Y) < 0.018) g[y][x] = 'S'
        else if (hash(seed + 3, X, Y) < 0.05 && hash(seed + 4, X >> 1, Y >> 1) < 0.5) g[y][x] = 'm'
      }
    }
  }
  return g
}
// ---- Service passages: steel grating over a dark pit ----
function grate(seed) {
  const g = fill('K')
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (y === 0 || x === 0) g[y][x] = 't'
      else if (y === 15 || x === 15) g[y][x] = 'k'
      else if (y % 4 === 1) g[y][x] = hash(seed, x, y) < 0.18 ? 'I' : 'T'
      else if (y % 4 === 2) g[y][x] = 't'
      else if (x % 8 === 4) g[y][x] = 't'
      else if (hash(seed + 5, x, y) < 0.2) g[y][x] = 'k'
      if (seed === 2 && (y % 4 === 1 || y % 4 === 2) && hash(seed + 9, x, y) < 0.12) g[y][x] = 'r'
    }
  }
  return g
}
// ---- Walls: thick slate seen from above (dressed blocks in staggered courses; every variant shares the seams, so
// neighbouring walls join), and, where the floor lies below, the wall's concrete south face ----
function wallCap(seed) {
  // Large dark capstones (16 × 8, staggered by half), barely lit, so the walls read as mass and the rooms between them
  // stand out.
  const g = fill('d')
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const bx = (x + (Math.floor(y / 8) % 2) * 8) % 16
      const by = y % 8
      if ((by === 7 && hash(seed + 2, x, y) < 0.7) || (bx === 15 && hash(seed + 3, x, y) < 0.5)) g[y][x] = 'k'
      else if (hash(seed + 1, x >> 1, y >> 1) < 0.12 && hash(seed + 4, x, y) < 0.6) g[y][x] = 'D'
    }
  }
  if (seed === 2) for (const [x, y] of [[2, 3], [3, 4], [3, 5], [4, 5]]) g[y][x] = 'k' // a crack
  return g
}
function wallFace(seed) {
  const g = wallCap(seed)
  for (let x = 0; x < SIZE; x++) g[3][x] = 'k'
  for (let x = 0; x < SIZE; x++) g[4][x] = 'h' // the lit top edge of the face
  for (let y = 5; y < 14; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (x % 8 === 7) g[y][x] = 'g' // panel joint
      else if (y === 9) g[y][x] = 'g'
      else g[y][x] = y >= 12 ? (hash(seed + 4, x, y) < 0.5 ? 'g' : 'G') : hash(seed + 3, x, y) < 0.12 ? 'g' : 'G'
    }
  }
  for (let x = 0; x < SIZE; x++) { g[14][x] = x % 4 === 0 ? 'T' : 't'; g[15][x] = 'K' } // steel skirting, contact shadow
  return g
}
const faceStreak = () => {
  const g = wallFace(3)
  for (const [x, len] of [[3, 7], [4, 9], [11, 5]]) for (let y = 5; y < 5 + len; y++) g[y][x] = 'g'
  return stamp(g, ['..c.......c.....', '.ccc.c...ccc....'], 0, 12)
}
const faceLight = () => stamp(wallFace(5), ['.k............k.', 'tttttttttttttttt', 'tEEEEEECkkCEEEEt', 'tttttttttttttttt'], 0, 4)
const faceLamp = () => stamp(wallFace(6), ['.bBBb.', 'bYyYyb', 'byYYyb', 'bYyYyb', '.bkkb.'], 5, 5)
const faceNotice = () => stamp(wallFace(7), ['..R.......', '.PPPPPP...', '.qpppqq...', '.qqqqqqup.', '.qpppqquu.', '.pqqqqpuu.', '..pppp.u..'], 3, 5)
// ---- Sealed passage: a bulkhead plate with hazard chevrons, and its shuttered face ----
function sealed() {
  const g = fill('t')
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (x === 0 || y === 0) g[y][x] = 'T'
      else if (x === 15 || y === 15) g[y][x] = 'k'
      else if (x > 2 && x < 13 && y > 2 && y < 13) g[y][x] = (x + y) % 6 < 3 ? 'b' : 'k'
      else if ((x === 2 || x === 13) && (y === 2 || y === 13)) g[y][x] = 'I'
    }
  }
  return g
}
function sealedFace() {
  const g = sealed()
  for (let x = 0; x < SIZE; x++) { g[3][x] = 'k'; g[4][x] = 'I' }
  for (let y = 5; y < 12; y++) for (let x = 0; x < SIZE; x++) g[y][x] = x === 0 || x === 15 ? 'k' : y % 2 ? 'T' : 't'
  for (let y = 12; y < 14; y++) for (let x = 0; x < SIZE; x++) g[y][x] = (x + y) % 4 < 2 ? 'b' : 'k'
  for (let x = 0; x < SIZE; x++) { g[14][x] = 't'; g[15][x] = 'K' }
  return g
}
// ---- Shelving: steel archive shelving in 3/4 view, two shelves of boxes; end pieces carry the uprights ----
const BOX_TONES = [['P', 'q', 'p'], ['P', 'q', 'p'], ['h', 'G', 'g'], ['o', 'W', 'w'], ['P', 'q', 'p']]
function shelf(end, seed) {
  const g = fill('K')
  for (let x = 0; x < SIZE; x++) { g[0][x] = 'I'; g[1][x] = 'T'; g[2][x] = 't'; g[3][x] = 'k'; g[8][x] = 'T'; g[9][x] = 't'; g[14][x] = 'T'; g[15][x] = 'k' }
  const left = end === 'l' || end === 's'
  const right = end === 'r' || end === 's'
  const from = left ? 2 : 0
  const to = right ? 14 : 16
  for (const [top, bottom] of [[4, 8], [10, 14]]) {
    let x = from
    let n = seed * 7 + top
    while (x < to) {
      const width = 3 + Math.floor(hash(n, x, top) * 3)
      const [lit, body, dark] = BOX_TONES[Math.floor(hash(n + 1, x, top) * BOX_TONES.length)]
      const gap = hash(n + 2, x, top) < 0.15
      const short = hash(n + 3, x, top) < 0.35 ? 1 : 0
      for (let i = 0; i < width && x < to; i++, x++) {
        if (gap || i === width - 1) continue // the dark between boxes
        for (let y = top + short; y < bottom; y++) g[y][x] = y === top + short ? lit : i === 0 ? dark : body
        if (i === 1 && bottom - top - short > 2) g[top + short + 2][x] = body === 'q' && hash(n + 4, x, top) < 0.4 ? 'R' : 'k' // a label
      }
      n += 1
    }
  }
  if (left) for (let y = 0; y < 15; y++) { g[y][0] = 'I'; g[y][1] = 't' }
  if (right) for (let y = 0; y < 15; y++) { g[y][14] = 'T'; g[y][15] = 'k' }
  return g
}
// ---- Desk: a registry desk on the floor, with drawers and its shadow ----
function desk() {
  return stamp(floorQuad('a', 1, 1), [
    '................',
    '................',
    '.oooooooooooooo.',
    '.oWWWWWWWWWWWWw.',
    '.WWwWWWWWwWWWWw.',
    '.WWWWWwWWWWWWWw.',
    '.WWWWWWWWWWwWWw.',
    '.wwwwwwwwwwwwww.',
    '.Woooooooooooow.',
    '.WwwwkwwwwkwwwW.',
    '.WwBwkwwwwkwBwW.',
    '.WwwwkwwwwkwwwW.',
    '.wwwwwwwwwwwwww.',
    '.wk..........kw.',
    '..ffffffffffff..',
  ])
}
// ---- Doorway into the vault: a steel frame set in the wall, hazard stripes on the threshold ----
function doorFrame() {
  const g = fill('K')
  for (let x = 0; x < SIZE; x++) { g[0][x] = 'D'; g[1][x] = 'e'; g[2][x] = 'I'; g[3][x] = 't'; g[15][x] = 'K' }
  for (let y = 4; y < 13; y++) stamp(g, ['tIt..........tTk'], 0, y)
  for (let y = 13; y < 15; y++) for (let x = 0; x < SIZE; x++) g[y][x] = (x + y) % 4 < 2 ? 'B' : 'k'
  return g
}
// ---- Exit: a stairwell going down between two steel rails, its steps fading into the dark ----
function exitStairs() {
  const g = fill('K')
  const edges = ['h', 'G', 'g', 'D', 'd']
  const treads = ['G', 'g', 'D', 'd', 'k']
  for (let i = 0; i < 5; i++) {
    for (let x = 2; x < 14; x++) { g[i * 3][x] = edges[i]; g[i * 3 + 1][x] = treads[i]; g[i * 3 + 2][x] = 'k' }
  }
  for (let y = 0; y < SIZE; y++) { g[y][0] = 'd'; g[y][1] = 'T'; g[y][14] = 'T'; g[y][15] = 'd' }
  return g
}
function voidTile() {
  const g = fill('K')
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (hash(41, x, y) < 0.04) g[y][x] = 'k'
  return g
}
// ---- Decoration on the floor: wear only. Low contrast and flat, so it never reads as an object or an item ----
const DECOR_PAPERS = overlay(['..uuu...........', '..uguu..........', '...uuu...uu.....', '.........ugu....', '..........uu....'], 9)
const DECOR_STAIN = overlay(['.....mmm........', '...mmmmmmm......', '..mmmffmmmm.....', '..mmffffmmmm....', '...mmffmmmm.....', '....mmmmm..m....', '......mm........'], 4)
const DECOR_CRACK = overlay(['..f.............', '...f............', '...ff...........', '....fS..........', '.....f..........', '.....ff.........', '......fS........', '.......f...f....', '.......ffff.....', '........S.......'], 2)
const DECOR_DUST = overlay(['...........g....', '.........hgg....', '..S.....gGgSg...', '........kgk.....'], 10)
/** A pipe along a wall's face, drawn over the face so neighbouring runs join. */
const DECOR_PIPE = overlay(['tttttttttttttttt', 'IIIIIIITTIIIIIII', 'TTTTTTbBBbTTTTTT', 'ttttttkbbktttttt', '..k..........k..'], 9)
// ---- Props over a base: the terminal, the card catalogue, the ledger and its lamp, lost property, the vault door,
// the exit sign ----
const TERMINAL = overlay([
  '...hhhhhhhhhh...',
  '..hqqqqqqqqqqp..',
  '..hqkkkkkkkkqp..',
  '..hqkcEEcCckqp..',
  '..hqkcccccckqp..',
  '..hqkcCECcckqp..',
  '..hqkkkkkkkkqp..',
  '..hqqqqqqqqqqp..',
  '...pppppppppp...',
  '..kgggggggggggk.',
  '..khghghghghgkk.',
  '...kkkkkkkkkkk..',
])
const CATALOGUE = overlay([
  '................',
  '..ooooooooooooo.',
  '..oWWWWWWWWWWWw.',
  '..WoPowoPowoPow.',
  '..WoBowoBowoBow.',
  '..WWWwWWWwWWWww.',
  '..wwwwwwwwwwwww.',
  '..WoPowoPowoPow.',
  '..WoBowoBowoBow.',
  '..WWWwWWWwWWWww.',
  '..wwwwwwwwwwwww.',
  '..WoPowoPowoPow.',
  '..WoBowoBowoBow.',
  '..WWWwWWWwWWWww.',
  '..kkkkkkkkkkkkk.',
])
const LEDGER = overlay([
  '................',
  '...........bBb..',
  '..........bBBBb.',
  '..........bYYYb.',
  '...........yYy..',
  '.PPPPbPPPP..b...',
  '.PgpPbPgpP..b...',
  '.PPPPbPPPP..b...',
  '.PgpgbPgpP..b...',
  '.ppppbpppR.bbb..',
  '..kkkkkkk..kkk..',
])
const LOST_PROPERTY = overlay([
  '................',
  '......k.........',
  '.....k.k........',
  '.......k..ggg...',
  '..pP...k.ggggg..',
  '..oooooooooooo..',
  '..WwWWwWWwWWwW..',
  '..WWWWWWWWWWWW..',
  '..wwwwwwwwwwww..',
  '..WWWPPPPPWWWW..',
  '..WwWPkkkPWwWW..',
  '..WWWPPPPPWWWW..',
  '..wwwwwwwwwwww..',
  '..WWWWWWWWWWWW..',
  '...kkkkkkkkkkkk.',
])
const VAULT_LOCKED = overlay([
  '................',
  '.....tTTTTt.....',
  '...tTIIIIIITt...',
  '..tTIttttttITt..',
  '..TItbbbbbbtIT..',
  '.tItbBbbbbBbtIt.',
  '.TItBtbBBbtBtIT.',
  '.TItbbBkkBbbtITR',
  '.TItbbBkkBbbtITr',
  '.TItBtbBBbtBtIT.',
  '.tItbBbbbbBbtIt.',
  '..TItbbbbbbtIT..',
  '..tTIttttttITt..',
  '...tTIIIIIITt...',
  '.....tTTTTt.....',
])
const VAULT_OPEN = overlay([
  '................',
  '..TI............',
  '..TIt...........',
  '..TItb..........',
  '..TItB.....bbbb.',
  '..TItB..........',
  '..TItB.....bbbb.',
  '..TItB.......C..',
  '..TItB.....bbbb.',
  '..TItB..........',
  '..TItB.....bbbb.',
  '..TItb..........',
  '..TIt...........',
  '..TI............',
])
const EXIT_SIGN = overlay(['....kkkkkkkk....', '....kcEEEEck....', '....kcCEECck....', '....kccEEcck....', '....kkkkkkkk....'])
const RECORD = overlay(['....RR..........', '...pPPPPPPp.....', '...pPPgPPPp.....', '...pPgPPgPp.....', '...ppppppppk....', '....kkkkkkk.....'], 8)
const CLEARANCE_TAG = overlay(['..........b.....', '..........b.....', '.........bBBb...', '.........BkBB...', '.........BBBB...', '.........BBIB...', '.........bBBb...', '..........k.....'], 3)

// ---- The rooms (the multi-room pass): each part of the archive has its own floor, its own wall faces and its own
// light, so that entering one is seeing somewhere else. ----
/** A wall's south face in a room's own finish: `upper` and `lower` paint either side of a dado line. */
function themedFace(seed, upper, lower, dado) {
  const g = wallCap(seed)
  for (let x = 0; x < SIZE; x++) { g[3][x] = 'k'; g[4][x] = 'h' }
  for (let y = 5; y < 14; y++) for (let x = 0; x < SIZE; x++) {
    g[y][x] = y < 10 ? upper : lower
    if (y === 10) g[y][x] = dado
    if (hash(seed + 7, x, y) < 0.06) g[y][x] = y < 10 ? lower : 'k'
  }
  for (let x = 0; x < SIZE; x++) { g[14][x] = 'k'; g[15][x] = 'K' }
  return g
}
// Intake Hall: worn linoleum in a checker, green institutional paint, a security grille, signs, a clock.
function lino(seed) {
  const g = fill('l')
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const dark = ((x >> 3) + (y >> 3)) % 2 === 1
    g[y][x] = dark ? 'n' : x % 8 === 0 || y % 8 === 0 ? 'L' : 'l'
    if (x % 8 === 7 || y % 8 === 7) g[y][x] = dark ? 'k' : 'g'
    if (hash(seed, x, y) < 0.04) g[y][x] = dark ? 'g' : 'G'
  }
  if (seed === 2) for (const [x, y] of [[9, 2], [10, 3], [10, 4], [11, 5], [12, 5]]) g[y][x] = 'k'
  if (seed === 2) stamp(g, ['.mm..', 'mmmm.', '.mmm.'], 2, 11)
  return g
}
const faceIntake = () => themedFace(11, 'A', 'a', 'H')
const faceIntakeGrille = () => stamp(faceIntake(), ['TTTTTTTTTTTT', 'TUIUIUIUIUIT', 'TUIcIUIUIcIT', 'TUIUIUIUIUIT', 'TTTTTTTTTTTT', 'tBBBBBBBBBBt'], 2, 5)
const faceIntakeSign = () => stamp(faceIntake(), ['BBBBBBBBBBBB', 'BPPPPPPPPkPB', 'BPkkkkkkkkkB', 'BPPPPPPPPkPB', 'BBBBBBBBBBBB'], 2, 5)
const faceIntakeClock = () => stamp(faceIntake(), ['..bBBb..', '.bPPkPb.', 'bPPPkPPb', 'bPPPkkPb', 'bPPPPPPb', '.bPPPPb.', '..bBBb..'], 4, 5)
function hazard() {
  const g = floorQuad('a', 0, 0)
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (x < 3 || y > 12) g[y][x] = (x + y) % 6 < 3 ? 'H' : 'k'
  return g
}
// The Stacks: dark floorboards, wall-to-wall shelving, files spilled in the aisles.
function boards(seed) {
  const g = fill('w')
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const plank = x >> 2
    const joint = (y + plank * 5 + seed * 3) % 16 === 0
    g[y][x] = x % 4 === 3 || joint ? 'k' : x % 4 === 0 ? 'W' : 'w'
    if (hash(seed, x, y) < 0.05) g[y][x] = 'd'
  }
  return g
}
function faceStacks(seed) {
  const g = shelf('m', seed)
  for (let x = 0; x < SIZE; x++) { g[0][x] = 'k'; g[1][x] = 'h'; g[2][x] = 'W'; g[15][x] = 'K' }
  return g
}
const DECOR_SPILL = overlay(['................', '..........u.....', '...uu....uuu....', '..uuuu....u.....', '...uuuu.........', '....uu.....uu...', '..........uuu...', '...........u....'], 6)
// The Index Hall: parquet, card-catalogue drawers built into the walls, a dark window, a red runner to the Stacks.
function parquet(seed) {
  const g = fill('W')
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const block = ((x >> 2) + (y >> 2)) % 2
    const along = block ? x % 4 : y % 4
    g[y][x] = along === 3 ? 'k' : along === 0 ? 'W' : 'w'
    if (hash(seed, x, y) < 0.05) g[y][x] = 'd'
  }
  return g
}
const faceIndex = () => themedFace(13, 'o', 'W', 'B')
const faceIndexDrawers = () => stamp(faceIndex(), ['wwwwwwwwwwwwwwww', 'WoPoWoPoWoPoWoPo', 'WoBoWoBoWoBoWoBo', 'wwwwwwwwwwwwwwww', 'WoPoWoPoWoPoWoPo', 'WoBoWoBoWoBoWoBo', 'wwwwwwwwwwwwwwww', 'WWWWWWWWWWWWWWWW', 'kkkkkkkkkkkkkkkk'], 0, 5)
const faceIndexWindow = () => stamp(faceIndex(), ['oooooooooooo', 'oUUUUUoUUUUo', 'oUdUUUoUUUUo', 'oUUUUUoUUdUo', 'oooooooooooo', 'WWWWWWWWWWWW'], 2, 5)
const DECOR_RUNNER = overlay(['kkkkkkkkkkkkkkkk', 'xvvvvvvvvvvvvvvx', 'vvxvvvxvvvxvvvxv', 'vxvrvxvrvxvrvxvr', 'vvxvvvxvvvxvvvxv', 'xvvvvvvvvvvvvvvx', 'kkkkkkkkkkkkkkkk'], 5)
// The Forgotten Wing: cracked, oil-dark concrete and standing water, pipes, a broken wall, a hanging light, marks.
function wingFloor(seed) {
  const g = floorQuad('b', seed % 2, 1)
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (hash(seed + 30, x >> 1, y >> 1) < 0.18) g[y][x] = 'j'
  for (const [x, y] of [[2, 4], [3, 5], [4, 5], [5, 6], [5, 7], [6, 8], [9, 3], [10, 2], [11, 2]]) g[y][x] = 'k'
  if (seed === 2) stamp(g, ['...UUUU...', '.UUUUUUUU.', 'UUUTUUUUUU', 'UUUUUUUTUU', '.UUUUUUUU.', '...UUUU...'], 3, 8)
  return g
}
const faceWing = (seed) => themedFace(seed, 'g', 'j', 'k')
const faceWingPipes = () => stamp(faceWing(21), ['tttttttttttttttt', 'IIIITTTTTTTTIIII', 'TTTbTTTTTTTTbTTT', 'tttbttttttttbttt', '................', 'tttttt.RRR.ttttt', 'TTTTTT.RkR.TTTTT', 'tttttt.RRR.ttttt'], 0, 5)
const faceWingHole = () => stamp(faceWing(22), ['....hhhhh.......', '...hKKKKKh......', '..hKbKKbKKh.....', '..hKbKKbKKKh....', '...hKKKKKKh.....', '....hhKKhh......', '......hh........'], 3, 5)
const faceWingTube = () => stamp(faceWing(23), ['.k..........k...', '.k...........k..', 'ttttttt.......k.', 'XXXXCtt........k', 'tttttttt.......t', '........tXXXXXCt', '.........ttttttt'], 0, 5)
const faceWingMarks = () => stamp(faceWing(24), ['.h.h.h.h........', '.h.h.h.h.h.h....', '.hhhhhhhh.h.....', '.h.h.h.h.h.h....', '..........rr....', '.........rrrr...', '.........rrr.r..', '..........r.....'], 1, 5)
const DECOR_CABLES = overlay(['k...............', '.kk.............', '...kkt..........', '.....tkk.....kk.', '.......ktk..k..k', '.........kkkk...'], 8)
// The Registry Office: worn carpet, wood panelling, steel files, an amber sconce, a portrait with its eyes scratched out.
function carpet(seed) {
  const g = fill('V')
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const d = (Math.abs((x % 8) - 4) + Math.abs((y % 8) - 4))
    if (d === 3) g[y][x] = 'x'
    else if (d === 0) g[y][x] = 'v'
    if (hash(seed, x, y) < (seed === 2 ? 0.12 : 0.03)) g[y][x] = 'u'
  }
  return g
}
const faceRegistry = () => themedFace(15, 'W', 'w', 'o')
const faceRegistryFiles = () => stamp(faceRegistry(), ['kkkkkkkkkkkkkkkk', 'TIIITIIITIIITIIT', 'TtPtTtPtTtPtTtPt', 'TtItTtItTtItTtIt', 'TIIITIIITIIITIIT', 'TtPtTtPtTtPtTtPt', 'TtItTtItTtItTtIt', 'TTTTTTTTTTTTTTTT', 'kkkkkkkkkkkkkkkk'], 0, 5)
const faceRegistrySconce = () => stamp(faceRegistry(), ['..bBBb..', '.bYYYYb.', '.byYYyb.', '..byyb..', '...bb...', '...bb...'], 4, 5)
const faceRegistryPortrait = () => stamp(faceRegistry(), ['BBBBBBBB', 'BdddddkB', 'BddqqddB', 'BdkkkkdB', 'BdqqqqdB', 'BddqqddB', 'BdpqqpdB', 'BBBBBBBB'], 4, 5)
// The Restricted Vault: raised steel plate, safe-deposit boxes, caged red lamps, hazard stripes round the door.
function plate(seed) {
  const g = fill('i')
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    if ((x + (y >> 2) * 2) % 4 === 1 && y % 4 === 1) { g[y][x] = 'M'; if (x + 1 < SIZE) g[y][x + 1] = 't' }
    if (x === 0 || y === 0) g[y][x] = 't'
    if (seed === 2 && y > 12) g[y][x] = (x + y) % 4 < 2 ? 'O' : 'k'
  }
  return g
}
const faceVault = () => themedFace(17, 'T', 't', 'I')
const faceVaultLockers = () => stamp(faceVault(), ['kkkkkkkkkkkkkkkk', 'TIIkTIIkTIIkTIIk', 'TtBkTtBkTtBkTtBk', 'kkkkkkkkkkkkkkkk', 'TIIkTIIkTIIkTIIk', 'TtBkTtBkTtBkTtBk', 'kkkkkkkkkkkkkkkk', 'TTTTTTTTTTTTTTTT'], 0, 5)
const faceVaultLamp = () => stamp(faceVault(), ['...tttt...', '..tOQQOt..', '..tQQQQt..', '..tOQQOt..', '...tttt...', '....tt....'], 3, 5)
const faceVaultStripe = () => {
  const g = faceVault()
  for (let y = 10; y < 14; y++) for (let x = 0; x < SIZE; x++) g[y][x] = (x + y) % 4 < 2 ? 'H' : 'k'
  for (const x of [2, 7, 12]) g[6][x] = 'I'
  return g
}
function shelfVault() {
  const g = fill('t')
  for (let x = 0; x < SIZE; x++) { g[0][x] = 'I'; g[1][x] = 'T'; g[15][x] = 'K' }
  for (let y = 2; y < 15; y++) { g[y][0] = 'I'; g[y][15] = 'k' }
  for (const top of [3, 9]) for (let x = 2; x < 14; x++) for (let y = top; y < top + 5; y++) g[y][x] = y === top ? 'M' : x % 4 === 1 ? 'k' : y === top + 2 && x % 4 === 3 ? 'B' : 'i'
  return g
}
// Doorways: a steel frame and sill where a passage goes through a wall.
const DECOR_THRESHOLD_V = overlay(['ItttttttttttttTI', 'IIIIIIIIIIIIIIII', 'tk............kt', 'I..............I', 'T..............T', 'I..............I', 'T..............T', 'I..............I', 'T..............T', 'I..............I', 'T..............T', 'I..............I', 'T..............T', 'I..............I', 'tk............kt', 'IIIIIIIIIIIIIIII'])
const DECOR_THRESHOLD_H = overlay(['IIITITITITITITII', 'ItkkkkkkkkkkkkkI', 'I...............', 'I...............', 'I...............', 'I...............', 'I...............', 'I...............', 'I...............', 'I...............', 'I...............', 'I...............', 'I...............', 'I...............', 'ItkkkkkkkkkkkkkI', 'IIITITITITITITII'])
/** Every tile in the atlas, in order: [name, grid rows]. Overlays have transparent pixels. */
export const TILES = [
  ['floor-a00', toRows(floorQuad('a', 0, 0))],
  ['floor-a10', toRows(floorQuad('a', 1, 0))],
  ['floor-a01', toRows(floorQuad('a', 0, 1))],
  ['floor-a11', toRows(floorQuad('a', 1, 1))],
  ['floor-b00', toRows(floorQuad('b', 0, 0))],
  ['floor-b10', toRows(floorQuad('b', 1, 0))],
  ['floor-b01', toRows(floorQuad('b', 0, 1))],
  ['floor-b11', toRows(floorQuad('b', 1, 1))],
  ['grate', toRows(grate(1))],
  ['grate-b', toRows(grate(2))],
  ['wall', toRows(wallCap(1))],
  ['wall-b', toRows(wallCap(2))],
  ['wall-face', toRows(wallFace(1))],
  ['wall-face-b', toRows(wallFace(2))],
  ['wall-face-streak', toRows(faceStreak())],
  ['wall-face-light', toRows(faceLight())],
  ['wall-face-lamp', toRows(faceLamp())],
  ['wall-face-notice', toRows(faceNotice())],
  ['sealed', toRows(sealed())],
  ['sealed-face', toRows(sealedFace())],
  ['shelf-l', toRows(shelf('l', 1))],
  ['shelf-m', toRows(shelf('m', 2))],
  ['shelf-m-b', toRows(shelf('m', 3))],
  ['shelf-r', toRows(shelf('r', 4))],
  ['shelf-s', toRows(shelf('s', 5))],
  ['desk', toRows(desk())],
  ['door', toRows(doorFrame())],
  ['exit', toRows(exitStairs())],
  ['void', toRows(voidTile())],
  ['decor-papers', DECOR_PAPERS],
  ['decor-stain', DECOR_STAIN],
  ['decor-crack', DECOR_CRACK],
  ['decor-dust', DECOR_DUST],
  ['decor-pipe', DECOR_PIPE],
  ['prop-terminal', TERMINAL],
  ['prop-catalogue', CATALOGUE],
  ['prop-ledger', LEDGER],
  ['prop-lost-property', LOST_PROPERTY],
  ['prop-vault-locked', VAULT_LOCKED],
  ['prop-vault-open', VAULT_OPEN],
  ['prop-exit-sign', EXIT_SIGN],
  ['item-record', RECORD],
  ['item-clearance-tag', CLEARANCE_TAG],
  ['floor-intake', toRows(lino(1))],
  ['floor-intake-b', toRows(lino(2))],
  ['floor-hazard', toRows(hazard())],
  ['face-intake', toRows(faceIntake())],
  ['face-intake-grille', toRows(faceIntakeGrille())],
  ['face-intake-sign', toRows(faceIntakeSign())],
  ['face-intake-clock', toRows(faceIntakeClock())],
  ['floor-stacks', toRows(boards(1))],
  ['floor-stacks-b', toRows(boards(2))],
  ['face-stacks', toRows(faceStacks(6))],
  ['face-stacks-b', toRows(faceStacks(7))],
  ['decor-spill', DECOR_SPILL],
  ['floor-index', toRows(parquet(1))],
  ['floor-index-b', toRows(parquet(2))],
  ['face-index', toRows(faceIndex())],
  ['face-index-drawers', toRows(faceIndexDrawers())],
  ['face-index-window', toRows(faceIndexWindow())],
  ['decor-runner', DECOR_RUNNER],
  ['floor-wing', toRows(wingFloor(1))],
  ['floor-wing-b', toRows(wingFloor(2))],
  ['face-wing-pipes', toRows(faceWingPipes())],
  ['face-wing-hole', toRows(faceWingHole())],
  ['face-wing-tube', toRows(faceWingTube())],
  ['face-wing-marks', toRows(faceWingMarks())],
  ['decor-cables', DECOR_CABLES],
  ['floor-registry', toRows(carpet(1))],
  ['floor-registry-b', toRows(carpet(2))],
  ['face-registry', toRows(faceRegistry())],
  ['face-registry-files', toRows(faceRegistryFiles())],
  ['face-registry-sconce', toRows(faceRegistrySconce())],
  ['face-registry-portrait', toRows(faceRegistryPortrait())],
  ['floor-vault', toRows(plate(1))],
  ['floor-vault-b', toRows(plate(2))],
  ['face-vault-lockers', toRows(faceVaultLockers())],
  ['face-vault-lamp', toRows(faceVaultLamp())],
  ['face-vault-stripe', toRows(faceVaultStripe())],
  ['shelf-vault', toRows(shelfVault())],
  ['decor-threshold-v', DECOR_THRESHOLD_V],
  ['decor-threshold-h', DECOR_THRESHOLD_H],
]
/** Columns in the atlas. */
export const ATLAS_COLUMNS = 8
