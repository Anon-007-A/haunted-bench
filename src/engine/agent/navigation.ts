// Finding the way, using only the agent's remembered map.
//
// Every function here takes a GridView built from MEMORY (see rememberedGrid in memory.ts),
// never from the real world. If the remembered map is out of date, the routes here are too, and
// the agent finds out by looking again. All searches are breadth-first with a fixed neighbour
// order, so the same memory always gives the same route.

import { neighbours, positionKey } from '../pathing'
import type { GridView } from '../pathing'
import type { Direction, Position } from '../types'
import type { AgentMemory } from './memory'

export interface DistanceMap {
  readonly start: Position
  /** Steps from the start to every tile the agent could walk to (the start itself is 0), keyed "x,y". In discovery order. */
  readonly distance: ReadonlyMap<string, number>
  /** The tile each reachable tile was reached from (null for the start). */
  readonly cameFrom: ReadonlyMap<string, Position | null>
}

/** The size a grid needs to be to cover everything the agent has seen (it does not know the real size). */
export function boundsOf(memory: AgentMemory): { readonly width: number; readonly height: number } {
  let width = 1
  let height = 1
  for (const key of Object.keys(memory.tiles)) {
    const [x, y] = key.split(',').map(Number)
    if (x !== undefined && y !== undefined) {
      width = Math.max(width, x + 2)
      height = Math.max(height, y + 2)
    }
  }
  return { width, height }
}

export function distancesFrom(grid: GridView, start: Position): DistanceMap {
  const distance = new Map<string, number>([[positionKey(start), 0]])
  const cameFrom = new Map<string, Position | null>([[positionKey(start), null]])
  const queue: Position[] = [start]

  for (let head = 0; head < queue.length; head++) {
    const current = queue[head] as Position
    const steps = distance.get(positionKey(current)) as number
    for (const next of neighbours(current)) {
      const key = positionKey(next)
      if (distance.has(key)) continue
      if (next.x < 0 || next.y < 0 || next.x >= grid.width || next.y >= grid.height) continue
      if (!grid.isPassable(next)) continue
      distance.set(key, steps + 1)
      cameFrom.set(key, current)
      queue.push(next)
    }
  }
  return { start, distance, cameFrom }
}

/** The route from the start to a reachable tile, including both ends. Null if it cannot be reached. */
export function routeTo(map: DistanceMap, target: Position): Position[] | null {
  if (!map.distance.has(positionKey(target))) return null
  const route: Position[] = []
  let cursor: Position | null | undefined = target
  while (cursor) {
    route.push(cursor)
    cursor = map.cameFrom.get(positionKey(cursor))
  }
  return route.reverse()
}

/** The nearest tile the agent can stand on beside `target`, with how far away it is. */
export function nearestBeside(map: DistanceMap, target: Position): { readonly tile: Position; readonly distance: number } | null {
  let best: { tile: Position; distance: number } | null = null
  for (const tile of neighbours(target)) {
    const steps = map.distance.get(positionKey(tile))
    if (steps !== undefined && (best === null || steps < best.distance)) best = { tile, distance: steps }
  }
  return best
}

/** The nearest reachable tile that has a neighbour the agent has never seen. */
export function nearestFrontier(map: DistanceMap, isKnown: (position: Position) => boolean): { readonly tile: Position; readonly distance: number } | null {
  for (const [key, steps] of map.distance) {
    const [x, y] = key.split(',').map(Number)
    if (x === undefined || y === undefined) continue
    const tile = { x, y }
    if (neighbours(tile).some((next) => !isKnown(next))) return { tile, distance: steps }
  }
  return null
}

/** Which way to step to get from one tile to the next one along a route. */
export function directionBetween(from: Position, to: Position): Direction | null {
  if (to.y < from.y && to.x === from.x) return 'north'
  if (to.y > from.y && to.x === from.x) return 'south'
  if (to.x > from.x && to.y === from.y) return 'east'
  if (to.x < from.x && to.y === from.y) return 'west'
  return null
}
