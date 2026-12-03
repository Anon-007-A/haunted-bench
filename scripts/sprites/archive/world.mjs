// THE NULL ARCHIVE, the expanded archive's environment art: original pixel art drawn by code for this project.
//
// Scale: one map tile is 40 × 40 source pixels, drawn at 2× (80 CSS pixels) on desktop and 1× on phones, the same pixel
// density as the courier (32 × 48 at 2×). Everything is deterministic: textures come from a fixed hash of the sprite's
// name and the pixel, never from Math.random, so the files rebuild byte for byte.
//
// Two sheets:
//   ground.png   40 × 40 cells. Floors, wall caps and wall faces: everything flat, drawn under the courier.
//   objects.png  40 × 64 cells. Things that stand up out of the floor: shelving, cabinets, desks, cages, machinery,
//                pillars, the vault door, props and items. Each is drawn with its foot on the bottom 40 pixels (its own
//                tile) and may rise 24 pixels into the tile above, so the scene sorts them by row and the courier can
//                walk behind a shelving unit and in front of the next one.
// And the Redactor, redactor.png: 48 × 80 frames (see redactor()).
//
// The rooms have their own palettes (see PAL): Intake cold fluorescent green-grey, Index muted institutional, the Stacks
// deep blue-green with warm lamps, Lost Property dusty amber, the Registry warm lamps on dark wood, the Forgotten Wing
// sickly industrial, the Records Hall heavy grey, the Vault warning red on cold steel, the Service Exit a green escape
// light.

export const TILE = 40
export const OBJECT_HEIGHT = 64
export const RISE = OBJECT_HEIGHT - TILE

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)))
/** Mixes two colours: t = 0 gives a, t = 1 gives b. */
export const mix = (a, b, t) => {
  const [r1, g1, b1] = hex(a), [r2, g2, b2] = hex(b)
  return '#' + [r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t].map((v) => clamp(v).toString(16).padStart(2, '0')).join('')
}
export const shade = (c, t) => (t >= 0 ? mix(c, '#ffffff', t) : mix(c, '#000000', -t))

/** A fixed hash of a seed and a pixel, in [0, 1). Decoration only. */
export function hash(seed, x, y) {
  let h = (seed * 374761393 + x * 668265263 + y * 2147483647) >>> 0
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
const seedOf = (name) => [...name].reduce((s, ch) => (Math.imul(s, 31) + ch.charCodeAt(0)) >>> 0, 7)

/** An RGBA picture with the few operations the art needs. */
export class Pic {
  constructor(w, h, seedName = 'pic') {
    this.w = w
    this.h = h
    this.rgba = new Uint8Array(w * h * 4)
    this.seed = seedOf(seedName)
  }
  rnd(x, y, salt = 0) {
    return hash(this.seed + salt * 7919, x, y)
  }
  px(x, y, c, a = 1) {
    x = Math.floor(x); y = Math.floor(y)
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || !c) return
    const i = (y * this.w + x) * 4
    const [r, g, b] = hex(c)
    if (a >= 1 || this.rgba[i + 3] === 0) {
      this.rgba[i] = r; this.rgba[i + 1] = g; this.rgba[i + 2] = b; this.rgba[i + 3] = a >= 1 ? 255 : Math.round(a * 255)
      if (a < 1 && this.rgba[i + 3] < 255) this.rgba[i + 3] = Math.round(a * 255)
      return
    }
    this.rgba[i] = clamp(this.rgba[i] * (1 - a) + r * a)
    this.rgba[i + 1] = clamp(this.rgba[i + 1] * (1 - a) + g * a)
    this.rgba[i + 2] = clamp(this.rgba[i + 2] * (1 - a) + b * a)
  }
  get(x, y) {
    const i = (y * this.w + x) * 4
    return this.rgba[i + 3] === 0 ? null : '#' + [0, 1, 2].map((k) => this.rgba[i + k].toString(16).padStart(2, '0')).join('')
  }
  rect(x, y, w, h, c, a = 1) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.px(x + i, y + j, c, a)
    return this
  }
  hline(x, y, w, c, a = 1) { return this.rect(x, y, w, 1, c, a) }
  vline(x, y, h, c, a = 1) { return this.rect(x, y, 1, h, c, a) }
  frame(x, y, w, h, c, a = 1) {
    this.hline(x, y, w, c, a); this.hline(x, y + h - 1, w, c, a); this.vline(x, y, h, c, a); this.vline(x + w - 1, y, h, c, a)
    return this
  }
  /** Fills with a base colour and scattered tones: `tones` are [colour, share] pairs. */
  speckle(x, y, w, h, tones, salt = 1) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      let r = this.rnd(x + i, y + j, salt)
      for (const [c, share] of tones) {
        if (r < share) { this.px(x + i, y + j, c); break }
        r -= share
      }
    }
    return this
  }
  /** Darkens (t < 0) or lightens (t > 0) what is already drawn. */
  tint(x, y, w, h, c, a) { return this.rect(x, y, w, h, c, a) }
  /** A soft dark ellipse: contact shadows under things. */
  shadow(cx, cy, rx, ry, a = 0.45) {
    for (let j = -ry; j <= ry; j++) for (let i = -rx; i <= rx; i++) {
      const d = (i * i) / (rx * rx) + (j * j) / (ry * ry)
      if (d <= 1) this.px(cx + i, cy + j, '#000000', a * (1 - d * 0.6))
    }
    return this
  }
  /** A radial glow (light on a surface). */
  glow(cx, cy, r, c, a = 0.5) {
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      const d = Math.sqrt(i * i + j * j) / r
      if (d < 1) this.px(cx + i, cy + j, c, a * (1 - d) * (1 - d))
    }
    return this
  }
  /** Copies another picture in, skipping its transparent pixels. */
  draw(pic, ox = 0, oy = 0) {
    for (let y = 0; y < pic.h; y++) for (let x = 0; x < pic.w; x++) {
      const i = (y * pic.w + x) * 4
      if (pic.rgba[i + 3] === 0) continue
      const c = '#' + [0, 1, 2].map((k) => pic.rgba[i + k].toString(16).padStart(2, '0')).join('')
      this.px(ox + x, oy + y, c, pic.rgba[i + 3] / 255)
    }
    return this
  }
  text(x, y, s, c) {
    let cx = x
    for (const ch of s) {
      const g = FONT[ch]
      if (g) g.forEach((row, j) => [...row].forEach((b, i) => { if (b === '#') this.px(cx + i, y + j, c) }))
      cx += (g ? g[0].length : 2) + 1
    }
    return this
  }
}
export const textWidth = (s) => [...s].reduce((w, ch) => w + (FONT[ch] ? FONT[ch][0].length : 2) + 1, -1)

/** A 3 × 5 pixel font for signs and plates. */
const FONT = {
  A: ['.#.', '#.#', '###', '#.#', '#.#'], B: ['##.', '#.#', '##.', '#.#', '##.'], C: ['.##', '#..', '#..', '#..', '.##'],
  D: ['##.', '#.#', '#.#', '#.#', '##.'], E: ['###', '#..', '##.', '#..', '###'], F: ['###', '#..', '##.', '#..', '#..'],
  G: ['.##', '#..', '#.#', '#.#', '.##'], H: ['#.#', '#.#', '###', '#.#', '#.#'], I: ['###', '.#.', '.#.', '.#.', '###'],
  K: ['#.#', '#.#', '##.', '#.#', '#.#'], L: ['#..', '#..', '#..', '#..', '###'], M: ['#.#', '###', '###', '#.#', '#.#'],
  N: ['#.#', '###', '###', '###', '#.#'], O: ['.#.', '#.#', '#.#', '#.#', '.#.'], P: ['##.', '#.#', '##.', '#..', '#..'],
  R: ['##.', '#.#', '##.', '#.#', '#.#'], S: ['.##', '#..', '.#.', '..#', '##.'], T: ['###', '.#.', '.#.', '.#.', '.#.'],
  U: ['#.#', '#.#', '#.#', '#.#', '###'], V: ['#.#', '#.#', '#.#', '#.#', '.#.'], W: ['#.#', '#.#', '###', '###', '#.#'],
  X: ['#.#', '#.#', '.#.', '#.#', '#.#'], Y: ['#.#', '#.#', '.#.', '.#.', '.#.'], 0: ['###', '#.#', '#.#', '#.#', '###'],
  1: ['.#.', '##.', '.#.', '.#.', '###'], 2: ['##.', '..#', '.#.', '#..', '###'], 3: ['##.', '..#', '.#.', '..#', '##.'],
  4: ['#.#', '#.#', '###', '..#', '..#'], 7: ['###', '..#', '.#.', '.#.', '.#.'], '-': ['...', '...', '###', '...', '...'],
  '!': ['#', '#', '#', '.', '#'], ' ': ['..', '..', '..', '..', '..'],
}

// ---------------------------------------------------------------------------
// Palettes
// ---------------------------------------------------------------------------

export const PAL = {
  ink: '#07080a', shadow: '#0d0f12', cap: '#15181c', capLip: '#262b31',
  paper: '#d8caa0', paperDim: '#a89874', manila: '#c9a866', manilaDark: '#987a42', stamp: '#a8322a',
  brass: '#b08a44', brassDark: '#6e5428', amber: '#f0b45a', amberCore: '#ffe2a0', red: '#d8402e', redCore: '#ff9478',
  green: '#5be08a', greenCore: '#d0ffd8', crt: '#3f8f66', crtCore: '#b6f5c4', tube: '#dff2e4',
  intake: { floor: '#56615b', floorB: '#4a544f', floorDark: '#3b4440', wall: '#3d5047', wallHi: '#587262', wallLo: '#2b3933', trim: '#6f7d74' },
  index: { floor: '#4b4237', floorB: '#433a30', floorDark: '#2f2922', wall: '#585446', wallHi: '#716c59', wallLo: '#3e3b31', wood: '#5c4430', woodHi: '#7a5c3e', woodLo: '#3a2a1c' },
  stacks: { floor: '#1d2a2c', floorB: '#223234', floorDark: '#141d1f', wall: '#263638', wallHi: '#355052', wallLo: '#182325', steel: '#33444b', steelHi: '#4f666e', steelLo: '#1f2a2f' },
  lost: { floor: '#4a4031', floorB: '#544838', floorDark: '#352d22', wall: '#4e4434', wallHi: '#6a5c46', wallLo: '#342c21', mesh: '#7c7966', meshLo: '#4c4a3e' },
  wing: { floor: '#363c2e', floorB: '#2f3528', floorDark: '#22271d', wall: '#3b4333', wallHi: '#556048', wallLo: '#262c20', pipe: '#6c7656', pipeLo: '#434b36', rust: '#7c5a32', water: '#1c3034', waterHi: '#3f6a6c', slime: '#5e6e34' },
  records: { floor: '#3b3f43', floorB: '#34383c', floorDark: '#26292c', wall: '#45494e', wallHi: '#5d6268', wallLo: '#2d3034', steel: '#5a646b', steelLo: '#363d42', hazard: '#c7a23a' },
  registry: { floor: '#3a1f1d', floorB: '#311918', floorDark: '#221110', wall: '#4a2f20', wallHi: '#664430', wallLo: '#2e1c13', wood: '#5e3d25', woodHi: '#80573a', woodLo: '#3a2416', pattern: '#55302a' },
  vault: { floor: '#373e44', floorB: '#30363b', floorDark: '#22272b', wall: '#4a545c', wallHi: '#68747d', wallLo: '#2f363c', rivet: '#7d8a93' },
  exit: { floor: '#3a403b', floorB: '#343a35', floorDark: '#252a26', wall: '#3e4640', wallHi: '#57625a', wallLo: '#29302b', hazard: '#c9a63c' },
}
export const THEMES = ['intake', 'index', 'stacks', 'lost', 'wing', 'records', 'registry', 'vault', 'exit']

// ---------------------------------------------------------------------------
// Ground: floors
// ---------------------------------------------------------------------------

function floorIntake(v) {
  const p = new Pic(TILE, TILE, `floor-intake-${v}`), c = PAL.intake
  // Linoleum squares, 20 px, alternating, worn.
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
    const base = (i + j + v) % 2 === 0 ? c.floor : c.floorB
    p.rect(i * 20, j * 20, 20, 20, base)
    p.speckle(i * 20, j * 20, 20, 20, [[shade(base, 0.06), 0.08], [shade(base, -0.08), 0.08]], 3 + i + j * 2)
    p.hline(i * 20, j * 20, 20, shade(base, 0.1)); p.vline(i * 20, j * 20, 20, shade(base, 0.06))
    p.hline(i * 20, j * 20 + 19, 20, shade(base, -0.22)); p.vline(i * 20 + 19, j * 20, 20, shade(base, -0.18))
  }
  if (v === 2) { for (let k = 0; k < 9; k++) p.px(12 + k, 26 + (k % 3), shade(c.floor, -0.3)) } // a scuff
  if (v === 1) p.rect(6, 8, 3, 2, shade(c.floor, -0.25))
  return p
}

function floorIndex(v) {
  const p = new Pic(TILE, TILE, `floor-index-${v}`), c = PAL.index
  // Parquet: boards 8 px tall, staggered joints.
  for (let row = 0; row < 5; row++) {
    const y = row * 8
    const off = ((row * 13 + v * 7) % 20)
    for (let x0 = -off; x0 < TILE; x0 += 20) {
      const tone = [c.floor, c.floorB, shade(c.floor, 0.05)][Math.floor(hash(v + 11, x0 + 40, row) * 3)]
      p.rect(x0, y, 20, 8, tone)
      for (let k = 0; k < 20; k++) if (p.rnd(x0 + k, y, row) < 0.25) p.px(x0 + k, y + 2 + Math.floor(p.rnd(x0 + k, y, 9) * 4), shade(tone, -0.12))
      p.vline(x0, y, 8, c.floorDark)
    }
    p.hline(0, y + 7, TILE, c.floorDark); p.hline(0, y, TILE, shade(c.floor, 0.08))
  }
  if (v === 2) { p.rect(24, 10, 9, 6, PAL.paperDim); p.rect(25, 11, 7, 1, shade(PAL.paperDim, -0.2)); p.rect(25, 13, 5, 1, shade(PAL.paperDim, -0.2)) }
  return p
}

function floorStacks(v) {
  const p = new Pic(TILE, TILE, `floor-stacks-${v}`), c = PAL.stacks
  // Long boards running north-south (the aisles), 10 px wide, with grain and dust.
  for (let col = 0; col < 4; col++) {
    const x = col * 10
    const tone = [c.floor, c.floorB, shade(c.floor, 0.04), c.floorB][(col + v) % 4]
    p.rect(x, 0, 10, TILE, tone)
    for (let y = 0; y < TILE; y++) for (let k = 1; k < 9; k++) if (p.rnd(x + k, y, col) < 0.07) p.px(x + k, y, shade(tone, p.rnd(x, y, 4) < 0.5 ? -0.15 : 0.08))
    p.vline(x, 0, TILE, c.floorDark)
    const joint = Math.floor(hash(v * 5 + col, 3, 9) * 40)
    p.hline(x, joint, 10, c.floorDark)
  }
  p.speckle(0, 0, TILE, TILE, [['#3e4f4f', 0.012], ['#56605a', 0.006]], 21)
  if (v === 1) { // a dropped card
    p.rect(14, 22, 8, 5, PAL.paperDim); p.hline(15, 23, 6, shade(PAL.paperDim, -0.25)); p.hline(14, 27, 8, '#000000', 0.4)
  }
  if (v === 2) { // dust drift and scattered paper scraps
    p.shadow(28, 30, 9, 4, 0.12); p.rect(6, 6, 4, 3, PAL.paperDim); p.px(31, 12, PAL.paperDim); p.px(32, 12, PAL.paperDim)
  }
  return p
}

function floorLost(v) {
  const p = new Pic(TILE, TILE, `floor-lost-${v}`), c = PAL.lost
  p.rect(0, 0, TILE, TILE, c.floor)
  p.speckle(0, 0, TILE, TILE, [[c.floorB, 0.22], [shade(c.floor, -0.12), 0.12], [shade(c.floor, 0.12), 0.04]], 5)
  p.hline(0, 0, TILE, c.floorDark); p.vline(0, 0, TILE, c.floorDark)
  if (v === 1) p.shadow(22, 20, 10, 6, 0.18) // an old stain
  if (v === 2) { p.rect(8, 26, 6, 4, '#7d6644'); p.rect(9, 27, 4, 1, '#5a4930'); p.hline(8, 30, 6, '#000000', 0.35) } // a lost glove
  // dust
  for (let k = 0; k < 14; k++) p.px(Math.floor(p.rnd(k, 1, 7) * 40), Math.floor(p.rnd(k, 2, 7) * 40), shade(c.floor, 0.2))
  return p
}

function floorWing(v) {
  const p = new Pic(TILE, TILE, `floor-wing-${v}`), c = PAL.wing
  p.rect(0, 0, TILE, TILE, c.floor)
  p.speckle(0, 0, TILE, TILE, [[c.floorB, 0.25], [c.floorDark, 0.1], [shade(c.floor, 0.1), 0.04]], 9)
  p.hline(0, 19, TILE, c.floorDark); p.vline(19, 0, TILE, c.floorDark)
  // cracks
  let x = 4 + v * 5, y = 2
  for (let k = 0; k < 18; k++) { p.px(x, y, c.floorDark); x += p.rnd(k, v, 3) < 0.5 ? 1 : 0; y += 1 + (p.rnd(k, v, 4) < 0.3 ? 1 : 0) }
  if (v === 1 || v === 2) { // standing water
    const cx = v === 1 ? 24 : 14, cy = v === 1 ? 24 : 18
    for (let j = -8; j <= 8; j++) for (let i = -14; i <= 14; i++) {
      const d = (i * i) / 196 + (j * j) / 64 + p.rnd(i + 20, j + 20, 6) * 0.25
      if (d < 1) p.px(cx + i, cy + j, c.water)
    }
    p.hline(cx - 6, cy - 4, 7, c.waterHi); p.hline(cx + 2, cy + 1, 5, c.waterHi, 0.7); p.px(cx - 9, cy + 3, c.waterHi)
  }
  if (v === 3) { p.shadow(20, 20, 12, 7, 0.25); p.rect(10, 14, 3, 2, c.slime); p.rect(28, 24, 2, 2, c.slime) } // oil and slime
  return p
}

function grate(v) {
  const p = new Pic(TILE, TILE, `grate-${v}`), c = PAL.wing
  p.rect(0, 0, TILE, TILE, '#101410')
  for (let y = 0; y < TILE; y += 4) p.hline(0, y, TILE, '#4a5244')
  for (let x = 0; x < TILE; x += 8) p.vline(x, 0, TILE, '#5a6454')
  p.hline(0, 0, TILE, '#6d7865'); p.hline(0, 39, TILE, '#22281e')
  p.vline(0, 0, TILE, '#2a3026'); p.vline(39, 0, TILE, '#2a3026')
  for (let k = 0; k < 10; k++) p.px(Math.floor(p.rnd(k, 0, v) * 40), Math.floor(p.rnd(0, k, v) * 40), c.rust)
  if (v === 1) { p.glow(20, 20, 12, '#2f4a46', 0.4) } // water glinting below
  return p
}

function sealed() {
  const p = new Pic(TILE, TILE, 'sealed'), c = PAL.wing
  p.rect(0, 0, TILE, TILE, '#2a2c26')
  for (let y = 2; y < TILE; y += 6) { p.hline(0, y, TILE, '#4a4c42'); p.hline(0, y + 1, TILE, '#3a3c34'); p.hline(0, y + 4, TILE, '#1a1c18') }
  p.speckle(0, 0, TILE, TILE, [[c.rust, 0.06], ['#5c4426', 0.03]], 4)
  for (let x = 6; x < TILE; x += 14) { p.rect(x, 0, 3, TILE, '#c7a23a'); for (let y = 0; y < TILE; y += 8) p.rect(x, y + 4, 3, 4, '#1a1a14') }
  p.frame(0, 0, TILE, TILE, '#121410')
  return p
}

function floorRecords(v) {
  const p = new Pic(TILE, TILE, `floor-records-${v}`), c = PAL.records
  p.rect(0, 0, TILE, TILE, c.floor)
  p.speckle(0, 0, TILE, TILE, [[c.floorB, 0.3], [shade(c.floor, 0.06), 0.08], [c.floorDark, 0.04]], 12)
  p.hline(0, 0, TILE, shade(c.floor, 0.1)); p.vline(0, 0, TILE, shade(c.floor, 0.06)); p.hline(0, 39, TILE, c.floorDark); p.vline(39, 0, TILE, c.floorDark)
  if (v === 1) { p.rect(0, 30, TILE, 4, c.hazard); for (let x = 0; x < TILE; x += 8) p.rect(x, 30, 4, 4, '#2a2a24') } // a painted line
  if (v === 2) p.shadow(14, 12, 9, 5, 0.18)
  return p
}

function floorRegistry(v) {
  const p = new Pic(TILE, TILE, `floor-registry-${v}`), c = PAL.registry
  p.rect(0, 0, TILE, TILE, c.floor)
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
    const dx = Math.abs(((x + 10) % 20) - 10), dy = Math.abs(((y + 10) % 20) - 10)
    if (dx + dy === 8) p.px(x, y, c.pattern)
    if (dx + dy === 2) p.px(x, y, shade(c.pattern, 0.15))
  }
  p.speckle(0, 0, TILE, TILE, [[c.floorB, 0.2], [shade(c.floor, 0.06), 0.05]], 8)
  if (v === 1) p.shadow(20, 22, 13, 7, 0.2) // worn path
  if (v === 2) { p.rect(10, 16, 9, 7, PAL.paper); p.rect(11, 17, 7, 1, PAL.paperDim); p.rect(11, 19, 6, 1, PAL.paperDim); p.rect(20, 20, 8, 6, PAL.paperDim); p.hline(10, 23, 9, '#000000', 0.4) }
  return p
}

function floorVault(v) {
  const p = new Pic(TILE, TILE, `floor-vault-${v}`), c = PAL.vault
  p.rect(0, 0, TILE, TILE, v === 1 ? c.floorB : c.floor)
  if (v === 2) { // diamond tread plate
    for (let y = 0; y < TILE; y += 5) for (let x = (y / 5) % 2 === 0 ? 0 : 4; x < TILE; x += 8) { p.hline(x, y, 3, c.rivet); p.px(x + 1, y + 1, shade(c.floor, -0.2)) }
  } else {
    p.speckle(0, 0, TILE, TILE, [[shade(c.floor, 0.05), 0.08], [shade(c.floor, -0.06), 0.08]], 2)
  }
  p.frame(0, 0, TILE, TILE, c.floorDark); p.hline(1, 1, 38, shade(c.floor, 0.12))
  for (const [x, y] of [[3, 3], [36, 3], [3, 36], [36, 36]]) { p.px(x, y, c.rivet); p.px(x + 1, y + 1, c.floorDark) }
  return p
}

function floorExit(v) {
  const p = new Pic(TILE, TILE, `floor-exit-${v}`), c = PAL.exit
  p.rect(0, 0, TILE, TILE, c.floor)
  p.speckle(0, 0, TILE, TILE, [[c.floorB, 0.25], [shade(c.floor, 0.08), 0.05]], 14)
  p.hline(0, 0, TILE, shade(c.floor, 0.08)); p.vline(0, 0, TILE, shade(c.floor, 0.05))
  if (v === 1) { p.rect(0, 16, TILE, 8, c.hazard); for (let x = -8; x < TILE; x += 10) for (let j = 0; j < 8; j++) p.rect(x + j, 16 + j, 4, 1, '#22241e') }
  if (v === 2) { for (let k = 0; k < 3; k++) { p.rect(16, 6 + k * 11, 8, 3, '#e8e2c8', 0.55); p.rect(18, 3 + k * 11, 4, 3, '#e8e2c8', 0.55) } } // painted arrows (north)
  return p
}

/** The walkway painted from the entrance doors to the hallway north: its left edge, middle (chevrons) and right edge. */
function intakeLane(part) {
  const p = floorIntake(part === 'm' ? 1 : 0)
  if (part === 'l') { p.rect(3, 0, 3, TILE, '#b89a3a'); p.vline(6, 0, TILE, '#2a2c26') }
  if (part === 'r') { p.rect(34, 0, 3, TILE, '#b89a3a'); p.vline(33, 0, TILE, '#2a2c26') }
  if (part === 'm') for (let k = 0; k < 2; k++) for (let i = 0; i < 9; i++) { p.rect(11 + i, 14 + k * 20 - i, 3, 2, '#c8c2a8', 0.5); p.rect(27 - i, 14 + k * 20 - i, 3, 2, '#c8c2a8', 0.5) }
  return p
}

/** The stair up out of the archive, in the Service Exit's niche: steps rising south, lit green from above. */
function exitStair() {
  const p = new Pic(TILE, TILE, 'exit-stair'), c = PAL.exit
  for (let k = 0; k < 8; k++) {
    const y = k * 5
    const tone = mix(c.floorDark, '#8fdcaa', k / 10)
    p.rect(0, y, TILE, 5, tone); p.hline(0, y, TILE, shade(tone, 0.2)); p.hline(0, y + 4, TILE, shade(tone, -0.3))
  }
  p.vline(0, 0, TILE, c.wallLo); p.vline(39, 0, TILE, c.wallLo)
  p.rect(2, 0, 2, TILE, '#9aa398'); p.rect(36, 0, 2, TILE, '#9aa398') // rails
  p.glow(20, 38, 22, PAL.green, 0.35)
  return p
}

/** The vault threshold under the door once it has rolled aside: rails and a scored arc. */
function vaultThreshold() {
  const p = new Pic(TILE, TILE, 'vault-threshold'), c = PAL.vault
  p.rect(0, 0, TILE, TILE, c.floorDark)
  p.rect(0, 6, TILE, 4, c.rivet); p.rect(0, 30, TILE, 4, c.rivet); p.hline(0, 10, TILE, '#000000'); p.hline(0, 34, TILE, '#000000')
  for (let x = 0; x < TILE; x += 5) p.vline(x, 12, 16, shade(c.floorDark, 0.1))
  p.glow(20, 20, 18, PAL.red, 0.25)
  return p
}

// ---------------------------------------------------------------------------
// Ground: walls
// ---------------------------------------------------------------------------

/** The top of a wall seen from above: dark, with a lip where it meets an open square (edges: n, e, s, w). */
function wallCap(edges, v) {
  const p = new Pic(TILE, TILE, `cap-${edges}-${v}`)
  p.rect(0, 0, TILE, TILE, PAL.cap)
  p.speckle(0, 0, TILE, TILE, [['#1a1e22', 0.2], ['#101316', 0.12]], 3 + v)
  if (edges.includes('n')) { p.hline(0, 0, TILE, PAL.capLip); p.hline(0, 1, TILE, '#1e2328') }
  if (edges.includes('s')) { p.hline(0, 39, TILE, '#30363d'); p.hline(0, 38, TILE, PAL.capLip) }
  if (edges.includes('w')) { p.vline(0, 0, TILE, PAL.capLip); p.vline(1, 0, TILE, '#1e2328') }
  if (edges.includes('e')) { p.vline(39, 0, TILE, PAL.capLip); p.vline(38, 0, TILE, '#1e2328') }
  return p
}

/** A wall's south face, as the room below it finishes it: a cap band, the face, a skirting and a contact shadow. */
function wallFace(theme, feature) {
  const p = new Pic(TILE, TILE, `face-${theme}-${feature}`), c = PAL[theme]
  p.rect(0, 0, TILE, 7, PAL.cap); p.hline(0, 6, TILE, PAL.capLip)
  p.rect(0, 7, TILE, 30, c.wall)
  p.speckle(0, 7, TILE, 30, [[shade(c.wall, 0.06), 0.06], [shade(c.wall, -0.07), 0.08]], 4)
  p.hline(0, 7, TILE, c.wallHi)
  p.rect(0, 34, TILE, 3, c.wallLo); p.hline(0, 37, TILE, PAL.shadow); p.rect(0, 38, TILE, 2, '#000000', 0.5)
  const panels = { intake: 20, index: 20, records: 40, vault: 10, registry: 20 }[theme]
  if (panels) for (let x = 0; x < TILE; x += panels) p.vline(x, 8, 26, shade(c.wall, -0.15))
  if (theme === 'intake') { p.rect(0, 22, TILE, 3, c.trim); p.hline(0, 25, TILE, c.wallLo) }
  if (theme === 'registry') { p.rect(0, 22, TILE, 12, c.wood); p.hline(0, 22, TILE, c.woodHi); for (let x = 2; x < TILE; x += 10) p.frame(x, 24, 7, 8, c.woodLo) }
  if (theme === 'wing') { p.speckle(0, 20, TILE, 14, [[c.slime, 0.04], [c.rust, 0.04]], 7); for (let x = 0; x < TILE; x += 3) if (p.rnd(x, 1, 5) < 0.4) p.vline(x, 26 + Math.floor(p.rnd(x, 2, 5) * 6), 6, shade(c.wall, -0.2)) }
  const f = feature
  if (f === 'tube') { // a caged fluorescent tube
    p.rect(6, 10, 28, 5, '#28302c'); p.rect(7, 11, 26, 3, PAL.tube); p.hline(7, 12, 26, '#ffffff'); for (let x = 8; x < 33; x += 5) p.vline(x, 10, 5, '#3b4640')
  }
  if (f === 'tube-dead') { p.rect(6, 10, 28, 5, '#28302c'); p.rect(7, 11, 26, 3, '#56605a'); p.rect(18, 11, 4, 3, '#2a302c') }
  if (f === 'sign-warn') { p.rect(9, 11, 22, 13, '#c9a63c'); p.frame(9, 11, 22, 13, '#2a2618'); p.text(11, 13, 'NO', '#1c1a12'); p.text(19, 13, 'ENT', '#1c1a12'); p.rect(11, 20, 18, 2, '#1c1a12') }
  if (f === 'notice') { p.rect(12, 10, 16, 18, PAL.paperDim); p.frame(12, 10, 16, 18, '#4a4434'); for (let k = 0; k < 5; k++) p.hline(14, 13 + k * 3, 8 + (k % 3) * 2, '#6a6250'); p.px(19, 10, PAL.red) }
  if (f === 'clock') { p.rect(14, 10, 12, 12, '#d8d4c4'); p.frame(14, 10, 12, 12, '#2a2c28'); p.vline(19, 12, 5, '#1a1a18'); p.hline(19, 16, 4, '#1a1a18') }
  if (f === 'drawers') { for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) { p.rect(2 + i * 9, 9 + j * 8, 8, 7, PAL.index.wood); p.hline(2 + i * 9, 9 + j * 8, 8, PAL.index.woodHi); p.rect(5 + i * 9, 12 + j * 8, 2, 1, PAL.brass) } }
  if (f === 'window') { p.rect(8, 9, 24, 17, '#141c22'); p.frame(7, 8, 26, 19, '#3a3830'); p.vline(19, 9, 17, '#3a3830'); p.hline(8, 17, 24, '#3a3830'); p.px(11, 11, '#4a5a66'); p.px(12, 12, '#4a5a66') }
  if (f === 'books') { // wall shelving full of files (the Stacks)
    for (let j = 0; j < 3; j++) {
      const y = 9 + j * 9
      p.rect(0, y + 7, TILE, 2, PAL.stacks.steelHi)
      for (let x = 1; x < TILE - 1;) { const w = 2 + Math.floor(p.rnd(x, j, 3) * 3); const tone = [PAL.manila, PAL.paperDim, '#6b5a44', '#4c5a5a', PAL.manilaDark][Math.floor(p.rnd(x, j, 4) * 5)]; p.rect(x, y + 1 + Math.floor(p.rnd(x, j, 6) * 2), w, 6, tone); x += w + (p.rnd(x, j, 8) < 0.15 ? 2 : 0) }
    }
  }
  if (f === 'cage') { for (let x = 0; x < TILE; x += 4) p.vline(x, 8, 26, PAL.lost.mesh); for (let y = 8; y < 34; y += 4) p.hline(0, y, TILE, PAL.lost.meshLo); p.rect(6, 22, 10, 10, '#8a6e48'); p.rect(22, 24, 12, 8, '#6a5a44') }
  if (f === 'pipes') { for (const [y, c2] of [[11, PAL.wing.pipe], [17, PAL.wing.pipeLo]]) { p.rect(0, y, TILE, 4, c2); p.hline(0, y, TILE, shade(c2, 0.2)); p.hline(0, y + 3, TILE, shade(c2, -0.3)) } p.rect(14, 10, 4, 6, PAL.wing.rust); p.rect(30, 16, 3, 6, '#2a2e22') }
  if (f === 'hole') { p.shadow(20, 20, 10, 8, 0.9); p.rect(13, 14, 14, 12, '#050605'); for (let k = 0; k < 12; k++) p.px(12 + Math.floor(p.rnd(k, 0, 9) * 16), 13 + Math.floor(p.rnd(0, k, 9) * 14), shade(PAL.wing.wall, 0.15)); p.rect(4, 11, TILE - 8, 3, PAL.wing.pipe) }
  if (f === 'marks') { for (let k = 0; k < 4; k++) for (let j = 0; j < 14; j++) p.px(10 + k * 5 + Math.floor(j / 5), 12 + j, '#14160f') ; p.rect(26, 26, 2, 6, '#5c1c16') }
  if (f === 'broken-light') { p.rect(12, 9, 16, 6, '#28302c'); p.rect(13, 10, 6, 4, '#c6d8c8'); p.rect(21, 11, 6, 2, '#3a403a'); for (let k = 0; k < 6; k++) p.px(16 + k, 16 + (k % 3), '#c6d8c8', 0.6) }
  if (f === 'restricted') { p.rect(4, 11, 32, 11, '#c7a23a'); p.frame(4, 11, 32, 11, '#1c1a12'); p.text(6, 14, 'RESTRICT', '#1c1a12') }
  if (f === 'racks') { for (let j = 0; j < 3; j++) { p.rect(0, 9 + j * 8, TILE, 2, PAL.records.steel); for (let i = 0; i < 5; i++) p.rect(1 + i * 8, 11 + j * 8, 6, 5, i % 2 ? '#7a6a4a' : '#5a5040') } }
  if (f === 'sconce') { p.rect(17, 12, 6, 8, PAL.brassDark); p.rect(18, 9, 4, 4, PAL.amberCore); p.glow(20, 11, 14, PAL.amber, 0.55) }
  if (f === 'portrait') { p.rect(11, 9, 18, 20, PAL.brass); p.rect(13, 11, 14, 16, '#1e1410'); p.rect(17, 13, 6, 6, '#6a5040'); p.rect(15, 19, 10, 8, '#2a1c16'); p.rect(17, 15, 6, 2, '#0a0a0a') } // its eyes are redacted
  if (f === 'files') { for (let i = 0; i < 4; i++) { p.rect(1 + i * 10, 9, 9, 24, PAL.registry.woodLo); for (let j = 0; j < 4; j++) { p.rect(2 + i * 10, 10 + j * 6, 7, 5, PAL.registry.wood); p.rect(4 + i * 10, 12 + j * 6, 3, 1, PAL.brass) } } }
  if (f === 'lockers') { for (let i = 0; i < 4; i++) { p.rect(1 + i * 10, 9, 9, 25, shade(PAL.vault.wall, 0.06)); p.frame(1 + i * 10, 9, 9, 25, PAL.vault.wallLo); p.rect(7 + i * 10, 18, 1, 4, PAL.vault.rivet); for (let k = 0; k < 3; k++) p.hline(3 + i * 10, 11 + k * 2, 5, PAL.vault.wallLo) } }
  if (f === 'red-lamp') { p.rect(15, 10, 10, 8, '#2a2020'); p.rect(16, 11, 8, 6, PAL.red); p.rect(18, 12, 4, 3, PAL.redCore); p.glow(20, 14, 16, PAL.red, 0.5) }
  if (f === 'stripe') { for (let x = -10; x < TILE; x += 10) for (let j = 0; j < 26; j++) p.rect(x + Math.floor(j / 2), 8 + j, 5, 1, '#c7a23a'); }
  if (f === 'exit-sign') { p.rect(8, 10, 24, 11, '#123a20'); p.frame(8, 10, 24, 11, '#0a1a10'); p.text(13, 13, 'EXIT', PAL.greenCore); p.glow(20, 15, 18, PAL.green, 0.45) }
  if (f === 'roller') { for (let y = 9; y < 34; y += 3) { p.hline(1, y, 38, '#5a625c'); p.hline(1, y + 1, 38, '#3a403c') } p.frame(0, 8, TILE, 27, '#202620') }
  return p
}

export const FACE_FEATURES = {
  intake: ['plain', 'tube', 'plain', 'sign-warn', 'plain', 'notice', 'tube', 'clock'],
  index: ['drawers', 'plain', 'window', 'drawers', 'notice', 'plain'],
  stacks: ['books', 'books', 'plain', 'books'],
  lost: ['cage', 'plain', 'cage', 'notice'],
  wing: ['pipes', 'hole', 'pipes', 'broken-light', 'marks', 'pipes', 'plain', 'tube-dead'],
  records: ['plain', 'restricted', 'racks', 'plain', 'racks'],
  registry: ['files', 'sconce', 'portrait', 'files', 'sconce', 'plain'],
  vault: ['lockers', 'red-lamp', 'lockers', 'stripe'],
  exit: ['plain', 'exit-sign', 'roller', 'plain'],
}

// ---------------------------------------------------------------------------
// Objects (40 × 64: the foot is the bottom 40 pixels; up to 24 pixels rise into the tile above)
// ---------------------------------------------------------------------------

const obj = (name) => new Pic(TILE, OBJECT_HEIGHT, name)
const FOOT = RISE // the y of the top of the object's own tile

/**
 * A piece of the tall double shelving in the Stacks (H). `side` is which half of the two-wide unit (L faces the west
 * aisle, R the east), `north` / `south` whether this is the unit's end on that side. The top is seen from above with
 * the outer edge of book spines showing; the south end shows the unit's face.
 */
function stackShelf(side, north, south, v, slot = false) {
  const p = obj(`stack-${side}-${north}-${south}-${v}-${slot}`), c = PAL.stacks
  const top = FOOT - 20 // the top is drawn 20 px up: the shelving is tall
  const files = [PAL.manila, '#6b5a44', PAL.paperDim, '#4c5a5a', PAL.manilaDark, '#7a4a36', '#8a8070', '#3e4a4c']
  // The frame seen from above: a steel rail on the aisle side, the unit's spine on the other.
  p.rect(0, top, TILE, TILE, c.steelLo)
  // Files standing on the top shelf, seen from above: rows of paper edges, packed, each row a different bundle.
  const inner0 = side === 'L' ? 4 : 1, inner1 = side === 'L' ? 39 : 36
  for (let y = top + 1; y < top + TILE; y++) {
    const band = Math.floor((y - top + v * 7) / 4)
    const gap = (y - top + v * 7) % 4 === 3
    for (let x = inner0; x < inner1; x++) {
      const seg = Math.floor((x + band * 5) / 9)
      const tone = files[Math.floor(hash(v * 31 + band, seg, side === 'L' ? 3 : 4) * files.length)]
      p.px(x, y, gap ? '#0e1416' : (hash(x, y, v) < 0.12 ? shade(tone, -0.18) : tone))
    }
  }
  // A box or two left on top, here and there.
  if (v === 2) { const bx = side === 'L' ? 12 : 8; p.rect(bx, top + 10, 18, 12, '#7d6f52'); p.hline(bx, top + 10, 18, '#a8966e'); p.vline(bx + 17, top + 10, 12, '#4e4532'); p.hline(bx, top + 21, 18, '#4e4532'); p.rect(bx + 6, top + 14, 6, 2, PAL.paperDim); p.shadow(bx + 10, top + 23, 10, 2, 0.35) }
  // The rails: the aisle side bright (it catches the light), the spine dark.
  const rail = side === 'L' ? 0 : 36
  p.rect(rail, top, 4, TILE, c.steel); p.vline(side === 'L' ? 0 : 39, top, TILE, c.steelHi); p.vline(side === 'L' ? 3 : 36, top, TILE, c.steelLo)
  for (let y = top + 4; y < top + TILE; y += 10) p.rect(rail, y, 4, 2, c.steelHi) // the uprights' caps
  p.vline(side === 'L' ? 39 : 0, top, TILE, '#0a1012')
  if (north) { p.rect(0, top, TILE, 3, c.steel); p.hline(0, top, TILE, c.steelHi) }
  if (south) {
    // The unit's end: shelves of files facing the cross-aisle, the depth of the shelving.
    const fy = top + TILE
    p.rect(0, fy, TILE, 20, '#121a1c')
    for (let j = 0; j < 3; j++) {
      p.rect(0, fy + 5 + j * 6, TILE, 1, c.steelHi)
      for (let x = 2; x < TILE - 2;) { const w = 2 + Math.floor(p.rnd(x, j, 3) * 3); const tone = files[Math.floor(p.rnd(x, j + v, 4) * files.length)]; p.rect(x, fy + 1 + j * 6 + Math.floor(p.rnd(x, j, 6) * 2), w, 4, tone); x += w + (p.rnd(x, j, 8) < 0.15 ? 2 : 0) }
    }
    p.rect(side === 'L' ? 0 : 37, fy, 3, 20, c.steel); p.vline(side === 'L' ? 0 : 39, fy, 20, c.steelHi)
    p.rect(0, fy + 18, TILE, 2, '#000000', 0.8)
  }
  if (slot) {
    // the slot's brass plate
    const py = south ? top + TILE + 1 : top + 4
    p.rect(14, py, 12, 5, PAL.brass); p.frame(14, py, 12, 5, PAL.brassDark); p.hline(16, py + 2, 8, PAL.brassDark)
  }
  return p
}

/** A vault shelf: a steel cabinet with a red-lettered plate (S in the Restricted Vault). */
function vaultShelf() {
  const p = obj('vault-shelf'), c = PAL.vault
  p.shadow(20, FOOT + 36, 18, 4, 0.5)
  p.rect(3, FOOT - 14, 34, 12, c.wallHi); p.hline(3, FOOT - 14, 34, c.rivet)
  p.rect(3, FOOT - 2, 34, 36, c.wall); p.frame(3, FOOT - 2, 34, 36, c.wallLo)
  for (let j = 0; j < 3; j++) { p.hline(4, FOOT + 9 + j * 10, 32, c.wallLo); p.hline(4, FOOT + 10 + j * 10, 32, c.wallHi) }
  p.rect(13, FOOT + 1, 14, 5, '#20262a'); p.rect(14, FOOT + 2, 12, 3, PAL.red); p.glow(20, FOOT + 3, 9, PAL.red, 0.3)
  return p
}

/** Card catalogue cabinets and filing drawers (k): wood, many small drawers with brass pulls. */
function drawers(theme, v) {
  const p = obj(`drawers-${theme}-${v}`), c = theme === 'registry' ? PAL.registry : PAL.index
  p.shadow(20, FOOT + 36, 19, 4, 0.5)
  p.rect(1, FOOT - 10, 38, 10, c.woodHi); p.hline(1, FOOT - 10, 38, shade(c.woodHi, 0.15)); p.hline(1, FOOT - 1, 38, c.woodLo)
  p.rect(1, FOOT, 38, 34, c.wood); p.frame(1, FOOT, 38, 34, c.woodLo)
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    const x = 3 + i * 9, y = FOOT + 2 + j * 8
    p.rect(x, y, 8, 7, shade(c.wood, 0.05)); p.hline(x, y, 8, c.woodHi); p.hline(x, y + 6, 8, c.woodLo)
    p.rect(x + 2, y + 2, 4, 2, PAL.paperDim); p.px(x + 3, y + 4, PAL.brass); p.px(x + 4, y + 4, PAL.brass)
  }
  if (v === 1) { p.rect(12, FOOT + 10, 8, 5, '#000000', 0.6); p.rect(12, FOOT + 15, 9, 4, c.woodHi); for (let k = 0; k < 4; k++) p.vline(13 + k * 2, FOOT + 11, 4, PAL.paper) } // a drawer left open
  return p
}

/** A desk (d): a top with papers or a lamp, and its front. */
function desk(theme, v) {
  const p = obj(`desk-${theme}-${v}`)
  const c = { intake: ['#4f5a55', '#69766f', '#353d39'], registry: [PAL.registry.wood, PAL.registry.woodHi, PAL.registry.woodLo], lost: ['#5d5040', '#786850', '#3e3428'], index: [PAL.index.wood, PAL.index.woodHi, PAL.index.woodLo] }[theme] ?? ['#4f5a55', '#69766f', '#353d39']
  p.shadow(20, FOOT + 36, 19, 4, 0.5)
  p.rect(0, FOOT - 4, 40, 26, c[1]); p.hline(0, FOOT - 4, 40, shade(c[1], 0.15)); p.hline(0, FOOT + 21, 40, c[2])
  p.rect(0, FOOT + 22, 40, 12, c[0]); p.hline(0, FOOT + 33, 40, c[2]); p.vline(0, FOOT + 22, 12, c[2]); p.vline(39, FOOT + 22, 12, c[2])
  if (v === 0) { p.rect(6, FOOT, 12, 9, PAL.paper); p.rect(8, FOOT + 1, 12, 9, PAL.paperDim); for (let k = 0; k < 3; k++) p.hline(9, FOOT + 3 + k * 2, 8, '#6a6250') }
  if (v === 1) { p.rect(25, FOOT + 2, 3, 12, PAL.brassDark); p.rect(21, FOOT - 3, 11, 6, '#2a4a30'); p.glow(26, FOOT + 8, 14, PAL.amber, 0.55); p.rect(6, FOOT + 4, 10, 7, PAL.paper) } // a lamp
  if (v === 2) { p.rect(8, FOOT + 2, 14, 10, '#26302c'); p.rect(9, FOOT + 3, 12, 7, PAL.crt); p.glow(15, FOOT + 6, 9, PAL.crt, 0.4); p.rect(26, FOOT + 6, 8, 3, '#1a1e1c') } // a monitor
  if (v === 3) { p.rect(5, FOOT + 1, 9, 6, '#6a5a44'); p.rect(22, FOOT + 4, 12, 3, PAL.brass) } // a stamp, a nameplate
  return p
}

/** Cardboard archive boxes (b), stacked; v 2 is a fallen pile with spilled files. */
function boxes(theme, v) {
  const p = obj(`boxes-${theme}-${v}`)
  const box = theme === 'lost' ? '#9c8256' : '#8a7b5c'
  const draw = (x, y, w, h) => { p.rect(x, y, w, h, box); p.hline(x, y, w, shade(box, 0.2)); p.vline(x + w - 1, y, h, shade(box, -0.25)); p.hline(x, y + h - 1, w, shade(box, -0.3)); p.rect(x + Math.floor(w / 2) - 3, y + 3, 6, 3, PAL.paperDim) }
  if (v === 2) {
    p.shadow(20, FOOT + 32, 18, 6, 0.4)
    draw(4, FOOT + 14, 18, 14); draw(22, FOOT + 18, 14, 12)
    for (let k = 0; k < 7; k++) p.rect(6 + k * 4, FOOT + 28 + (k % 3), 6, 3, k % 2 ? PAL.paper : PAL.paperDim)
    return p
  }
  p.shadow(20, FOOT + 34, 18, 5, 0.5)
  draw(3, FOOT + 12, 17, 22); draw(20, FOOT + 14, 17, 20); draw(6, FOOT - 6, 16, 18)
  if (v === 1) draw(22, FOOT - 2, 14, 16)
  return p
}

/** A wire storage cage (g), with things inside. */
function cage(v) {
  const p = obj(`cage-${v}`), c = PAL.lost
  p.shadow(20, FOOT + 36, 19, 4, 0.5)
  // contents
  p.rect(5, FOOT + 8, 14, 18, '#7d6644'); p.rect(21, FOOT + 14, 14, 12, v ? '#5a4a3a' : '#6a7064'); p.rect(8, FOOT - 6, 10, 14, '#4a4a40'); p.px(12, FOOT - 2, PAL.brass)
  if (v === 1) { p.rect(24, FOOT - 4, 3, 18, '#3a3028'); p.rect(20, FOOT - 6, 11, 4, '#2a2520') } // an umbrella, a hat
  // mesh
  for (let x = 1; x < TILE; x += 4) p.vline(x, FOOT - 16, 50, c.mesh, 0.85)
  for (let y = FOOT - 16; y < FOOT + 34; y += 4) p.hline(1, y, 38, c.meshLo, 0.8)
  p.frame(1, FOOT - 16, 38, 50, '#3c3a30'); p.hline(1, FOOT - 16, 38, '#9a9680')
  p.rect(30, FOOT + 10, 4, 6, PAL.brass) // a padlock
  return p
}

/** Machinery in the Forgotten Wing (m): a pump, gauges, pipes; v 1 a boiler drum, v 2 a junction box. */
function machine(v) {
  const p = obj(`machine-${v}`), c = PAL.wing
  p.shadow(20, FOOT + 35, 19, 5, 0.55)
  if (v === 1) {
    p.rect(4, FOOT - 12, 32, 46, c.pipeLo); for (let y = FOOT - 12; y < FOOT + 34; y += 6) p.hline(4, y, 32, shade(c.pipeLo, -0.2))
    p.vline(4, FOOT - 12, 46, c.pipe); p.vline(35, FOOT - 12, 46, '#20241a'); p.speckle(4, FOOT - 12, 32, 46, [[c.rust, 0.08]], 4)
    p.rect(14, FOOT + 4, 12, 12, '#1a1c16'); p.rect(16, FOOT + 6, 8, 8, '#c8c09a'); p.vline(20, FOOT + 7, 4, '#a02a20')
    return p
  }
  if (v === 2) {
    p.rect(6, FOOT + 2, 28, 30, '#4a4e44'); p.frame(6, FOOT + 2, 28, 30, '#24261f'); p.rect(10, FOOT + 6, 20, 6, '#c7a23a'); for (let x = 10; x < 30; x += 6) p.rect(x, FOOT + 6, 3, 6, '#1c1a12')
    p.rect(12, FOOT + 16, 4, 4, '#3aa04a'); p.rect(22, FOOT + 16, 4, 4, '#702a20'); for (let k = 0; k < 4; k++) p.vline(9 + k * 7, FOOT - 20, 22, k % 2 ? c.pipeLo : c.pipe)
    return p
  }
  p.rect(2, FOOT + 4, 36, 30, c.pipeLo); p.frame(2, FOOT + 4, 36, 30, '#20241a'); p.hline(2, FOOT + 4, 36, c.pipe)
  p.rect(8, FOOT - 10, 24, 16, c.pipe); p.hline(8, FOOT - 10, 24, shade(c.pipe, 0.2)); p.rect(12, FOOT - 6, 16, 8, '#2a2e22')
  for (const x of [8, 22]) { p.rect(x, FOOT + 10, 9, 9, '#1a1c16'); p.rect(x + 1, FOOT + 11, 7, 7, '#c8c09a'); p.px(x + 4, FOOT + 13, '#a02a20'); p.px(x + 5, FOOT + 14, '#a02a20') }
  p.speckle(2, FOOT + 4, 36, 30, [[c.rust, 0.06]], 9)
  p.rect(0, FOOT + 22, 40, 4, c.pipe); p.hline(0, FOOT + 22, 40, shade(c.pipe, 0.25))
  return p
}

/** A structural support (p): a square concrete pillar with a hazard collar. */
function pillar() {
  const p = obj('pillar'), c = PAL.records
  p.shadow(20, FOOT + 36, 18, 4, 0.6)
  p.rect(6, 0, 28, 8, c.wallHi); p.rect(6, 8, 28, 56, c.wall); p.vline(6, 8, 56, c.wallHi); p.vline(33, 8, 56, c.wallLo)
  p.speckle(7, 8, 26, 56, [[shade(c.wall, -0.08), 0.08]], 3)
  p.rect(6, FOOT + 22, 28, 8, c.hazard); for (let x = 6; x < 34; x += 6) p.rect(x, FOOT + 22, 3, 8, '#1c1a12')
  return p
}

/** A heavy steel rack of crates (R); in the vault, with sealed red-tagged boxes. */
function rack(theme) {
  const p = obj(`rack-${theme}`), c = PAL.records
  p.shadow(20, FOOT + 36, 19, 4, 0.6)
  p.rect(1, 2, 38, 6, c.steel); p.hline(1, 2, 38, shade(c.steel, 0.2))
  for (const x of [1, 37]) p.rect(x, 2, 2, 62, c.steelLo)
  for (let j = 0; j < 3; j++) {
    const y = 10 + j * 18
    p.rect(1, y + 14, 38, 3, c.steel)
    for (let i = 0; i < 2; i++) { const tone = theme === 'vault' ? '#4a3a36' : i ? '#6a5a44' : '#7a6a4a'; p.rect(4 + i * 17, y + 2, 15, 12, tone); p.hline(4 + i * 17, y + 2, 15, shade(tone, 0.15)); if (theme === 'vault') p.rect(9 + i * 17, y + 6, 5, 3, PAL.red) }
  }
  return p
}

/** The plinth at the centre of the vault (z): low, steel, lit red from below. */
function plinth() {
  const p = obj('plinth'), c = PAL.vault
  p.glow(20, FOOT + 22, 20, PAL.red, 0.35)
  p.shadow(20, FOOT + 34, 18, 4, 0.6)
  p.rect(6, FOOT + 4, 28, 12, c.wallHi); p.hline(6, FOOT + 4, 28, c.rivet)
  p.rect(4, FOOT + 16, 32, 16, c.wall); p.frame(4, FOOT + 16, 32, 16, c.wallLo); p.hline(5, FOOT + 24, 30, PAL.red)
  return p
}

/** The heavy entrance doors (n, in the Intake Hall's south wall) and the loading door (n, the Service Exit). */
function outerDoor(kind, part) {
  const p = obj(`door-${kind}-${part}`)
  if (kind === 'entrance') {
    p.rect(0, FOOT + 4, 40, 36, '#1b2420'); p.rect(0, FOOT + 4, 40, 4, '#5a6a60')
    if (part !== 'mid') p.vline(part === 'left' ? 0 : 39, FOOT + 4, 36, '#5a6a60')
    p.rect(4, FOOT + 10, 32, 28, '#2c3a34'); p.frame(4, FOOT + 10, 32, 28, '#151c18'); p.rect(8, FOOT + 14, 24, 10, '#3a5048')
    p.rect(part === 'left' ? 32 : 6, FOOT + 26, 3, 8, PAL.brass)
    p.glow(20, FOOT + 12, 22, '#9ac8b0', 0.2)
  } else {
    p.rect(0, FOOT + 4, 40, 36, '#262c27'); for (let y = FOOT + 6; y < FOOT + 40; y += 3) p.hline(0, y, 40, '#4a524c')
    if (part === 'mid') { p.rect(12, FOOT + 4, 16, 6, '#c9a63c'); for (let x = 12; x < 28; x += 4) p.rect(x, FOOT + 4, 2, 6, '#1c1a12') }
  }
  return p
}

/** The vault door's frame and mechanism (v), and the door itself (D), as five slices of one composition. */
function vaultDoor(slice, open) {
  const p = obj(`vault-${slice}-${open}`), c = PAL.vault
  // the frame wall the mechanism is set in, rising high (it is the archive's heaviest structure)
  p.rect(0, 0, TILE, OBJECT_HEIGHT - 4, c.wallLo); p.hline(0, 0, TILE, c.wallHi); p.rect(0, OBJECT_HEIGHT - 4, TILE, 4, '#000000', 0.6)
  p.speckle(0, 0, TILE, OBJECT_HEIGHT - 4, [[shade(c.wallLo, 0.08), 0.06]], 5)
  if (slice === 'outer-l' || slice === 'outer-r') {
    // hazard frame and a red warning lamp
    p.rect(slice === 'outer-l' ? 26 : 0, 4, 14, 56, '#c7a23a'); for (let y = 4; y < 60; y += 8) p.rect(slice === 'outer-l' ? 26 : 0, y, 14, 4, '#1c1a12')
    p.rect(slice === 'outer-l' ? 6 : 20, 10, 14, 10, '#201818'); p.rect(slice === 'outer-l' ? 8 : 22, 12, 10, 6, PAL.red); p.glow(slice === 'outer-l' ? 13 : 27, 15, 16, PAL.red, 0.6)
    p.rect(slice === 'outer-l' ? 4 : 18, 30, 18, 22, c.wall); p.frame(slice === 'outer-l' ? 4 : 18, 30, 18, 22, '#1a1e22')
    for (let k = 0; k < 3; k++) p.rect((slice === 'outer-l' ? 7 : 21) + k * 5, 34, 3, 3, c.rivet)
    p.rect(slice === 'outer-l' ? 6 : 20, 42, 14, 6, '#101416'); p.rect(slice === 'outer-l' ? 7 : 21, 43, 3, 4, '#3aa04a')
  }
  if (slice === 'inner-l' || slice === 'inner-r' || slice === 'door') {
    // one big round door spanning the three middle slices: centre at the middle of the door slice
    const cx = slice === 'inner-l' ? 60 : slice === 'inner-r' ? -20 : 20, cy = 34, R = 30
    for (let y = 0; y < OBJECT_HEIGHT - 4; y++) for (let x = 0; x < TILE; x++) {
      const d = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2)
      if (open) {
        if (d < R - 2) p.px(x, y, mix('#050606', '#3a1210', Math.max(0, 1 - d / R) * 0.8))
        else if (d < R + 2) p.px(x, y, c.rivet)
      } else {
        if (d < R + 2 && d >= R - 1) p.px(x, y, '#1a1e22')
        else if (d < R - 1) {
          const ring = Math.floor(d / 5)
          p.px(x, y, ring % 2 ? c.wall : shade(c.wall, 0.08))
          if (d < 8) p.px(x, y, c.wallHi)
        }
      }
    }
    if (!open) {
      // bolts around the rim, and the wheel's spokes
      for (let k = 0; k < 16; k++) { const a = (k / 16) * Math.PI * 2; const bx = Math.round(cx + Math.cos(a) * (R - 4)), by = Math.round(cy + Math.sin(a) * (R - 4)); p.rect(bx - 1, by - 1, 3, 3, c.rivet) }
      for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2 + 0.4; for (let r = 4; r < 16; r++) p.px(Math.round(cx + Math.cos(a) * r), Math.round(cy + Math.sin(a) * r), PAL.brass) }
      if (slice === 'door') { p.rect(14, 46, 12, 8, '#101416'); p.rect(15, 47, 10, 3, PAL.red); for (let k = 0; k < 3; k++) for (let j = 0; j < 2; j++) p.px(16 + k * 3, 51 + j * 2, c.rivet) } // the keypad
    } else if (slice === 'door') {
      p.glow(20, 40, 24, PAL.red, 0.4); p.rect(0, OBJECT_HEIGHT - 10, TILE, 10, '#000000', 0.3)
    }
  }
  return p
}

// ---------------------------------------------------------------------------
// Props and items
// ---------------------------------------------------------------------------

/** The Index Terminal: a CRT on a steel console, its screen lit (only drawn when seen now, so lit). */
function terminal() {
  const p = obj('prop-terminal')
  p.glow(20, FOOT + 6, 26, PAL.crt, 0.35)
  p.shadow(20, FOOT + 36, 19, 4, 0.55)
  p.rect(2, FOOT + 14, 36, 20, '#3a4440'); p.frame(2, FOOT + 14, 36, 20, '#1e2422'); p.hline(2, FOOT + 14, 36, '#5e6c66')
  p.rect(8, FOOT + 18, 24, 5, '#20262a'); for (let k = 0; k < 6; k++) p.rect(9 + k * 4, FOOT + 19, 3, 3, '#6a7670')
  p.rect(6, FOOT - 14, 28, 28, '#4a5450'); p.frame(6, FOOT - 14, 28, 28, '#232a27'); p.hline(6, FOOT - 14, 28, '#6a7670')
  p.rect(9, FOOT - 11, 22, 18, '#0c1a12'); p.rect(10, FOOT - 10, 20, 16, PAL.crt)
  for (let k = 0; k < 5; k++) p.hline(12, FOOT - 8 + k * 3, 6 + ((k * 5) % 9), PAL.crtCore)
  for (let y = FOOT - 10; y < FOOT + 6; y += 2) p.hline(10, y, 20, '#000000', 0.18)
  return p
}

/** The card catalogue (F in the Index Hall): a drawer cabinet with one drawer pulled out, a card standing in it. */
function catalogue() {
  const p = drawers('index', 0)
  p.rect(12, FOOT + 10, 9, 4, '#000000', 0.7)
  p.rect(10, FOOT + 14, 13, 8, PAL.index.woodHi); p.frame(10, FOOT + 14, 13, 8, PAL.index.woodLo)
  for (let k = 0; k < 5; k++) p.vline(12 + k * 2, FOOT + 9, 6, PAL.paper)
  p.rect(14, FOOT + 3, 6, 8, '#f2e8c8'); p.hline(15, FOOT + 5, 4, '#6a6250'); p.hline(15, FOOT + 7, 3, '#6a6250')
  p.glow(17, FOOT + 8, 10, PAL.amberCore, 0.25)
  return p
}

/** The night ledger (F in the Registry Office): a great open book on its table, under a green-shaded lamp. */
function ledger() {
  const p = obj('prop-ledger'), c = PAL.registry
  p.glow(22, FOOT + 6, 26, PAL.amber, 0.5)
  p.shadow(20, FOOT + 36, 19, 4, 0.55)
  p.rect(0, FOOT - 2, 40, 24, c.woodHi); p.hline(0, FOOT - 2, 40, shade(c.woodHi, 0.15)); p.rect(0, FOOT + 22, 40, 12, c.wood); p.hline(0, FOOT + 33, 40, c.woodLo)
  p.rect(5, FOOT + 1, 30, 18, '#3a1a12'); p.rect(6, FOOT + 2, 13, 15, '#efe2c0'); p.rect(21, FOOT + 2, 13, 15, '#e6d8b4'); p.vline(20, FOOT + 1, 18, '#2a120c')
  for (let k = 0; k < 6; k++) { p.hline(8, FOOT + 4 + k * 2, 9, '#5a4a3a'); p.hline(23, FOOT + 4 + k * 2, 8 + (k % 2), '#5a4a3a') }
  p.rect(23, FOOT + 15, 5, 2, '#3a3a6a') // a pen
  p.rect(30, FOOT - 16, 3, 18, PAL.brassDark); p.rect(25, FOOT - 20, 13, 6, '#2a5a34'); p.hline(25, FOOT - 15, 13, PAL.amberCore)
  return p
}

/** The Lost Property cabinet (F in Lost Property): a counter cabinet with a wire window and a bell. */
function lostCabinet() {
  const p = obj('prop-lost-property'), c = PAL.lost
  p.glow(20, FOOT - 4, 20, PAL.amber, 0.3)
  p.shadow(20, FOOT + 36, 19, 4, 0.55)
  p.rect(2, FOOT - 18, 36, 52, '#5a4c38'); p.frame(2, FOOT - 18, 36, 52, '#2e261a'); p.hline(2, FOOT - 18, 36, '#7a6a50')
  p.rect(6, FOOT - 14, 28, 22, '#1c1812'); for (let x = 6; x < 34; x += 3) p.vline(x, FOOT - 14, 22, c.mesh, 0.7); for (let y = FOOT - 14; y < FOOT + 8; y += 3) p.hline(6, y, 28, c.meshLo, 0.7)
  p.rect(4, FOOT + 8, 32, 4, '#7a6a50'); p.rect(16, FOOT + 4, 7, 4, PAL.brass); p.px(19, FOOT + 3, PAL.amberCore)
  p.rect(8, FOOT + 16, 24, 8, PAL.paperDim); p.text(10, FOOT + 18, 'LOST', '#3a3226')
  return p
}

/** An item on a shelf, seen now: a manila record folder with a red stamp, or a clearance tag on its clip. */
function itemRecord() {
  const p = obj('item-record')
  p.shadow(22, FOOT + 14, 9, 2, 0.5)
  p.rect(12, FOOT + 2, 18, 12, PAL.manilaDark); p.rect(13, FOOT + 1, 17, 12, PAL.manila); p.rect(13, FOOT, 7, 2, PAL.manila)
  p.hline(13, FOOT + 1, 17, shade(PAL.manila, 0.2)); p.rect(22, FOOT + 6, 6, 4, PAL.stamp); p.rect(15, FOOT + 5, 5, 1, PAL.manilaDark); p.rect(15, FOOT + 8, 4, 1, PAL.manilaDark)
  p.glow(21, FOOT + 7, 12, PAL.amberCore, 0.18)
  return p
}
function itemTag() {
  const p = obj('item-clearance-tag')
  p.shadow(20, FOOT + 14, 7, 2, 0.5)
  p.rect(17, FOOT - 1, 6, 3, '#9aa4aa'); p.rect(14, FOOT + 2, 12, 12, '#e6e2d2'); p.frame(14, FOOT + 2, 12, 12, '#5a6066')
  p.rect(15, FOOT + 3, 10, 3, PAL.red); p.rect(16, FOOT + 8, 4, 4, '#6a7a8a'); p.hline(21, FOOT + 9, 3, '#3a3a3a'); p.hline(21, FOOT + 11, 3, '#3a3a3a')
  p.glow(20, FOOT + 8, 10, '#ffffff', 0.15)
  return p
}

// ---------------------------------------------------------------------------
// The Redactor
// ---------------------------------------------------------------------------

/**
 * The Redactor, 48 × 80 per frame: a very tall, very thin figure made of the archive. A long coat of filed paper and
 * index cards, arms that hang past its knees ending in long fingers stained with ink, and a head that is a sheet of
 * paper folded over a face, struck through by one black redaction bar where the eyes should be. Twine and staples hold
 * it together; a tag on a string hangs from its neck. Frames: 0 still, 1 still (the coat shifts), 2 leaning (its head
 * tilts toward you), 3 torn (a glitch frame: it is not quite there).
 */
export function redactor() {
  const W = 48, H = 80, FRAMES = 4
  const sheet = new Pic(W * FRAMES, H, 'redactor')
  const ink = '#050505', coat = '#1e1c1b', coatHi = '#34302c', paper = '#d6ccad', paperLo = '#958b6d', paperHi = '#efe6c8'
  for (let f = 0; f < FRAMES; f++) {
    const p = new Pic(W, H, `redactor-${f}`)
    const lean = f === 2 ? 4 : f === 1 ? 1 : 0 // the head and shoulders lean toward you
    const cxAt = (y) => 24 + Math.round(lean * Math.max(0, 1 - (y - 8) / 50))
    p.shadow(24, 77, 11, 2, 0.4)
    // Legs: two stalks, too thin, the knees bending the wrong way.
    for (let y = 58; y < 78; y++) { const k = y < 67 ? Math.floor((y - 58) / 3) : 3 - Math.floor((y - 67) / 4); p.px(20 - k, y, ink); p.px(21 - k, y, ink); p.px(27 + k, y, ink); p.px(28 + k, y, ink) }
    p.hline(14, 78, 6, ink); p.hline(29, 78, 6, ink)
    // The coat: shoulders high and narrow, pinched at the waist, then tails of torn paper hanging to the shins.
    for (let y = 20; y < 66; y++) {
      const t = (y - 20) / 46
      let half = y < 24 ? 9 - (24 - y) : y < 36 ? 9 - Math.floor((y - 24) / 3) : 5 + Math.floor((y - 36) / 3)
      half = Math.min(half, 12)
      const cx = cxAt(y) + (f === 1 && y > 50 ? 1 : 0)
      for (let x = -half; x < half; x++) {
        // ragged tails: gaps in the hem
        if (y > 52 && hash(f * 3 + 17, Math.floor((x + 20) / 3), 0) < (y - 52) / 16) continue
        p.px(cx + x, y, x === -half || x === half - 1 ? ink : hash(5, cx + x, y) < 0.08 ? coatHi : coat)
      }
      if (t < 0.3) p.px(cx - 1, y, '#0c0b0a') // the seam down the front
    }
    // A few sheets of paper caught in the coat, and the twine that binds it.
    for (const [dx, y, w, h] of [[-6, 40, 5, 3], [2, 46, 4, 4], [-3, 55, 4, 5], [4, 58, 3, 5]]) { const x = cxAt(y) + dx; p.rect(x, y, w, h, paperLo); p.hline(x, y, w, paper) }
    for (let x = -6; x < 6; x++) p.px(cxAt(34) + x, 34 + (x % 3 === 0 ? 1 : 0), '#7a6a48')
    // Arms: far too long and jointed twice, hanging past the knees, ending in long dark fingers like pen nibs.
    const shoulderY = 22
    for (const side of [-1, 1]) {
      const sx = cxAt(shoulderY) + side * 9
      const reach = f === 2 && side === 1 ? -7 : 0 // one hand lifts toward you
      let x = sx, y = shoulderY
      const path = [[side * 2, 10], [side * 1, 12], [-side * 1, 14 + reach]]
      for (const [dx, dy] of path) { for (let k = 0; k < dy; k++) { p.px(Math.round(x + (dx * k) / dy), y + k, ink); p.px(Math.round(x + (dx * k) / dy) + side, y + k, coat) } x += dx; y += dy }
      for (let k = -1; k <= 2; k++) p.vline(x + k * side, y, 5 + ((k + 2) % 2) * 3, ink)
      p.px(x + 2 * side, y + 7, '#20344a') // ink dripping from a fingertip
    }
    // The neck: too long.
    p.rect(cxAt(14) - 1, 12, 3, 9, ink)
    // The head: a sheet of paper folded over where a face should be, narrow and tall, turned when it leans.
    const hx = cxAt(2) - 6 + (f === 2 ? 2 : 0), hy = 0
    for (let y = 0; y < 15; y++) {
      const skew = f === 2 ? Math.floor(y / 5) : 0
      const w = y < 2 ? 10 : y > 12 ? 9 : 12
      for (let x = 0; x < w; x++) {
        const edge = x === 0 || x === w - 1 || y === 0 || y === 14
        p.px(hx + x + (12 - w) / 2 - skew, hy + y, edge ? paperLo : x < 3 ? paperHi : hash(9, x, y) < 0.1 ? paperLo : paper)
      }
    }
    p.rect(hx + 8, hy, 4, 3, paperLo) // the turned-down corner
    p.vline(hx + 6, hy + 1, 13, '#b8ad8c') // the fold
    // The redaction bar where the eyes should be, wider than the head.
    p.rect(hx - 3, hy + 5, 18, 3, ink)
    // Typed lines; on the leaning frame a slit opens below them.
    p.hline(hx + 2, hy + 10, 7, '#6a624c'); p.hline(hx + 3, hy + 12, 5, '#6a624c')
    if (f === 2) { p.rect(hx + 2, hy + 10, 8, 2, ink); p.px(hx + 3, hy + 12, ink) }
    // The tag hanging at its throat.
    p.vline(cxAt(22), 22, 4, '#7a6a48'); p.rect(cxAt(22) - 2, 26, 5, 5, '#d8d0b8'); p.hline(cxAt(22) - 1, 27, 3, PAL.red)
    if (f === 3) {
      // A glitch frame: slices shifted sideways, some rows gone. It is not quite there.
      const copy = new Uint8Array(p.rgba)
      p.rgba.fill(0)
      for (let y = 0; y < H; y++) {
        if (y % 7 === 3) continue
        const shift = [0, 3, -2, 0, 5, -4, 0, 2][Math.floor(y / 10)]
        for (let x = 0; x < W; x++) {
          const sx = x - shift
          if (sx < 0 || sx >= W) continue
          const i = (y * W + x) * 4, j = (y * W + sx) * 4
          for (let k = 0; k < 4; k++) p.rgba[i + k] = copy[j + k]
        }
      }
    }
    sheet.draw(p, f * W, 0)
  }
  return sheet
}
export const REDACTOR_FRAME = { width: 48, height: 80, frames: 4 }

// ---------------------------------------------------------------------------
// The sheets
// ---------------------------------------------------------------------------

/** Every ground cell, by name, in order. */
export function groundCells() {
  const cells = []
  const floors = { intake: floorIntake, index: floorIndex, stacks: floorStacks, lost: floorLost, wing: floorWing, records: floorRecords, registry: floorRegistry, vault: floorVault, exit: floorExit }
  for (const theme of THEMES) for (let v = 0; v < (theme === 'wing' ? 4 : 3); v++) cells.push([`floor-${theme}-${v}`, floors[theme](v)])
  cells.push(['lane-l', intakeLane('l')], ['lane-m', intakeLane('m')], ['lane-r', intakeLane('r')])
  cells.push(['grate-0', grate(0)], ['grate-1', grate(1)], ['sealed', sealed()], ['exit-stair', exitStair()], ['vault-threshold', vaultThreshold()])
  for (const edges of ['', 'n', 'e', 's', 'w', 'ne', 'nw', 'es', 'sw', 'ns', 'ew', 'nes', 'nsw', 'new', 'esw', 'nesw']) cells.push([`cap-${edges || 'x'}`, wallCap(edges, 0)])
  for (const theme of THEMES) for (const feature of [...new Set(FACE_FEATURES[theme])]) cells.push([`face-${theme}-${feature}`, wallFace(theme, feature)])
  const v = new Pic(TILE, TILE, 'void'); v.rect(0, 0, TILE, TILE, PAL.ink); cells.push(['void', v])
  return cells
}

/** Every object cell, by name, in order. */
export function objectCells() {
  const cells = []
  for (const side of ['L', 'R']) for (const north of [false, true]) for (const south of [false, true]) for (let v = 0; v < 3; v++) cells.push([`stack-${side}${north ? 'n' : ''}${south ? 's' : ''}-${v}`, stackShelf(side, north, south, v)])
  for (const side of ['L', 'R']) for (const north of [false, true]) for (const south of [false, true]) cells.push([`slot-${side}${north ? 'n' : ''}${south ? 's' : ''}`, stackShelf(side, north, south, 0, true)])
  cells.push(['slot-vault', vaultShelf()])
  for (const theme of ['index', 'registry']) for (let v = 0; v < 2; v++) cells.push([`drawers-${theme}-${v}`, drawers(theme, v)])
  for (const theme of ['intake', 'registry', 'lost', 'index']) for (let v = 0; v < 4; v++) cells.push([`desk-${theme}-${v}`, desk(theme, v)])
  for (const theme of ['stacks', 'lost']) for (let v = 0; v < 3; v++) cells.push([`boxes-${theme}-${v}`, boxes(theme, v)])
  for (let v = 0; v < 2; v++) cells.push([`cage-${v}`, cage(v)])
  for (let v = 0; v < 3; v++) cells.push([`machine-${v}`, machine(v)])
  cells.push(['pillar', pillar()], ['rack-records', rack('records')], ['rack-vault', rack('vault')], ['plinth', plinth()])
  for (const kind of ['entrance', 'loading']) for (const part of ['left', 'mid', 'right']) cells.push([`door-${kind}-${part}`, outerDoor(kind, part)])
  for (const open of [false, true]) for (const slice of ['outer-l', 'inner-l', 'door', 'inner-r', 'outer-r']) cells.push([`vault-${slice}${open ? '-open' : ''}`, vaultDoor(slice, open)])
  cells.push(['prop-terminal', terminal()], ['prop-catalogue', catalogue()], ['prop-ledger', ledger()], ['prop-lost-property', lostCabinet()])
  cells.push(['item-record', itemRecord()], ['item-clearance-tag', itemTag()])
  return cells
}

/** Packs cells into one sheet, `columns` to a row. */
export function pack(cells, cellW, cellH, columns) {
  const rows = Math.ceil(cells.length / columns)
  const sheet = new Pic(cellW * columns, cellH * rows, 'sheet')
  cells.forEach(([, pic], i) => {
    if (pic.w !== cellW || pic.h !== cellH) throw new Error(`cell ${cells[i][0]} is ${pic.w} × ${pic.h}, expected ${cellW} × ${cellH}`)
    sheet.draw(pic, (i % columns) * cellW, Math.floor(i / columns) * cellH)
  })
  return sheet
}
export const COLUMNS = 12
