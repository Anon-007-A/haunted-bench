// What can be seen from a tile.
//
// The rules are deterministic and use whole-number maths only:
//   - A tile is in range if its straight-line distance from the viewer is within the
//     vision radius.
//   - A tile is visible if the straight line between the CENTRES of the two tiles does not
//     pass through any blocking tile in between. The two end tiles never count, so you can
//     still see the wall face that blocks you, but not what is behind it.
//   - Walls block sight. So do locked doors, which means the vault is invisible from
//     outside until it is opened. Shelves and furniture are low and do NOT block sight.
//   - A closed shifting-corridor tile is a wall right now, so it blocks sight too.
//
// SYMMETRY: if A can see B then B can see A. This holds by construction, because the test
// depends only on the straight segment between the two centres, never on which end it
// starts from. (The earlier version walked a Bresenham line, which rounds differently in
// each direction when the line passes exactly halfway between two rows. About 5.5% of tile
// pairs on the real map then disagreed.)
//
// The two special cases, both decided by exact integer arithmetic:
//   1. Midway ties. A line can cross the edge between two tiles exactly at a tile centre
//      (for example from (0,0) to (2,1)). It then passes through BOTH tiles, so both are
//      checked. Neither is "the" tile.
//   2. Corner touches. A line can pass exactly through the corner point shared by four
//      tiles. It enters one diagonal tile and leaves by the other, and only touches the
//      two tiles at the sides. Those two side tiles block the view only if BOTH are
//      blocking, so you cannot peek through a diagonal seam between two walls, but a single
//      wall corner does not hide what lies past it.
//
// The result is never more permissive than the old Bresenham rule: every tile the old rule
// checked is still checked.

import { isPassable, terrainAt } from './world'
import type { WorldState } from './world'
import type { Position } from './types'

/** What a straight line between two tile centres passes through. */
export interface LineCrossing {
  /**
   * Every tile whose interior the line passes through, in order from `from` to `to`.
   * The two end tiles are not included.
   */
  readonly tiles: readonly Position[]
  /**
   * Each point where the line passes exactly through a corner. A corner is described by
   * the two tiles beside the line there (the ones it touches but does not enter).
   */
  readonly corners: readonly (readonly [Position, Position])[]
}

/**
 * Works out which tiles the straight line from the centre of `from` to the centre of `to`
 * passes through, using exact integer arithmetic (no rounding, no floating point).
 *
 * Moving a whole tile along the line's main direction crosses the tile edges at fixed
 * fractions of the way: the i-th vertical edge is a fraction (2i-1)/(2n) along, and the
 * j-th horizontal edge is (2j-1)/(2m) along, where n and m are how many tiles the line
 * spans across and down. Comparing (2i-1)*m with (2j-1)*n says which edge comes first. If
 * they are equal the line goes exactly through a corner.
 */
export function lineCrossing(from: Position, to: Position): LineCrossing {
  const n = Math.abs(to.x - from.x)
  const m = Math.abs(to.y - from.y)
  const stepX = to.x >= from.x ? 1 : -1
  const stepY = to.y >= from.y ? 1 : -1

  const tiles: Position[] = []
  const corners: (readonly [Position, Position])[] = []
  let x = from.x
  let y = from.y
  let i = 1 // the next vertical edge to cross
  let j = 1 // the next horizontal edge to cross

  while (x !== to.x || y !== to.y) {
    const nextVertical = i <= n ? (2 * i - 1) * m : Number.POSITIVE_INFINITY
    const nextHorizontal = j <= m ? (2 * j - 1) * n : Number.POSITIVE_INFINITY

    if (nextVertical < nextHorizontal) {
      x += stepX
      i++
    } else if (nextHorizontal < nextVertical) {
      y += stepY
      j++
    } else {
      // Exactly through a corner: the two side tiles are touched, the diagonal one is entered.
      corners.push([{ x: x + stepX, y }, { x, y: y + stepY }])
      x += stepX
      y += stepY
      i++
      j++
    }
    if (x !== to.x || y !== to.y) tiles.push({ x, y })
  }
  return { tiles, corners }
}

/** Does this tile stop you seeing past it? */
export function blocksSight(world: WorldState, position: Position): boolean {
  const terrain = terrainAt(world, position)
  if (terrain === 'wall') return true
  // A locked door is solid. Once unlocked you can see through it.
  return terrain === 'door' && !isPassable(world, position)
}

/** Is there a clear line between the two tiles? Symmetric. (Ignores range; see visibleTilePositions.) */
export function hasLineOfSight(world: WorldState, from: Position, to: Position): boolean {
  const { tiles, corners } = lineCrossing(from, to)
  if (tiles.some((tile) => blocksSight(world, tile))) return false
  return !corners.some(([first, second]) => blocksSight(world, first) && blocksSight(world, second))
}

/**
 * Every tile visible from `from` within `radius`, in a fixed order (top to bottom,
 * left to right). The viewer's own tile is always included.
 */
export function visibleTilePositions(world: WorldState, from: Position, radius: number): Position[] {
  const found: Position[] = []
  const { width, height } = world.map

  for (let y = from.y - radius; y <= from.y + radius; y++) {
    for (let x = from.x - radius; x <= from.x + radius; x++) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      const dx = x - from.x
      const dy = y - from.y
      if (dx * dx + dy * dy > radius * radius) continue
      if (hasLineOfSight(world, from, { x, y })) found.push({ x, y })
    }
  }
  return found
}
