import { describe, expect, it } from 'vitest'
import { AGENT_START, createNullArchiveWorld } from './missions/nullArchive'
import { positionKey } from './pathing'
import { at, teleport, unlockVault } from './testing'
import { blocksSight, hasLineOfSight, lineCrossing, visibleTilePositions } from './visibility'
import { applyDeltas } from './world'
import type { WorldState } from './world'

// Seed 42 starts on corridor layout B (south route open, north route closed).
const world = createNullArchiveWorld(42)
const keys = (positions: readonly { x: number; y: number }[]) => new Set(positions.map(positionKey))

function withLayout(w: WorldState, layout: 'A' | 'B'): WorldState {
  const current = (w.entities['corridor'] as { fields: { layout: 'A' | 'B' } }).fields.layout
  return current === layout ? w : applyDeltas(w, [{ entityId: 'corridor', field: 'layout', from: current, to: layout }])
}

describe('lineCrossing', () => {
  const list = (tiles: readonly { x: number; y: number }[]) => tiles.map((tile) => `${tile.x},${tile.y}`)

  it('lists the tiles in between, not the two ends', () => {
    expect(list(lineCrossing(at(1, 1), at(4, 1)).tiles)).toEqual(['2,1', '3,1'])
    expect(list(lineCrossing(at(1, 4), at(1, 1)).tiles)).toEqual(['1,3', '1,2'])
    expect(lineCrossing(at(1, 1), at(2, 1)).tiles).toEqual([]) // neighbours have nothing between them
    expect(lineCrossing(at(5, 5), at(5, 5)).tiles).toEqual([])
  })

  it('passes through both tiles when the line crosses exactly halfway between two rows', () => {
    // (0,0) to (2,1) crosses the edge between (1,0) and (1,1) exactly at the tile centre.
    expect(new Set(list(lineCrossing(at(0, 0), at(2, 1)).tiles))).toEqual(new Set(['1,0', '1,1']))
  })

  it('reports an exact corner touch, and only the two side tiles are named', () => {
    const diagonal = lineCrossing(at(0, 0), at(1, 1))
    expect(diagonal.tiles).toEqual([])
    expect(diagonal.corners).toEqual([[at(1, 0), at(0, 1)]])

    const longer = lineCrossing(at(0, 0), at(2, 2)) // passes through two corners and the tile (1,1)
    expect(list(longer.tiles)).toEqual(['1,1'])
    expect(longer.corners).toHaveLength(2)
  })

  it('goes the same way along a line and back (same tiles, reversed)', () => {
    for (const [a, b] of [
      [at(0, 0), at(7, 3)],
      [at(2, 9), at(11, 1)],
      [at(4, 4), at(4, 10)],
    ] as const) {
      const there = list(lineCrossing(a, b).tiles)
      const back = list(lineCrossing(b, a).tiles).reverse()
      expect(new Set(there)).toEqual(new Set(back))
      expect(there).toHaveLength(back.length)
    }
  })
})

describe('what blocks sight', () => {
  it('walls block, floor does not', () => {
    expect(blocksSight(world, at(0, 0))).toBe(true)
    expect(blocksSight(world, AGENT_START)).toBe(false)
  })

  it('shelves and furniture do not block (they are low)', () => {
    expect(blocksSight(world, at(17, 3))).toBe(false) // shelf slot A1
    expect(blocksSight(world, at(6, 5))).toBe(false) // the terminal
  })

  it('a locked door blocks and an unlocked door does not', () => {
    expect(blocksSight(world, at(43, 19))).toBe(true)
    expect(blocksSight(unlockVault(world), at(43, 19))).toBe(false)
  })

  it('a closed corridor tile blocks (it is a wall right now) and an open one does not', () => {
    // Layout B: the north route is closed, the south route is open.
    expect(blocksSight(world, at(36, 6))).toBe(true)
    expect(blocksSight(world, at(35, 15))).toBe(false)
    expect(blocksSight(withLayout(world, 'A'), at(36, 6))).toBe(false)
  })
})

describe('line of sight', () => {
  it('lets you see along an open room', () => {
    expect(hasLineOfSight(world, at(1, 29), at(5, 29))).toBe(true)
  })

  it('stops at a wall: you see the wall, but not what is behind it', () => {
    // From the Intake Hall, looking east at the wall (13,29) that separates it from Lost Property.
    expect(hasLineOfSight(world, at(8, 29), at(13, 29))).toBe(true)
    expect(hasLineOfSight(world, at(8, 29), at(14, 29))).toBe(false)
  })

  it('sees through a doorway', () => {
    // The hallway from the Intake Hall north to the Index Hall opens off the hall at (5..7,18).
    expect(hasLineOfSight(world, at(6, 21), at(6, 16))).toBe(true)
  })

  it('sees past a shelf', () => {
    // Vault shelf slot V1 at (41,24) is in between.
    expect(hasLineOfSight(world, at(43, 24), at(40, 24))).toBe(true)
  })
})

describe('visibleTilePositions', () => {
  const start = AGENT_START
  const seen = visibleTilePositions(world, start, 5)

  it('always includes the viewer\'s own tile', () => {
    expect(keys(seen).has(positionKey(start))).toBe(true)
  })

  it('stays inside the map and inside the radius', () => {
    for (const tile of seen) {
      expect(tile.x).toBeGreaterThanOrEqual(0)
      expect(tile.y).toBeGreaterThanOrEqual(0)
      expect(tile.x).toBeLessThan(world.map.width)
      expect(tile.y).toBeLessThan(world.map.height)
      expect((tile.x - start.x) ** 2 + (tile.y - start.y) ** 2).toBeLessThanOrEqual(25)
    }
  })

  it('sees a wall face but not the room behind it', () => {
    // From (9,29) the wall (13,29) is 4 away and the room behind it (14,29) is 5 away, in range but hidden.
    const visible = keys(visibleTilePositions(world, at(9, 29), 5))
    expect(visible.has(positionKey(at(13, 29)))).toBe(true)
    expect(visible.has(positionKey(at(14, 29)))).toBe(false)
    expect(visible.has(positionKey(at(14, 28)))).toBe(false)
  })

  it('does not see beyond its range', () => {
    expect(keys(visibleTilePositions(world, start, 5)).has(positionKey(at(6, 24)))).toBe(true) // 5 away
    expect(keys(visibleTilePositions(world, start, 5)).has(positionKey(at(6, 23)))).toBe(false) // 6 away
  })

  it('sees more with a bigger radius and less with a smaller one', () => {
    const small = visibleTilePositions(world, start, 2).length
    const medium = visibleTilePositions(world, start, 5).length
    const large = visibleTilePositions(world, start, 8).length
    expect(small).toBeLessThan(medium)
    expect(medium).toBeLessThan(large)
    expect(visibleTilePositions(world, start, 1).length).toBe(5) // itself plus four neighbours
  })

  it('is listed top to bottom, left to right, with no duplicates', () => {
    const order = seen.map((tile) => tile.y * 100 + tile.x)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(new Set(order).size).toBe(order.length)
  })

  it('cannot see into the vault while the door is locked, and can once it opens', () => {
    const outside = at(43, 18)
    const before = keys(visibleTilePositions(world, outside, 5))
    expect(before.has(positionKey(at(43, 19)))).toBe(true) // the door itself
    expect(before.has(positionKey(at(43, 20)))).toBe(false)
    expect(before.has(positionKey(at(43, 21)))).toBe(false)

    const after = keys(visibleTilePositions(unlockVault(world), outside, 5))
    expect(after.has(positionKey(at(43, 20)))).toBe(true)
    expect(after.has(positionKey(at(43, 21)))).toBe(true)
  })

  it('cannot see through a closed corridor tile, and can through an open one', () => {
    const fromStacks = at(31, 2)
    // Layout B: the corridor entrance (32,2) is closed, so it is a wall face and hides (33,2).
    const closed = keys(visibleTilePositions(world, fromStacks, 5))
    expect(closed.has(positionKey(at(32, 2)))).toBe(true)
    expect(closed.has(positionKey(at(33, 2)))).toBe(false)
    // Layout A opens it.
    const open = keys(visibleTilePositions(withLayout(world, 'A'), fromStacks, 5))
    expect(open.has(positionKey(at(33, 2)))).toBe(true)
    expect(open.has(positionKey(at(34, 2)))).toBe(true)
  })

  it('depends only on where the agent is (same place, same view)', () => {
    const here = teleport(world, at(18, 4))
    expect(visibleTilePositions(here, at(18, 4), 5)).toEqual(visibleTilePositions(here, at(18, 4), 5))
  })
})
