import { describe, expect, it } from 'vitest'
import { createConfig } from './config'
import { createNullArchiveWorld } from './missions/nullArchive'
import { observe } from './observation'
import { positionKey } from './pathing'
import { createRng } from './rng'
import { at, teleport, unlockVault } from './testing'
import type { Position } from './types'
import { blocksSight, hasLineOfSight, lineCrossing, visibleTilePositions } from './visibility'
import { applyDeltas } from './world'
import type { BaseTile, WorldState } from './world'

// "If A can see B, then B can see A." These tests prove it three ways: against an
// independent exact-geometry reference, exhaustively on every pair of tiles in the real
// map, and on randomly generated walls. They also keep a copy of the OLD method, to show
// that these tests really would have caught its asymmetry.

// The synthetic test rooms ("arenas") are 20 x 14. The real map is 48 x 32 (see MAP_WIDTH below).
const WIDTH = 20
const HEIGHT = 14

// ---------------------------------------------------------------------------
// Test worlds
// ---------------------------------------------------------------------------

interface ArenaOptions {
  readonly walls?: readonly (readonly [number, number])[]
  readonly shelves?: readonly (readonly [number, number])[]
  readonly furniture?: readonly (readonly [number, number])[]
  readonly doors?: readonly (readonly [number, number])[]
}

/** An empty room with a solid border, plus whatever tiles are placed in it. */
function arena(options: ArenaOptions = {}): WorldState {
  const base = createNullArchiveWorld(1)
  const tiles: BaseTile[][] = Array.from({ length: HEIGHT }, (_, y) =>
    Array.from({ length: WIDTH }, (_, x): BaseTile => (x === 0 || y === 0 || x === WIDTH - 1 || y === HEIGHT - 1 ? 'wall' : 'floor')),
  )
  const place = (list: ArenaOptions['walls'], tile: BaseTile) => {
    for (const [x, y] of list ?? []) (tiles[y] as BaseTile[])[x] = tile
  }
  place(options.walls, 'wall')
  place(options.shelves, 'shelf')
  place(options.furniture, 'furniture')
  place(options.doors, 'door') // a door tile with no door entity is a closed door: it blocks sight
  return { ...base, map: { ...base.map, tiles } }
}

/** A room scattered with random walls and shelves (the same seed always gives the same room). */
function randomRoom(seed: number, wallChance: number): WorldState {
  const rng = createRng(seed)
  const walls: [number, number][] = []
  const shelves: [number, number][] = []
  for (let y = 1; y < HEIGHT - 1; y++) {
    for (let x = 1; x < WIDTH - 1; x++) {
      if (rng.chance(wallChance)) walls.push([x, y])
      else if (rng.chance(0.08)) shelves.push([x, y])
    }
  }
  return arena({ walls, shelves })
}

function flipCorridor(world: WorldState): WorldState {
  const layout = (world.entities['corridor'] as { fields: { layout: 'A' | 'B' } }).fields.layout
  return applyDeltas(world, [{ entityId: 'corridor', field: 'layout', from: layout, to: layout === 'A' ? 'B' : 'A' }])
}

const real = createNullArchiveWorld(42) // layout B, vault locked
const realStates: [string, WorldState][] = [
  ['the real map, layout B, vault locked', real],
  ['the real map, layout A, vault locked', flipCorridor(real)],
  ['the real map, layout B, vault open', unlockVault(real)],
  ['the real map, layout A, vault open', unlockVault(flipCorridor(real))],
]

// Every pair of tiles on the 48 x 32 map is about 1.2 million pairs: allow these tests more than the default 5 seconds.
const SLOW = 60_000
const MAP_WIDTH = real.map.width
const MAP_HEIGHT = real.map.height
const everyTile: Position[] = Array.from({ length: WIDTH * HEIGHT }, (_, i) => at(i % WIDTH, Math.floor(i / WIDTH)))
const everyMapTile: Position[] = Array.from({ length: MAP_WIDTH * MAP_HEIGHT }, (_, i) => at(i % MAP_WIDTH, Math.floor(i / MAP_WIDTH)))
/** Calls `check` for every unordered pair of distinct tiles (of the arena by default, or of the real map). */
function forEveryPair(check: (a: Position, b: Position) => void, tiles: readonly Position[] = everyTile) {
  for (let i = 0; i < tiles.length; i++) {
    for (let j = i + 1; j < tiles.length; j++) check(tiles[i] as Position, tiles[j] as Position)
  }
}

// ---------------------------------------------------------------------------
// The previous method, kept here only so the tests can prove they catch its problem
// ---------------------------------------------------------------------------

function bresenham(a: Position, b: Position): Position[] {
  const points: Position[] = []
  const dx = Math.abs(b.x - a.x)
  const dy = Math.abs(b.y - a.y)
  const stepX = a.x < b.x ? 1 : -1
  const stepY = a.y < b.y ? 1 : -1
  let error = dx - dy
  let x = a.x
  let y = a.y
  for (;;) {
    points.push({ x, y })
    if (x === b.x && y === b.y) return points
    const doubled = 2 * error
    if (doubled > -dy) {
      error -= dy
      x += stepX
    }
    if (doubled < dx) {
      error += dx
      y += stepY
    }
  }
}

function oldHasLineOfSight(world: WorldState, a: Position, b: Position): boolean {
  return bresenham(a, b).slice(1, -1).every((tile) => !blocksSight(world, tile))
}

// ---------------------------------------------------------------------------
// An independent, exact reference: which tiles does the segment really pass through?
// (Rational arithmetic on whole numbers; shares no code with lineCrossing.)
// ---------------------------------------------------------------------------

interface Fraction {
  readonly n: number
  readonly d: number // always positive
}
const fraction = (n: number, d: number): Fraction => (d < 0 ? { n: -n, d: -d } : { n, d })
const less = (a: Fraction, b: Fraction) => a.n * b.d < b.n * a.d

/** The stretch of the segment (as fractions from 0 to 1) where one coordinate is strictly inside tile `t`. */
function coordinateWindow(a: number, b: number, t: number): readonly [Fraction, Fraction] | 'always' | 'never' {
  const d = b - a
  if (d === 0) return a === t ? 'always' : 'never'
  const first = fraction(2 * t - 1 - 2 * a, 2 * d)
  const second = fraction(2 * t + 1 - 2 * a, 2 * d)
  return less(first, second) ? [first, second] : [second, first]
}

function referenceCrossing(a: Position, b: Position): { tiles: Set<string>; corners: Set<string> } {
  const tiles = new Set<string>()
  const corners = new Set<string>()
  const zero = fraction(0, 1)
  const one = fraction(1, 1)

  for (let ty = Math.min(a.y, b.y); ty <= Math.max(a.y, b.y); ty++) {
    for (let tx = Math.min(a.x, b.x); tx <= Math.max(a.x, b.x); tx++) {
      if ((tx === a.x && ty === a.y) || (tx === b.x && ty === b.y)) continue
      const windows = [coordinateWindow(a.x, b.x, tx), coordinateWindow(a.y, b.y, ty)]
      if (windows.includes('never')) continue
      let low: Fraction | undefined
      let high: Fraction | undefined
      for (const window of windows) {
        if (window === 'always' || window === 'never') continue
        if (!low || less(low, window[0])) low = window[0]
        if (!high || less(window[1], high)) high = window[1]
      }
      // The open stretch (low, high) must be non-empty and overlap the segment [0, 1].
      if (low && high && less(low, high) && less(low, one) && less(zero, high)) tiles.add(positionKey({ x: tx, y: ty }))
    }
  }

  // Corner points (half-way between tile centres in both directions) that lie ON the segment.
  const v = { x: 2 * (b.x - a.x), y: 2 * (b.y - a.y) }
  const signX = b.x >= a.x ? 1 : -1
  const signY = b.y >= a.y ? 1 : -1
  for (let py = Math.min(a.y, b.y) - 1; py <= Math.max(a.y, b.y); py++) {
    for (let px = Math.min(a.x, b.x) - 1; px <= Math.max(a.x, b.x); px++) {
      const w = { x: 2 * px + 1 - 2 * a.x, y: 2 * py + 1 - 2 * a.y }
      const onLine = v.x * w.y - v.y * w.x === 0
      const along = v.x * w.x + v.y * w.y
      if (!onLine || along <= 0 || along >= v.x * v.x + v.y * v.y) continue
      const entered = { x: px + (signX > 0 ? 1 : 0), y: py + (signY > 0 ? 1 : 0) }
      const left = { x: px + (signX > 0 ? 0 : 1), y: py + (signY > 0 ? 0 : 1) }
      corners.add([positionKey({ x: entered.x, y: left.y }), positionKey({ x: left.x, y: entered.y })].sort().join('|'))
    }
  }
  return { tiles, corners }
}

const cornerKey = (pair: readonly [Position, Position]) => pair.map(positionKey).sort().join('|')

function referenceHasLineOfSight(world: WorldState, a: Position, b: Position): boolean {
  const { tiles, corners } = referenceCrossing(a, b)
  for (const key of tiles) {
    const [x, y] = key.split(',').map(Number)
    if (blocksSight(world, { x: x as number, y: y as number })) return false
  }
  for (const key of corners) {
    const sides = (key.split('|') as string[]).map((tile) => {
      const [x, y] = tile.split(',').map(Number)
      return blocksSight(world, { x: x as number, y: y as number })
    })
    if (sides.every(Boolean)) return false
  }
  return true
}

// ---------------------------------------------------------------------------
// 1. The traversal is exactly right
// ---------------------------------------------------------------------------

describe('lineCrossing matches an independent exact calculation', () => {
  it('finds exactly the tiles the segment passes through, for every pair in a 10 x 10 area', () => {
    for (let a = 0; a < 100; a++) {
      for (let b = 0; b < 100; b++) {
        const from = at(a % 10, Math.floor(a / 10))
        const to = at(b % 10, Math.floor(b / 10))
        const got = lineCrossing(from, to)
        const want = referenceCrossing(from, to)
        const gotTiles = got.tiles.map(positionKey)
        expect(new Set(gotTiles), `tiles ${positionKey(from)} -> ${positionKey(to)}`).toEqual(want.tiles)
        expect(gotTiles.length, `no tile listed twice ${positionKey(from)} -> ${positionKey(to)}`).toBe(want.tiles.size)
        expect(new Set(got.corners.map(cornerKey)), `corners ${positionKey(from)} -> ${positionKey(to)}`).toEqual(want.corners)
        expect(got.corners.length).toBe(want.corners.size)
      }
    }
  })

  it('also does so for longer lines across the whole map size (seeded random pairs)', () => {
    const rng = createRng(2024)
    for (let i = 0; i < 4000; i++) {
      const from = at(rng.nextInt(MAP_WIDTH), rng.nextInt(MAP_HEIGHT))
      const to = at(rng.nextInt(MAP_WIDTH), rng.nextInt(MAP_HEIGHT))
      const got = lineCrossing(from, to)
      const want = referenceCrossing(from, to)
      expect(new Set(got.tiles.map(positionKey))).toEqual(want.tiles)
      expect(new Set(got.corners.map(cornerKey))).toEqual(want.corners)
    }
  })

  it('lists the tiles in order along the line (each step moves to a neighbouring tile or diagonally through a corner)', () => {
    for (const [from, to] of [
      [at(0, 0), at(9, 4)],
      [at(12, 1), at(3, 11)],
      [at(5, 5), at(5, 1)],
    ] as const) {
      const path = [from, ...lineCrossing(from, to).tiles, to]
      for (let i = 1; i < path.length; i++) {
        const step = Math.abs((path[i] as Position).x - (path[i - 1] as Position).x) + Math.abs((path[i] as Position).y - (path[i - 1] as Position).y)
        expect(step === 1 || step === 2).toBe(true)
      }
    }
  })

  it('is the same set of tiles and corners in both directions', () => {
    for (let a = 0; a < MAP_WIDTH * MAP_HEIGHT; a += 7) {
      for (let b = 0; b < MAP_WIDTH * MAP_HEIGHT; b += 11) {
        const from = everyMapTile[a] as Position
        const to = everyMapTile[b] as Position
        const forward = lineCrossing(from, to)
        const back = lineCrossing(to, from)
        expect(new Set(forward.tiles.map(positionKey))).toEqual(new Set(back.tiles.map(positionKey)))
        expect(new Set(forward.corners.map(cornerKey))).toEqual(new Set(back.corners.map(cornerKey)))
      }
    }
  })
})

// ---------------------------------------------------------------------------
// 2. Line of sight is symmetric
// ---------------------------------------------------------------------------

describe('line of sight is symmetric on the real map', () => {
  it.each(realStates)('%s: every pair of tiles agrees in both directions', (_name, world) => {
    let checked = 0
    forEveryPair((a, b) => {
      expect(hasLineOfSight(world, a, b), `${positionKey(a)} <-> ${positionKey(b)}`).toBe(hasLineOfSight(world, b, a))
      checked++
    }, everyMapTile)
    expect(checked).toBe((MAP_WIDTH * MAP_HEIGHT * (MAP_WIDTH * MAP_HEIGHT - 1)) / 2)
  }, SLOW)
})

describe('line of sight is symmetric in other geometries', () => {
  const geometries: [string, WorldState][] = [
    ['an empty room', arena()],
    ['a single pillar', arena({ walls: [[9, 6]] })],
    ['pillars in a grid', arena({ walls: [[4, 3], [4, 7], [8, 3], [8, 7], [12, 3], [12, 7], [16, 3], [16, 7]] })],
    ['a diagonal wall (a staircase of touching corners)', arena({ walls: [[3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 8], [9, 9]] })],
    ['a zig-zag wall with gaps between its corners', arena({ walls: [[5, 2], [6, 3], [5, 4], [6, 5], [5, 6], [6, 7], [5, 8]] })],
    ['an L-shaped corner', arena({ walls: [[8, 2], [8, 3], [8, 4], [8, 5], [8, 6], [9, 6], [10, 6], [11, 6], [12, 6]] })],
    ['a wall with a doorway', arena({ walls: [[10, 1], [10, 2], [10, 3], [10, 4], [10, 6], [10, 7], [10, 8], [10, 9], [10, 10], [10, 11], [10, 12]] })],
    ['a closed door in a wall', arena({ walls: [[10, 1], [10, 2], [10, 3], [10, 4], [10, 6], [10, 7], [10, 8]], doors: [[10, 5]] })],
    ['rows of shelves and furniture (transparent)', arena({ shelves: [[4, 3], [5, 3], [6, 3], [4, 7], [5, 7], [6, 7]], furniture: [[12, 5], [13, 5]] })],
    ['a room full of everything', arena({ walls: [[6, 4], [7, 5]], shelves: [[9, 6], [10, 6]], furniture: [[12, 8]], doors: [[14, 9]] })],
  ]

  it.each(geometries)('%s: every pair of tiles agrees in both directions', (_name, world) => {
    forEveryPair((a, b) => {
      expect(hasLineOfSight(world, a, b), `${positionKey(a)} <-> ${positionKey(b)}`).toBe(hasLineOfSight(world, b, a))
    })
  })

  it.each([1, 2, 3, 4, 5, 6])('a random room (seed %i, about 20%% walls): every pair agrees in both directions', (seed) => {
    const world = randomRoom(seed, 0.2)
    forEveryPair((a, b) => {
      expect(hasLineOfSight(world, a, b), `${positionKey(a)} <-> ${positionKey(b)}`).toBe(hasLineOfSight(world, b, a))
    })
  })

  it.each([11, 12, 13, 14])('a crowded random room (seed %i, about 40%% walls): every pair agrees in both directions', (seed) => {
    const world = randomRoom(seed, 0.4)
    forEveryPair((a, b) => {
      expect(hasLineOfSight(world, a, b), `${positionKey(a)} <-> ${positionKey(b)}`).toBe(hasLineOfSight(world, b, a))
    })
  })
})

describe('what a viewer sees is mutual', () => {
  it.each(realStates)('%s: if A is in view of B then B is in view of A', (_name, world) => {
    for (const viewer of everyMapTile.filter((_, i) => i % 3 === 0)) {
      const seen = visibleTilePositions(world, viewer, 5)
      for (const target of seen) {
        const back = visibleTilePositions(world, target, 5).map(positionKey)
        expect(back, `${positionKey(viewer)} sees ${positionKey(target)}`).toContain(positionKey(viewer))
      }
    }
  })
})

// ---------------------------------------------------------------------------
// 3. The symmetry fix did not weaken any restriction
// ---------------------------------------------------------------------------

describe('the new method is never more permissive than the old one', () => {
  it.each(realStates)('%s: nothing the old method blocked is now visible', (_name, world) => {
    forEveryPair((a, b) => {
      for (const [from, to] of [[a, b], [b, a]] as const) {
        if (!oldHasLineOfSight(world, from, to)) {
          expect(hasLineOfSight(world, from, to), `${positionKey(from)} -> ${positionKey(to)}`).toBe(false)
        }
      }
    }, everyMapTile)
  }, SLOW)
  it.each([1, 2, 3])('in a random room (seed %i) too', (seed) => {
    const world = randomRoom(seed, 0.25)
    forEveryPair((a, b) => {
      for (const [from, to] of [[a, b], [b, a]] as const) {
        if (!oldHasLineOfSight(world, from, to)) expect(hasLineOfSight(world, from, to)).toBe(false)
      }
    })
  })

  it('the old method really was asymmetric on the real map (so these tests would have caught it)', () => {
    let disagreements = 0
    forEveryPair((a, b) => {
      if (oldHasLineOfSight(real, a, b) !== oldHasLineOfSight(real, b, a)) disagreements++
    }, everyMapTile)
    expect(disagreements).toBeGreaterThan(0)
    let now = 0
    forEveryPair((a, b) => {
      if (hasLineOfSight(real, a, b) !== hasLineOfSight(real, b, a)) now++
    }, everyMapTile)
    expect(now).toBe(0)
  })

  it('agrees with an independent exact-geometry reference everywhere it is asked', () => {
    for (const world of [real, flipCorridor(real), randomRoom(7, 0.3), randomRoom(8, 0.15)]) {
      const rng = createRng(99)
      for (let i = 0; i < 3000; i++) {
        const a = at(rng.nextInt(world.map.width), rng.nextInt(world.map.height))
        const b = at(rng.nextInt(world.map.width), rng.nextInt(world.map.height))
        expect(hasLineOfSight(world, a, b), `${positionKey(a)} -> ${positionKey(b)}`).toBe(referenceHasLineOfSight(world, a, b))
      }
    }
  })
})

// ---------------------------------------------------------------------------
// 4. The rules that must keep working, checked in both directions
// ---------------------------------------------------------------------------

describe('walls, doors, shelves and corners, in both directions', () => {
  const seesBothWays = (world: WorldState, a: Position, b: Position): boolean => {
    const forward = hasLineOfSight(world, a, b)
    expect(hasLineOfSight(world, b, a), `${positionKey(a)} <-> ${positionKey(b)} must agree`).toBe(forward)
    return forward
  }

  it('a wall in the way blocks the view, on any straight line', () => {
    const world = arena({ walls: [[6, 5]] })
    expect(seesBothWays(world, at(3, 5), at(9, 5))).toBe(false) // along a row
    expect(seesBothWays(world, at(5, 2), at(5, 8))).toBe(true) // the next column over: the wall is not on this line
    expect(seesBothWays(world, at(6, 3), at(6, 8))).toBe(false) // along the column through the wall
    expect(seesBothWays(world, at(4, 4), at(8, 6))).toBe(false) // along a slope through the wall
    expect(seesBothWays(world, at(3, 5), at(9, 6))).toBe(false) // a shallow slope that crosses the wall
  })

  it('you can still see the wall itself', () => {
    const world = arena({ walls: [[6, 5]] })
    expect(seesBothWays(world, at(3, 5), at(6, 5))).toBe(true)
    expect(seesBothWays(world, at(9, 5), at(6, 5))).toBe(true)
  })

  it('a line that passes exactly halfway between two tiles is blocked if either tile is a wall', () => {
    // From (3,3) to (5,4) the line passes through both (4,3) and (4,4).
    const a = at(3, 3)
    const b = at(5, 4)
    expect(seesBothWays(arena(), a, b)).toBe(true)
    expect(seesBothWays(arena({ walls: [[4, 3]] }), a, b)).toBe(false)
    expect(seesBothWays(arena({ walls: [[4, 4]] }), a, b)).toBe(false)
  })

  it('the old method disagreed with itself on exactly that case', () => {
    const world = arena({ walls: [[4, 3]] })
    expect(oldHasLineOfSight(world, at(3, 3), at(5, 4))).toBe(false)
    expect(oldHasLineOfSight(world, at(5, 4), at(3, 3))).toBe(true) // the bug: looking back, the wall was skipped
  })

  it('you cannot see through a diagonal seam between two walls', () => {
    // The line from (5,5) to (6,6) passes exactly through the corner shared by (6,5) and (5,6).
    expect(seesBothWays(arena({ walls: [[6, 5], [5, 6]] }), at(5, 5), at(6, 6))).toBe(false)
    // A longer diagonal through a seam of two walls.
    expect(seesBothWays(arena({ walls: [[5, 4], [4, 5]] }), at(3, 3), at(7, 7))).toBe(false)
  })

  it('a single wall corner does not hide what lies past it (only a closed seam does)', () => {
    expect(seesBothWays(arena({ walls: [[6, 5]] }), at(5, 5), at(6, 6))).toBe(true)
    expect(seesBothWays(arena({ walls: [[5, 6]] }), at(5, 5), at(6, 6))).toBe(true)
    expect(seesBothWays(arena({ walls: [[5, 4]] }), at(3, 3), at(7, 7))).toBe(true)
  })

  it('a long diagonal blocked by a wall that sits ON it', () => {
    expect(seesBothWays(arena({ walls: [[5, 5]] }), at(3, 3), at(7, 7))).toBe(false)
  })

  it('a locked door blocks, in both directions', () => {
    const outside = at(43, 18)
    const inside = at(43, 20)
    expect(seesBothWays(real, outside, inside)).toBe(false)
    expect(seesBothWays(real, outside, at(43, 21))).toBe(false)
    expect(seesBothWays(real, outside, at(43, 19))).toBe(true) // the door itself can be seen
  })

  it('an unlocked door lets sight through, in both directions', () => {
    const open = unlockVault(real)
    expect(seesBothWays(open, at(43, 18), at(43, 20))).toBe(true)
    expect(seesBothWays(open, at(43, 18), at(43, 21))).toBe(true)
  })

  it('a closed door tile in an arena blocks, in both directions', () => {
    const world = arena({ walls: [[10, 1], [10, 2], [10, 3], [10, 4], [10, 6], [10, 7]], doors: [[10, 5]] })
    expect(seesBothWays(world, at(7, 5), at(13, 5))).toBe(false)
    expect(seesBothWays(world, at(7, 5), at(10, 5))).toBe(true) // the door itself is visible
  })

  it('shelves and furniture are transparent, in both directions', () => {
    const world = arena({ shelves: [[6, 5]], furniture: [[6, 6]] })
    expect(seesBothWays(world, at(3, 5), at(9, 5))).toBe(true)
    expect(seesBothWays(world, at(3, 6), at(9, 6))).toBe(true)
    expect(seesBothWays(world, at(4, 4), at(8, 6))).toBe(true)
  })

  it('a closed corridor tile blocks and an open one does not, in both directions', () => {
    // Seed 42 starts on layout B: the north entrance (32,2) is closed, the south entrance (32,18) is open.
    expect(seesBothWays(real, at(31, 2), at(33, 2))).toBe(false)
    expect(seesBothWays(real, at(31, 18), at(33, 18))).toBe(true)
    expect(seesBothWays(flipCorridor(real), at(31, 2), at(33, 2))).toBe(true)
  })

  it('every straight line through a wall is blocked, whichever way it runs', () => {
    const world = arena({ walls: [[9, 6]] })
    for (let step = 1; step <= 5; step++) {
      expect(seesBothWays(world, at(9 - step, 6), at(9 + step, 6))).toBe(false)
      expect(seesBothWays(world, at(9, 6 - step), at(9, 6 + step))).toBe(false)
      expect(seesBothWays(world, at(9 - step, 6 - step), at(9 + step, 6 + step))).toBe(false)
      expect(seesBothWays(world, at(9 - step, 6 + step), at(9 + step, 6 - step))).toBe(false)
    }
  })
})

// ---------------------------------------------------------------------------
// 5. The vision radius is still respected
// ---------------------------------------------------------------------------

describe('the vision radius still applies', () => {
  // One viewer in each part of the map: Intake Hall, Stacks (three), outside the vault, Registry Office,
  // by the exit, and in the Forgotten Wing.
  const viewers = [at(6, 29), at(18, 4), at(22, 10), at(31, 17), at(43, 18), at(42, 5), at(32, 30), at(36, 7)]

  it.each([1, 2, 3, 4, 5, 6, 8])('radius %i: nothing visible is farther away than the radius', (radius) => {
    for (const viewer of viewers) {
      for (const tile of visibleTilePositions(real, viewer, radius)) {
        expect((tile.x - viewer.x) ** 2 + (tile.y - viewer.y) ** 2).toBeLessThanOrEqual(radius * radius)
      }
    }
  })

  it('seeing grows (or stays the same) as the radius grows, and a bigger radius never hides anything', () => {
    for (const viewer of viewers) {
      let previous = new Set<string>()
      for (const radius of [1, 2, 3, 4, 5, 6, 7, 8]) {
        const now = new Set(visibleTilePositions(real, viewer, radius).map(positionKey))
        for (const key of previous) expect(now.has(key), `${positionKey(viewer)} radius ${radius}`).toBe(true)
        previous = now
      }
    }
  })

  it('an open room shows exactly the tiles inside the circle', () => {
    const room = arena()
    const viewer = at(9, 6)
    for (const radius of [1, 2, 3, 4, 5]) {
      const inCircle = everyTile.filter((tile) => (tile.x - viewer.x) ** 2 + (tile.y - viewer.y) ** 2 <= radius * radius)
      const seen = new Set(visibleTilePositions(room, viewer, radius).map(positionKey))
      // Everything in the circle is seen: nothing blocks sight inside an empty room.
      for (const tile of inCircle) expect(seen.has(positionKey(tile)), `${positionKey(tile)} at radius ${radius}`).toBe(true)
      expect(seen.size).toBe(inCircle.length)
    }
  })

  it.each([1, 2, 3, 5, 7])('observe() honours the configured radius %i', (radius) => {
    const config = createConfig({ visionRadius: radius })
    for (const viewer of viewers) {
      const view = observe(teleport(real, viewer), config)
      for (const tile of view.visibleTiles) {
        expect((tile.position.x - viewer.x) ** 2 + (tile.position.y - viewer.y) ** 2).toBeLessThanOrEqual(radius * radius)
      }
      for (const entity of view.visibleEntities) {
        expect((entity.position.x - viewer.x) ** 2 + (entity.position.y - viewer.y) ** 2).toBeLessThanOrEqual(radius * radius)
      }
    }
  })

  it('observe() sees nothing beyond a wall even within the radius', () => {
    const view = observe(teleport(real, at(8, 29)), createConfig({ visionRadius: 8 })) // Intake Hall, next to the wall at x = 13
    expect(view.visibleTiles.some((tile) => tile.position.x === 13 && tile.position.y === 29)).toBe(true) // the wall face
    expect(view.visibleTiles.some((tile) => tile.position.x === 14 && tile.position.y === 29)).toBe(false) // behind it
  })

  it('the radius is symmetric too: A within range of B is the same as B within range of A', () => {
    for (const a of viewers) {
      for (const b of viewers) {
        const forward = visibleTilePositions(real, a, 5).some((tile) => tile.x === b.x && tile.y === b.y)
        const back = visibleTilePositions(real, b, 5).some((tile) => tile.x === a.x && tile.y === a.y)
        expect(forward).toBe(back)
      }
    }
  })
})
