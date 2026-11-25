// The world validity checker.
//
// validateWorld() looks at a world and returns a list of everything that is wrong
// with it, in plain English. An empty list means the world is structurally sound.
//
// It checks the map (sizes, borders, zones, corridor layouts), the entities
// (are they standing somewhere sensible, is anything doubled up) and CONNECTIVITY
// (can every part of the map be reached, under each corridor layout).
//
// It is generic: it knows about maps, zones, shelves and doors, but not about the
// specific story of any one mission. Mission-specific checks (does the code match
// the clues?) live with the mission, in missions/nullArchive.ts.
//
// Important: this is a design-time sanity check. It is NOT the solvability guard
// that the Redactor consults during a run (that is Task 9).

import { findPathToAdjacent, positionKey, reachableTiles, samePosition } from './pathing'
import type { Position } from './types'
import { entitiesOfKind, listEntities, isItem, positionOf, slotIdOf, getEntity, terrainAt, worldGrid, zoneAt } from './world'
import type { CorridorLayoutId, Entity, TerrainKind, WorldState } from './world'

const WALKABLE: readonly TerrainKind[] = ['floor', 'exit', 'door']

/** What kind of tile each kind of entity must stand on. */
const REQUIRED_TERRAIN: Partial<Record<Entity['kind'], readonly TerrainKind[]>> = {
  agent: ['floor', 'exit'],
  shelfSlot: ['shelf'],
  terminal: ['furniture'],
  catalogue: ['furniture'],
  ledger: ['furniture'],
  lostProperty: ['furniture'],
  vaultDoor: ['door'],
}

export function layoutIds(world: WorldState): CorridorLayoutId[] {
  return (Object.keys(world.map.corridorLayouts) as CorridorLayoutId[]).sort()
}

export function validateWorld(world: WorldState): string[] {
  const problems = validateMap(world)
  // The later checks assume the map itself is well formed.
  if (problems.length === 0) {
    problems.push(...validateEntities(world), ...validateConnectivity(world))
  }
  return problems
}

// ---------------------------------------------------------------------------
// The map
// ---------------------------------------------------------------------------

function validateMap(world: WorldState): string[] {
  const { map } = world
  const problems: string[] = []

  if (!Number.isInteger(map.width) || !Number.isInteger(map.height) || map.width < 3 || map.height < 3) {
    return [`map size ${map.width}x${map.height} is not valid`]
  }
  if (map.tiles.length !== map.height) {
    problems.push(`map has ${map.tiles.length} rows but height is ${map.height}`)
  }
  map.tiles.forEach((row, y) => {
    if (row.length !== map.width) problems.push(`map row ${y} has ${row.length} tiles but width is ${map.width}`)
  })
  if (problems.length > 0) return problems

  // The outer edge must be solid so nothing can walk off the map.
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const onEdge = x === 0 || y === 0 || x === map.width - 1 || y === map.height - 1
      if (onEdge && map.tiles[y]?.[x] !== 'wall') problems.push(`border tile (${x},${y}) is not a wall`)
    }
  }

  // Zones: unique ids, inside the map, never overlapping, covering every non-wall tile.
  const zoneIds = new Set<string>()
  const tileZone = new Map<string, string>()
  for (const zone of map.zones) {
    if (zoneIds.has(zone.id)) problems.push(`zone "${zone.id}" is defined twice`)
    zoneIds.add(zone.id)
    for (const rect of zone.rects) {
      if (rect.width < 1 || rect.height < 1 || rect.x < 0 || rect.y < 0 || rect.x + rect.width > map.width || rect.y + rect.height > map.height) {
        problems.push(`zone "${zone.id}" has a rectangle outside the map`)
        continue
      }
      for (let y = rect.y; y < rect.y + rect.height; y++) {
        for (let x = rect.x; x < rect.x + rect.width; x++) {
          const key = positionKey({ x, y })
          const owner = tileZone.get(key)
          if (owner !== undefined && owner !== zone.id) problems.push(`tile (${x},${y}) belongs to both "${owner}" and "${zone.id}"`)
          tileZone.set(key, zone.id)
        }
      }
    }
  }
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (map.tiles[y]?.[x] !== 'wall' && zoneAt(map, { x, y }) === null) problems.push(`tile (${x},${y}) is not wall but belongs to no zone`)
    }
  }

  // Corridor layouts: every listed cell is a corridor tile, and every corridor tile is used.
  const used = new Set<string>()
  for (const id of Object.keys(map.corridorLayouts) as CorridorLayoutId[]) {
    const seen = new Set<string>()
    for (const cell of map.corridorLayouts[id]) {
      const key = positionKey(cell)
      if (map.tiles[cell.y]?.[cell.x] !== 'corridor') problems.push(`layout ${id} opens (${cell.x},${cell.y}), which is not a corridor tile`)
      if (seen.has(key)) problems.push(`layout ${id} lists (${cell.x},${cell.y}) twice`)
      seen.add(key)
      used.add(key)
    }
  }
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (map.tiles[y]?.[x] === 'corridor' && !used.has(positionKey({ x, y }))) {
        problems.push(`corridor tile (${x},${y}) is never open in any layout`)
      }
    }
  }
  return problems
}

// ---------------------------------------------------------------------------
// Entities
// ---------------------------------------------------------------------------

function validateEntities(world: WorldState): string[] {
  const problems: string[] = []
  const { map } = world
  const entities = listEntities(world)

  for (const [key, entity] of Object.entries(world.entities)) {
    if (entity.id !== key) problems.push(`entity stored under "${key}" says its id is "${entity.id}"`)
  }
  for (const kind of ['agent', 'corridor'] as const) {
    const count = entitiesOfKind(world, kind).length
    if (count !== 1) problems.push(`expected exactly one ${kind}, found ${count}`)
  }
  for (const corridor of entitiesOfKind(world, 'corridor')) {
    if (!Object.hasOwn(map.corridorLayouts, corridor.fields.layout)) problems.push(`corridor uses unknown layout "${corridor.fields.layout}"`)
  }

  // Where things stand.
  const occupied = new Map<string, string>()
  for (const entity of entities) {
    const position = positionOf(entity)
    if (!position) continue
    if (position.x < 0 || position.y < 0 || position.x >= map.width || position.y >= map.height) {
      problems.push(`${entity.kind} "${entity.id}" is outside the map`)
      continue
    }
    const allowed = REQUIRED_TERRAIN[entity.kind]
    const tile = map.tiles[position.y]?.[position.x]
    if (allowed && (tile === undefined || tile === 'corridor' || !allowed.includes(tile))) {
      problems.push(`${entity.kind} "${entity.id}" at (${position.x},${position.y}) is on ${tile ?? 'nothing'}, needs ${allowed.join(' or ')}`)
    }
    const key = positionKey(position)
    const other = occupied.get(key)
    if (other !== undefined) problems.push(`"${entity.id}" and "${other}" are on the same tile (${position.x},${position.y})`)
    occupied.set(key, entity.id)
  }

  // Shelves: every shelf tile hosts exactly one slot, and designations are unique.
  const slots = entitiesOfKind(world, 'shelfSlot')
  const designations = new Set<string>()
  for (const slot of slots) {
    if (designations.has(slot.fields.designation)) problems.push(`slot designation "${slot.fields.designation}" is used twice`)
    designations.add(slot.fields.designation)
  }
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const terrain = map.tiles[y]?.[x]
      const hosted = slots.filter((slot) => samePosition(slot.fields.position, { x, y })).length
      if (terrain === 'shelf' && hosted !== 1) problems.push(`shelf tile (${x},${y}) hosts ${hosted} slots, needs exactly 1`)
      if (terrain === 'door' && entitiesOfKind(world, 'vaultDoor').filter((door) => samePosition(door.fields.position, { x, y })).length !== 1) {
        problems.push(`door tile (${x},${y}) has no door entity`)
      }
    }
  }

  // Items: each is somewhere real, and no two share a slot.
  const slotUse = new Map<string, string>()
  for (const entity of entities.filter(isItem)) {
    const slotId = slotIdOf(entity.fields.location)
    if (slotId === undefined) continue
    if (getEntity(world, slotId)?.kind !== 'shelfSlot') {
      problems.push(`${entity.kind} "${entity.id}" is in unknown slot "${slotId}"`)
      continue
    }
    const other = slotUse.get(slotId)
    if (other !== undefined) problems.push(`"${entity.id}" and "${other}" are both in slot "${slotId}"`)
    slotUse.set(slotId, entity.id)
  }
  return problems
}

// ---------------------------------------------------------------------------
// Connectivity
// ---------------------------------------------------------------------------

/**
 * Under EACH corridor layout (treating locked doors as open, so this asks "could it
 * ever be reached?"):
 *   - every walkable tile must be reachable from the agent's start
 *   - every shelf slot, desk, terminal and door must have a reachable tile beside it
 */
function validateConnectivity(world: WorldState): string[] {
  const problems: string[] = []
  const agent = entitiesOfKind(world, 'agent')[0]
  if (!agent) return problems

  for (const layout of layoutIds(world)) {
    const grid = worldGrid(world, { layout, lockedDoorsOpen: true })
    const reachable = new Set(reachableTiles(grid, agent.fields.position).map(positionKey))

    for (let y = 0; y < world.map.height; y++) {
      for (let x = 0; x < world.map.width; x++) {
        if (WALKABLE.includes(terrainAt(world, { x, y }, { layout })) && !reachable.has(positionKey({ x, y }))) {
          problems.push(`under layout ${layout}, walkable tile (${x},${y}) cannot be reached from the start`)
        }
      }
    }
    for (const entity of listEntities(world)) {
      const position = positionOf(entity)
      if (!position || entity.kind === 'agent') continue
      if (findPathToAdjacent(grid, agent.fields.position, position) === null) {
        problems.push(`under layout ${layout}, ${entity.kind} "${entity.id}" cannot be reached from the start`)
      }
    }
  }
  return problems
}

/** Convenience for mission checks: is there a path to a tile beside `position`? */
export function canReachBeside(world: WorldState, from: Position, position: Position, layout: CorridorLayoutId, lockedDoorsOpen: boolean): boolean {
  return findPathToAdjacent(worldGrid(world, { layout, lockedDoorsOpen }), from, position) !== null
}
