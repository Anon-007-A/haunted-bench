import { describe, expect, it } from 'vitest'
import {
  DIRECTION_ORDER,
  findPath,
  findPathTo,
  findPathToAdjacent,
  isAdjacent,
  manhattanDistance,
  neighbours,
  pathLength,
  positionKey,
  reachableTiles,
  samePosition,
  step,
} from './pathing'
import type { GridView } from './pathing'
import type { Position } from './types'

/** Builds a grid from text. '#' is blocked, anything else can be stood on. */
function gridFrom(rows: readonly string[]): GridView {
  return {
    width: rows[0]?.length ?? 0,
    height: rows.length,
    isPassable: ({ x, y }) => {
      const char = rows[y]?.[x]
      return char !== undefined && char !== '#'
    },
  }
}

const at = (x: number, y: number): Position => ({ x, y })

describe('basic helpers', () => {
  it('steps in each direction (y grows downwards)', () => {
    expect(step(at(5, 5), 'north')).toEqual(at(5, 4))
    expect(step(at(5, 5), 'south')).toEqual(at(5, 6))
    expect(step(at(5, 5), 'east')).toEqual(at(6, 5))
    expect(step(at(5, 5), 'west')).toEqual(at(4, 5))
  })

  it('lists neighbours in the fixed order north, east, south, west', () => {
    expect(DIRECTION_ORDER).toEqual(['north', 'east', 'south', 'west'])
    expect(neighbours(at(2, 2))).toEqual([at(2, 1), at(3, 2), at(2, 3), at(1, 2)])
  })

  it('measures distance and adjacency', () => {
    expect(manhattanDistance(at(0, 0), at(3, 4))).toBe(7)
    expect(isAdjacent(at(1, 1), at(1, 2))).toBe(true)
    expect(isAdjacent(at(1, 1), at(2, 2))).toBe(false) // diagonals do not count
    expect(isAdjacent(at(1, 1), at(1, 1))).toBe(false)
    expect(samePosition(at(1, 2), at(1, 2))).toBe(true)
    expect(positionKey(at(3, 4))).toBe('3,4')
  })
})

describe('findPath', () => {
  it('finds a shortest path in an open room, including start and goal', () => {
    const grid = gridFrom(['.....', '.....', '.....'])
    const path = findPathTo(grid, at(0, 0), at(4, 2))
    expect(path).not.toBeNull()
    expect(path?.[0]).toEqual(at(0, 0))
    expect(path?.[path.length - 1]).toEqual(at(4, 2))
    expect(pathLength(path ?? [])).toBe(6)
  })

  it('goes around walls', () => {
    const grid = gridFrom(['..#..', '..#..', '.....'])
    const path = findPathTo(grid, at(0, 0), at(4, 0))
    expect(pathLength(path ?? [])).toBe(8) // down, across the bottom, back up
  })

  it('respects closed tiles: no path when the way is blocked', () => {
    const grid = gridFrom(['..#..', '..#..', '..#..'])
    expect(findPathTo(grid, at(0, 0), at(4, 0))).toBeNull()
  })

  it('changes its answer when a tile closes', () => {
    const open = gridFrom(['.....', '#####'])
    const shut = gridFrom(['..#..', '#####'])
    expect(findPathTo(open, at(0, 0), at(4, 0))).not.toBeNull()
    expect(findPathTo(shut, at(0, 0), at(4, 0))).toBeNull()
  })

  it('returns just the start when already at the goal', () => {
    const grid = gridFrom(['...'])
    expect(findPathTo(grid, at(1, 0), at(1, 0))).toEqual([at(1, 0)])
  })

  it('never walks through blocked tiles or outside the grid', () => {
    const grid = gridFrom(['.#.', '...', '#.#'])
    const path = findPathTo(grid, at(0, 0), at(2, 0)) ?? []
    for (const tile of path) {
      expect(grid.isPassable(tile)).toBe(true)
      expect(tile.x).toBeGreaterThanOrEqual(0)
      expect(tile.x).toBeLessThan(grid.width)
    }
  })

  it('allows a start tile that is itself blocked (the agent may be standing somewhere that just closed)', () => {
    const grid = gridFrom(['#..'])
    expect(findPathTo(grid, at(0, 0), at(2, 0))).toEqual([at(0, 0), at(1, 0), at(2, 0)])
  })

  it('returns null for a start outside the grid, and for a goal that cannot be stood on', () => {
    const grid = gridFrom(['..#'])
    expect(findPathTo(grid, at(9, 9), at(0, 0))).toBeNull()
    expect(findPathTo(grid, at(0, 0), at(2, 0))).toBeNull()
  })

  it('finds the nearest of several goals', () => {
    const grid = gridFrom(['.........'])
    const path = findPath(grid, at(1, 0), (p) => p.x === 0 || p.x === 8)
    expect(path).toEqual([at(1, 0), at(0, 0)])
  })

  it('on equal distances, prefers the direction that comes first (east before west)', () => {
    const grid = gridFrom(['.......'])
    const path = findPath(grid, at(3, 0), (p) => p.x === 0 || p.x === 6)
    expect(path?.[path.length - 1]).toEqual(at(6, 0))
  })

  it('breaks ties the same way every time', () => {
    const grid = gridFrom(['...', '...', '...'])
    const first = findPathTo(grid, at(0, 0), at(2, 2))
    for (let i = 0; i < 10; i++) expect(findPathTo(grid, at(0, 0), at(2, 2))).toEqual(first)
  })
})

describe('findPathToAdjacent', () => {
  it('stops beside a blocked target, such as a shelf', () => {
    const grid = gridFrom(['.....', '..#..', '.....'])
    const path = findPathToAdjacent(grid, at(0, 0), at(2, 1)) ?? []
    const last = path[path.length - 1] as Position
    expect(isAdjacent(last, at(2, 1))).toBe(true)
    expect(grid.isPassable(last)).toBe(true)
  })

  it('returns null when every neighbour of the target is unreachable', () => {
    const grid = gridFrom(['..#..', '..#..', '..#..'])
    expect(findPathToAdjacent(grid, at(0, 0), at(3, 1))).toBeNull()
  })

  it('returns a one-tile path when already beside the target', () => {
    const grid = gridFrom(['.#.'])
    expect(findPathToAdjacent(grid, at(0, 0), at(1, 0))).toEqual([at(0, 0)])
  })
})

describe('reachableTiles', () => {
  it('lists exactly the tiles connected to the start', () => {
    const grid = gridFrom(['..#.', '..#.', '..#.'])
    const keys = reachableTiles(grid, at(0, 0)).map(positionKey).sort()
    expect(keys).toEqual(['0,0', '0,1', '0,2', '1,0', '1,1', '1,2'])
  })

  it('has no duplicates', () => {
    const grid = gridFrom(['....', '....', '....'])
    const tiles = reachableTiles(grid, at(1, 1))
    expect(new Set(tiles.map(positionKey)).size).toBe(tiles.length)
    expect(tiles).toHaveLength(12)
  })
})
