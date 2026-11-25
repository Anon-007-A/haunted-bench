// Path finding on a grid.
//
// This file knows nothing about the Null Archive. It works on a "GridView": a
// width, a height, and a question "can I stand on this tile?". That is on purpose.
// The real world answers that question truthfully, but the agent (Task 7) will
// answer it from its own MEMORY of the map, which can be out of date. Both use
// the same path search.
//
// The search is breadth-first, which always finds a shortest path. Neighbours
// are always tried in the same order (north, east, south, west), so when two
// shortest paths exist the same one is chosen every time.

import type { Direction, Position } from './types'

/** The fixed order in which directions are tried. Never change it casually: it decides ties. */
export const DIRECTION_ORDER: readonly Direction[] = ['north', 'east', 'south', 'west']

const OFFSETS: Readonly<Record<Direction, Position>> = {
  north: { x: 0, y: -1 },
  east: { x: 1, y: 0 },
  south: { x: 0, y: 1 },
  west: { x: -1, y: 0 },
}

export interface GridView {
  readonly width: number
  readonly height: number
  /** Can something stand on this tile? Must return false for tiles outside the grid. */
  isPassable(position: Position): boolean
}

export function step(position: Position, direction: Direction): Position {
  const offset = OFFSETS[direction]
  return { x: position.x + offset.x, y: position.y + offset.y }
}

export function positionKey(position: Position): string {
  return `${position.x},${position.y}`
}

export function samePosition(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y
}

export function manhattanDistance(a: Position, b: Position): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
}

/** True when the two tiles touch along an edge (diagonals do not count). */
export function isAdjacent(a: Position, b: Position): boolean {
  return manhattanDistance(a, b) === 1
}

/** The four neighbouring tiles, in DIRECTION_ORDER. They may be outside the grid. */
export function neighbours(position: Position): Position[] {
  return DIRECTION_ORDER.map((direction) => step(position, direction))
}

function inside(grid: GridView, position: Position): boolean {
  return position.x >= 0 && position.y >= 0 && position.x < grid.width && position.y < grid.height
}

/**
 * Finds a shortest path from `start` to the nearest tile for which `isGoal` is true.
 * Returns every tile on the way, including the start and the goal, or null if there
 * is no path. A path of just [start] means "already there".
 *
 * The start tile is allowed even if it is not passable (an agent can be standing
 * somewhere that has just become blocked). Every later tile must be passable.
 */
export function findPath(grid: GridView, start: Position, isGoal: (position: Position) => boolean): Position[] | null {
  if (!inside(grid, start)) return null

  const cameFrom = new Map<string, Position | null>()
  cameFrom.set(positionKey(start), null)
  const queue: Position[] = [start]

  for (let head = 0; head < queue.length; head++) {
    const current = queue[head] as Position
    if (isGoal(current)) {
      const path: Position[] = []
      let cursor: Position | null | undefined = current
      while (cursor) {
        path.push(cursor)
        cursor = cameFrom.get(positionKey(cursor))
      }
      return path.reverse()
    }
    for (const next of neighbours(current)) {
      const key = positionKey(next)
      if (cameFrom.has(key) || !inside(grid, next) || !grid.isPassable(next)) continue
      cameFrom.set(key, current)
      queue.push(next)
    }
  }
  return null
}

/** Shortest path to a specific tile. */
export function findPathTo(grid: GridView, start: Position, target: Position): Position[] | null {
  return findPath(grid, start, (position) => samePosition(position, target))
}

/**
 * Shortest path to any standable tile next to `target`. Shelves, desks and doors
 * cannot be walked onto, so to use them an agent stands beside them.
 */
export function findPathToAdjacent(grid: GridView, start: Position, target: Position): Position[] | null {
  return findPath(grid, start, (position) => isAdjacent(position, target) && grid.isPassable(position))
}

/** Every tile reachable from `start` (including `start`), in the order they were found. */
export function reachableTiles(grid: GridView, start: Position): Position[] {
  const seen = new Set<string>([positionKey(start)])
  const found: Position[] = [start]
  if (!inside(grid, start)) return []
  for (let head = 0; head < found.length; head++) {
    for (const next of neighbours(found[head] as Position)) {
      const key = positionKey(next)
      if (seen.has(key) || !inside(grid, next) || !grid.isPassable(next)) continue
      seen.add(key)
      found.push(next)
    }
  }
  return found
}

/** Number of steps in a path (a path of one tile has length 0). */
export function pathLength(path: readonly Position[]): number {
  return Math.max(0, path.length - 1)
}
