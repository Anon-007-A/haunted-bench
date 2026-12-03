// Haunted Bench headquarters art (the game experience pass): the night reception, its registrar, and the archive lift
// used by the dispatch sequence. Original pixel art, drawn for this project as code (shapes and a fixed hash) and as
// hand-made letter grids. One letter per pixel, from PALETTE; '.' is transparent.
//
//   lobby-back.png    320 × 144  the reception room: wall, wainscot, floor, lift, filing cabinets, the company plaque,
//                                the clock, the notice board, the archive door (opaque)
//   lobby-front.png   320 × 144  the reception desk and what is on it, drawn over the registrar (transparent elsewhere)
//   registrar.png      96 × 48   the night registrar, 32 × 48 frames: 0 still, 1 blinking, 2 speaking
//   lift.png          128 × 88   the archive lift: its lit shaft (64 × 88), then the left and right doors (32 × 88 each)
//   apparition.png     64 × 48   the Redactor as the recording glimpses it, 32 × 48 frames: 0 still, 1 turned
export const PALETTE = {
  K: '#07080a', k: '#0e1013', d: '#181b1f', D: '#22272c', e: '#323840',
  v: '#18201c', V: '#1f2a24', x: '#2a3830', // wallpaper: damp green
  w: '#2a1f17', W: '#45311f', o: '#6a4c2e', O: '#8a6740', // wood
  f: '#121518', F: '#22282a', s: '#2a3133', S: '#3a4342', // floor
  t: '#323a42', T: '#56626c', I: '#8b98a0', // steel
  u: '#4a463b', p: '#857659', q: '#a89571', P: '#cdbb92', // paper
  b: '#5d4826', B: '#a98140', n: '#d2a95c', // brass
  r: '#4a1c18', R: '#8e332a', // rust
  y: '#d99a45', Y: '#f4d48c', // amber light
  c: '#1f3a30', C: '#4c7a63', E: '#9fd4a8', // CRT green
  g: '#2b3033', G: '#3b4245', h: '#566064', // concrete
  // the registrar
  H: '#1c1a19', j: '#2d343a', J: '#1f2428', i: '#45505a', // hair; suit
  Z: '#cdbba4', z: '#a08d79', m: '#6e5f52', // skin, shade, deep shade
  l: '#3c4a42', L: '#b7e4c0', // lens, lens glint
  M: '#6a3a34', N: '#2a1414', // mouth, open mouth
  X: '#bcb3a2', Q: '#7f786c', // shirt
  A: '#6e2a24', a: '#4a1c18', // tie
}
const hash = (seed, x, y) => {
  let h = (seed * 374761393 + x * 668265263 + y * 2147483647) >>> 0
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
/** A canvas of letters. */
export function canvas(w, h, letter = '.') {
  const g = Array.from({ length: h }, () => Array(w).fill(letter))
  const inside = (x, y) => x >= 0 && y >= 0 && x < w && y < h
  return {
    w, h, g,
    set(x, y, ch) { if (inside(x, y) && ch !== '.') g[y][x] = ch },
    rect(x, y, rw, rh, ch) { for (let j = y; j < y + rh; j++) for (let i = x; i < x + rw; i++) this.set(i, j, ch) },
    hline(x, y, len, ch) { this.rect(x, y, len, 1, ch) },
    vline(x, y, len, ch) { this.rect(x, y, 1, len, ch) },
    stamp(x, y, rows) { rows.forEach((row, j) => [...row].forEach((ch, i) => this.set(x + i, y + j, ch))) },
    rows() { return g.map((r) => r.join('')) },
  }
}

// ---- The room behind the desk ----
function lobbyBack() {
  const c = canvas(320, 144, 'v')
  // Ceiling, and the two strip lights (the left one is failing; its glow flickers on the page).
  c.rect(0, 0, 320, 8, 'k')
  c.hline(0, 8, 320, 'd')
  for (const [x0, len] of [[34, 44], [138, 48]]) {
    c.rect(x0, 2, len, 4, 't'); c.hline(x0, 2, len, 'T')
    c.hline(x0 + 2, 4, len - 4, 'E')
    if (x0 === 34) c.rect(x0 + 16, 4, 6, 1, 'C')
  }
  // Wallpaper: damp green in vertical bands, a picture rail, peeling seams, and water running down from the ceiling.
  for (let y = 9; y < 80; y++) for (let x = 0; x < 320; x++) {
    if (x % 12 === 0 || x % 12 === 1) c.set(x, y, 'V')
    if (x % 12 === 6 && hash(3, x, y >> 2) < 0.5) c.set(x, y, 'x')
    if (hash(7, x >> 3, y >> 3) < 0.08 && hash(8, x, y) < 0.5) c.set(x, y, 'd')
  }
  c.hline(0, 14, 320, 'w'); c.hline(0, 15, 320, 'W')
  for (const [x, len] of [[236, 38], [101, 20], [276, 12]]) for (let y = 16; y < 16 + len; y++) { c.set(x, y, 'd'); if (hash(2, x, y) < 0.6) c.set(x + 1, y, 'd') }
  // Wainscot: dark panelling with a lit top rail.
  c.hline(0, 80, 320, 'O'); c.hline(0, 81, 320, 'o')
  c.rect(0, 82, 320, 18, 'W')
  for (let x = 4; x < 320; x += 26) { c.rect(x, 85, 20, 12, 'w'); c.rect(x + 1, 86, 18, 10, 'W'); c.hline(x + 1, 86, 18, 'o') }
  c.rect(0, 100, 320, 3, 'w'); c.hline(0, 102, 320, 'k')
  // Floor: worn tiles running away from the viewer, lines converging on the room's centre.
  for (let y = 103; y < 144; y++) {
    const depth = (y - 103) / 41
    const tileW = 14 + depth * 14
    const band = Math.floor(Math.log2(1 + (y - 103) / 4) * 2)
    for (let x = 0; x < 320; x++) {
      const col = Math.floor((x - 160) / tileW + 100)
      const seamX = Math.abs(((x - 160) / tileW) - Math.round((x - 160) / tileW)) * tileW < 0.6
      let ch = (col + band) % 2 ? 'F' : 's'
      if (seamX) ch = 'f'
      if (hash(5, x, y) < 0.02) ch = 'S'
      if (hash(6, x >> 2, y >> 1) < 0.05) ch = 'f'
      c.set(x, y, ch)
    }
    if ([104, 108, 113, 119, 126, 134, 143].includes(y)) c.hline(0, y, 320, 'f')
  }
  // The desk's shadow on the floor, and the light pooled in front of it (drawn by the page).
  for (let y = 138; y < 144; y++) for (let x = 100; x < 236; x++) if (hash(9, x, y) < 0.85) c.set(x, y, 'f')

  // ---- The archive lift, left ----
  c.rect(14, 20, 62, 82, 'b')
  c.rect(16, 22, 58, 80, 'B'); c.rect(17, 23, 56, 79, 'b')
  c.rect(19, 25, 52, 77, 'k')
  c.rect(20, 26, 25, 76, 't'); c.rect(46, 26, 24, 76, 't')
  for (const x of [20, 46]) { c.vline(x, 26, 76, 'T'); c.vline(x + 1, 26, 76, 'I') }
  for (const x of [32, 58]) for (let y = 30; y < 100; y += 10) { c.set(x, y, 'T'); c.set(x + 1, y + 1, 'd') }
  c.vline(45, 26, 76, 'K')
  // Its floor indicator: a brass arc with its needle pointing past the last printed floor.
  c.stamp(30, 10, ['....bbbbbbbbbbb....', '..bbBnnnnnnnnnBbb..', '.bBnkkkkkkkkkkknBb.', 'bBnkk.R.......kknBb', 'bBnkkkRR.......knBb', 'bbbbbbbbbbbbbbbbbbb'].map((r) => r.replace(/\./g, 'k')))
  // The call panel with its lamp (the lamp is lit on the page).
  c.rect(78, 50, 6, 16, 'b'); c.rect(79, 51, 4, 14, 'B'); c.rect(80, 54, 2, 2, 'r'); c.rect(80, 59, 2, 2, 'k')

  // ---- Filing cabinets ----
  for (const x0 of [90, 106]) {
    c.rect(x0, 50, 15, 52, 'k'); c.rect(x0 + 1, 51, 13, 50, 't'); c.hline(x0 + 1, 51, 13, 'T')
    for (let d = 0; d < 4; d++) {
      const y = 53 + d * 12
      c.rect(x0 + 2, y, 11, 10, 'T'); c.hline(x0 + 2, y, 11, 'I'); c.hline(x0 + 2, y + 9, 11, 'g')
      c.rect(x0 + 5, y + 2, 5, 2, 'P'); c.hline(x0 + 6, y + 6, 3, 'I'); c.set(x0 + 7, y + 6, 'k')
    }
  }
  // One drawer left open, papers lifting out of it.
  c.rect(105, 77, 16, 3, 'q'); c.stamp(106, 73, ['.PP..P.....', 'PPqP.PqP.P.', 'qPPqPPPqPP.'])
  c.stamp(96, 101, ['uu...', '.uuu.'])

  // ---- The company plaque (its words are page text) ----
  c.rect(122, 20, 78, 22, 'b')
  c.rect(123, 21, 76, 20, 'B'); c.hline(123, 21, 76, 'n')
  c.rect(126, 24, 70, 14, 'k')
  for (const [x, y] of [[124, 22], [197, 22], [124, 39], [197, 39]]) c.set(x, y, 'b')

  // ---- The clock: it has stopped at seventeen minutes past three ----
  c.stamp(214, 20, [
    '....bbbbbbb....',
    '..bbBBBBBBBbb..',
    '.bBPPPPkPPPPBb.',
    '.bPPPPPkPPPPPb.',
    'bBPPPPPkPPPPPBb',
    'bPkPPPPkPPPPkPb',
    'bPPPPPPkPPPPPPb',
    'bPPPPPPkkkkPPPb',
    'bPPPPPPPPPPPPPb',
    'bPkPPPPPPPPPkPb',
    'bBPPPPPPPPPPPBb',
    '.bPPPPPPPPPPPb.',
    '.bBPPPPkPPPPBb.',
    '..bbBBBBBBBbb..',
    '....bbbbbbb....',
  ])

  // ---- The notice board: memos, a staff rota, and one page with everything blacked out ----
  c.rect(240, 30, 40, 32, 'w'); c.rect(241, 31, 38, 30, 'o')
  for (let y = 32; y < 60; y++) for (let x = 242; x < 278; x++) if (hash(11, x, y) < 0.25) c.set(x, y, 'W')
  c.stamp(244, 33, ['.R.......', 'PPPPPPP..', 'PuuuuuP..', 'PPPPPPP..', 'PuuuPPP..', 'PPPPPPP..', 'PuuuuPP..', 'PPPPPPP..', 'qqqqqqq..'])
  c.stamp(256, 35, ['...R.....', 'qPPPPPPPq', 'PkkkkkkkP', 'PPPPPPPPP', 'PkkkkPkkP', 'PPPPPPPPP', 'PkkkkkkkP', 'PkkPPPPPP', 'PPPPPPPPP', 'qqqqqqqqq'])
  c.stamp(266, 47, ['..R....', 'qqqqqq.', 'qpppqq.', 'qqqqqq.', 'qppqqq.', 'qqqqqq.'])
  c.stamp(246, 47, ['.R.....', 'PPPPP..', 'PEPEP..', 'PPPPP..', 'PEPPP..', 'PPPPP..'].map((r) => r.replace(/E/g, 'u')))

  // ---- The archive door, right: steel, riveted, taped across ----
  c.rect(288, 22, 30, 80, 'k'); c.rect(290, 24, 26, 78, 't'); c.hline(290, 24, 26, 'T')
  for (let y = 28; y < 98; y += 8) { c.set(292, y, 'I'); c.set(313, y, 'I') }
  c.rect(296, 34, 14, 10, 'k'); c.rect(297, 35, 12, 8, 'c'); c.hline(297, 35, 12, 'C')
  c.rect(296, 52, 14, 6, 'R'); c.hline(297, 54, 12, 'P'); c.hline(297, 55, 9, 'r')
  c.rect(310, 64, 3, 6, 'B')
  for (let y = 84; y < 94; y++) for (let x = 288; x < 318; x++) if ((x + y) % 6 < 3) c.set(x, y, 'B'); else c.set(x, y, 'k')
  return c
}

// ---- The desk and what is on it ----
function lobbyFront() {
  const c = canvas(320, 144)
  // The reception desk: a long wooden counter, lit along its top, brass trim, panelled front.
  c.rect(104, 90, 132, 2, 'O'); c.rect(104, 92, 132, 5, 'o'); c.hline(104, 96, 132, 'W')
  c.rect(106, 97, 128, 41, 'W')
  c.hline(106, 98, 128, 'B'); c.hline(106, 99, 128, 'b')
  for (let x = 110; x < 230; x += 30) { c.rect(x, 104, 24, 28, 'w'); c.rect(x + 1, 105, 22, 26, 'W'); c.hline(x + 1, 105, 22, 'o'); c.rect(x + 3, 108, 18, 20, 'w') }
  c.rect(106, 136, 128, 3, 'k')
  // The nameplate on the counter's front (its words are page text).
  c.rect(148, 112, 44, 9, 'b'); c.rect(149, 113, 42, 7, 'B'); c.hline(149, 113, 42, 'n'); c.rect(151, 115, 38, 3, 'b')
  // The terminal: an old beige CRT, its screen lit green.
  c.rect(112, 62, 30, 26, 'p'); c.rect(113, 63, 28, 24, 'q'); c.hline(113, 63, 28, 'P')
  c.rect(116, 66, 22, 16, 'k'); c.rect(117, 67, 20, 14, 'c')
  for (const [y, len] of [[69, 12], [72, 16], [75, 9], [78, 14]]) c.hline(119, y, len, 'C')
  c.hline(119, 69, 5, 'E'); c.set(133, 78, 'E')
  c.rect(122, 88, 10, 2, 'p'); c.rect(114, 90, 26, 3, 'g'); for (let x = 115; x < 139; x += 2) c.set(x, 91, 'h')
  // The file, on the counter where the registrar can push it across: manila, clipped, stamped in red.
  c.stamp(150, 86, ['.....BB...........', '..qqqBBqqqqqqqqqq.', '.qPPPPPPPPPPPPPPPq', '.qPPRRRRPPPPPPPPPq', '.qPPRPPRPPkkkkPPPq', '.qPPRRRRPPPPPPPPPq', 'qqqqqqqqqqqqqqqqq.'])
  // The telephone, its line lamp lit.
  c.stamp(196, 82, ['..kKKKKKKk..', '.kKkkkkkkKk.', 'kK.......Kk.', '..kkkkkkkk..', '.kttttttttk.', '.ktIRtTTttk.', '.kttttttttk.', '.kkkkkkkkkk.'])
  // The desk lamp, its brass shade throwing light down on the counter.
  c.stamp(212, 62, ['....bbbb....', '...bBBBBb...', '..bBnnnnBb..', '.bBnnnnnnBb.', 'bbbbbbbbbbbb', '..yYYYYYYy..', '.....bb.....', '.....bb.....', '.....bb.....', '.....bb.....', '.....bb.....', '.....bb.....', '.....bb.....', '.....bb.....', '.....bb.....', '.....bb.....', '.....bb.....', '.....bb.....', '.....bb.....', '.....bb.....', '.....bb.....', '.....bb.....', '...bbbbbb...', '..bBBBBBBb..', '..bbbbbbbb..'])
  // A mug gone cold, and a pen.
  c.stamp(184, 85, ['.qqqq.', 'qPPPPq', 'qPPPPqq', 'qPPPPq.', '.qqqq.'])
  c.hline(143, 91, 6, 'k')
  return c
}

// ---- The night registrar: gaunt, pale, round spectacles holding the terminal's green, a high dark suit and a rust
// tie, a brass pin. Seen from the waist up over the counter, hands folded on it ----
const HEAD = (eyes, mouth) => [
  '................................',
  '................................',
  '............oooooooo............',
  '..........ooHHHHHHHHoo..........',
  '.........oHHjjHHHHHHHHo.........',
  '.........oHjHHHHHHHHHHo.........',
  '.........oHHZZZZZZZZHHo.........',
  '.........oZZZZZZZZZZZzo.........',
  '.........oZbbbbzzbbbbzo.........',
  '.........oZbLlbbbbLlbzo.........',
  `.........oZb${eyes}bZZb${eyes}bzo.........`,
  '.........oZbbbbZZbbbbzo.........',
  '.........oZmmZZzzZZmmzo.........',
  '.........oZZZZZzzZZZZzo.........',
  '.........ozZZZZmmZZZZzo.........',
  `.........ozZZZ${mouth}ZZzzo.........`,
  '.........omzZZZZZZZZzmo.........',
  '..........omzZZZZZZzmo..........',
  '...........omzzzzzzmo...........',
  '.............omzzzmo............',
]
const BODY = [
  '...........oXXmzzmXXo...........',
  '........ooJJXXXAAXXXJJoo........',
  '......ooJJjJJXQAAQXJJjJJoo......',
  '.....oJJijJJJJXAaXJJJJjiJJo.....',
  '.....oJijJJJJJJAaJJJJJJjiJo.....',
  '.....oJijJJnJJJAaJJJJJJjiJo.....',
  '.....oJijJJJJJJAaJJJJJJjiJo.....',
  '.....oJijJJJJJJAaJJJJJJjiJo.....',
  '.....oJijJJJJJJAaJJJJJJjiJo.....',
  '.....oJijJJJJJJAaJJJJJJjiJo.....',
  '....oZZzjJJJJJJAaJJJJJJjzZZo....',
  '....oZZZzJJJJJJJJJJJJJJzZZZo....',
  ...Array(16).fill('.....oJJJJJJJJJJJJJJJJJJJJo.....'),
]
export const REGISTRAR_FRAMES = [
  [...HEAD('lK', 'MMMM'), ...BODY],
  [...HEAD('mm', 'MMMM'), ...BODY],
  [...HEAD('lK', 'MNNM'), ...BODY],
]

// ---- The archive lift for the dispatch sequence: the cage lit by one red lamp, and its two doors ----
function liftShaft() {
  const c = canvas(64, 88, 'k')
  c.rect(0, 0, 64, 6, 'b'); c.hline(0, 5, 64, 'B')
  for (let y = 6; y < 80; y++) for (let x = 2; x < 62; x++) c.set(x, y, (x % 8 === 0) ? 't' : y % 10 === 0 ? 'd' : 'K')
  c.rect(28, 8, 8, 4, 'r'); c.rect(30, 9, 4, 2, 'R')
  c.rect(0, 80, 64, 8, 't'); c.hline(0, 80, 64, 'T'); for (let x = 0; x < 64; x += 4) c.set(x, 84, 'k')
  c.vline(0, 0, 88, 'b'); c.vline(63, 0, 88, 'b')
  return c
}
function liftDoor(side) {
  const c = canvas(32, 88, 't')
  c.vline(side === 'left' ? 0 : 31, 0, 88, 'T')
  c.vline(side === 'left' ? 1 : 30, 0, 88, 'I')
  c.vline(side === 'left' ? 31 : 0, 0, 88, 'K')
  for (let y = 6; y < 84; y += 12) { c.set(side === 'left' ? 14 : 17, y, 'T'); c.set(side === 'left' ? 15 : 18, y + 1, 'd') }
  c.rect(4, 40, 24, 2, 'g')
  return c
}


// ---- The apparition (presentation only): the Redactor as the recording glimpses it. A tall, stooped shape of ink and
// torn paper, its face a blank sheet crossed out by a black bar, arms too long, fingers like nibs, the hem of it
// dissolving into strips of redacted paper. Two frames: still, and the head turned. ----
const APPARITION_STILL = [
  '................................',
  '................................',
  '.............kkkkk..............',
  '...........kkPPPPPkk............',
  '..........kPPPqPPPPPk...........',
  '..........kPPPPPPPqPk...........',
  '.........kPqPPPPPPPPPk..........',
  '.........kKKKKKKKKKKKk..........',
  '.........kKKKKKKKKKKKk..........',
  '.........kPPPPPPqPPPPk..........',
  '.........kPPqPPPPPPRPk..........',
  '..........kPPPPPPPRPk...........',
  '...........kkqPPPPkk............',
  '.............kKKKk..............',
  '..........kkKKKKKKKkk...........',
  '........kKKKKKdKKKKKKKk.........',
  '.......kKKKdKKKKKKKdKKKk........',
  '......kKKKKKKKKKKKKKKKKKk.......',
  '......kKKdKKKKKKKKKKKdKKk.......',
  '.....kKKKkKKKKKdKKKKKkKKKk......',
  '.....kKKk.kKKKKKKKKKKk.kKKk.....',
  '.....kKKk.kKKKdKKKKKKk.kKKk.....',
  '....kKKk..kKKKKKKKKKKk..kKKk....',
  '....kKKk..kKKKKKKdKKKk..kKKk....',
  '....kKKk..kKKKKKKKKKKk..kKKk....',
  '....kKk...kKdKKKKKKKKk...kKk....',
  '....kKk...kKKKKKKKKKKk...kKk....',
  '...kKKk...kKKKKKKKKdKk...kKKk...',
  '...kKk....kKKKKKKKKKKk....kKk...',
  '...kKk....kKKKKKKKKKKk....kKk...',
  '..kKKk....kKKKKdKKKKKk....kKKk..',
  '..kK.Kk...kKKKKKKKKKKk...kK.Kk..',
  '..k..kK...kKKKKKKKKKKk...Kk..k..',
  '..k...k...kKKKKKKKKKKk...k...k..',
  '..........kKPKKKKPKKKk..........',
  '..........kPPKKKKPPKKk..........',
  '.........kKPPKKKKPPKKKk.........',
  '.........kKqPKKdKKPqKKk.........',
  '.........kKKPKKKKKPKKKk.........',
  '........kKKKKKKKKKKKKKKk........',
  '........kKqKKPKKKKqKPKKk........',
  '........k.KK.PKK.KK.PK.k........',
  '..........K..P.K..K..P..........',
  '..........K....K..K.............',
  '...............K................',
  '................................',
  '................................',
  '................................',
]
const APPARITION_TURNED = APPARITION_STILL.map((row, y) => {
  if (y >= 2 && y <= 12) return '.' + row.slice(0, 31) // the head turned, a pixel aside
  return row
})

export function art() {
  const lift = canvas(128, 88)
  lift.stamp(0, 0, liftShaft().rows())
  lift.stamp(64, 0, liftDoor('left').rows())
  lift.stamp(96, 0, liftDoor('right').rows())
  const registrar = canvas(96, 48)
  REGISTRAR_FRAMES.forEach((frame, i) => registrar.stamp(i * 32, 0, frame))
  const apparition = canvas(64, 48)
  apparition.stamp(0, 0, APPARITION_STILL)
  apparition.stamp(32, 0, APPARITION_TURNED)
  return [
    ['apparition.png', apparition],
    ['lobby-back.png', lobbyBack()],
    ['lobby-front.png', lobbyFront()],
    ['registrar.png', registrar],
    ['lift.png', lift],
  ]
}
