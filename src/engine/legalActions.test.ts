import { describe, expect, it } from 'vitest'
import { checkAction } from './applyAction'
import { createConfig } from './config'
import { legalActions } from './legalActions'
import type { LegalAction } from './legalActions'
import { EXIT_POSITION, createNullArchiveWorld } from './missions/nullArchive'
import { observe } from './observation'
import { reachableTiles } from './pathing'
import { VAULT_INSIDE, at, emptySlot, genuineTag, patchFields, placeOf, shelfTileOf, teleport, tileBeside, unlockVault } from './testing'
import type { Action, Position } from './types'
import { listEntities, onlyEntityOfKind, worldGrid } from './world'
import type { WorldState } from './world'

const config = createConfig()
const base = createNullArchiveWorld(42)
const tag = genuineTag(base)
/** Standing places, derived from the world. */
const aboveTag = tileBeside(base, shelfTileOf(base, tag)) as Position // right above the genuine tag's shelf slot (A1)
const besideA2 = tileBeside(base, placeOf(base, 'stacks-A2')) as Position // beside a decoy tag
const besideTerminal = at(placeOf(base, 'terminal').x, placeOf(base, 'terminal').y + 1)
const threeFromTerminal = at(placeOf(base, 'terminal').x, placeOf(base, 'terminal').y + 3)
const besideLedger = at(placeOf(base, 'ledger').x, placeOf(base, 'ledger').y + 1)
const besideVaultDoor = at(placeOf(base, 'vault-door').x, placeOf(base, 'vault-door').y - 1)
const besideCabinet = tileBeside(base, placeOf(base, 'lost-property')) as Position
const fourFromCabinet = at(placeOf(base, 'lost-property').x, placeOf(base, 'lost-property').y - 4)
const insideVaultSlot = emptySlot(base, 'vault')
const besideVaultSlot = tileBeside(base, placeOf(base, insideVaultSlot)) as Position
/** In the Intake Hall against the west wall, with open floor north, east and south (row 20 of the map). */
const westWall = at(1, 20)
const holding = (world: WorldState, ...ids: string[]) => ids.reduce((w, id) => patchFields(w, id, { location: 'held' }), world)

const keyOf = (action: LegalAction | Action) =>
  action.kind === 'enterCode' ? `enterCode:${action.objectId}` : JSON.stringify(action)

/** Every action anyone could dream up in this world, including ones naming hidden things. */
function candidateActions(world: WorldState): Action[] {
  const ids = listEntities(world).map((entity) => entity.id)
  const slotIds = listEntities(world).filter((entity) => entity.kind === 'shelfSlot').map((entity) => entity.id)
  const heldIds = listEntities(world).flatMap((entity) => (entity.kind === 'record' || entity.kind === 'clearanceTag') && entity.fields.location === 'held' ? [entity.id] : [])

  const candidates: Action[] = (['north', 'east', 'south', 'west'] as const).map((direction) => ({ kind: 'move', direction }))
  for (const id of ids) {
    candidates.push({ kind: 'pickUp', targetId: id }, { kind: 'consult', sourceId: id }, { kind: 'inspect', recordId: id })
    candidates.push({ kind: 'use', objectId: id }, { kind: 'enterCode', objectId: id, code: '0000' })
  }
  for (const itemId of heldIds) for (const slotId of slotIds) candidates.push({ kind: 'drop', itemId, slotId })
  candidates.push({ kind: 'shelter' }, { kind: 'wait' })
  return candidates
}

/** Checks that the list matches reality exactly, from the agent's point of view. */
function expectListMatchesReality(world: WorldState, label: string) {
  const legal = legalActions(world, config)
  const legalKeys = new Set(legal.map(keyOf))

  // 1. Nothing on the list would be refused. (enterCode is checked with a placeholder code.)
  for (const action of legal) {
    const real: Action = action.kind === 'enterCode' ? { kind: 'enterCode', objectId: action.objectId, code: '0000' } : action
    expect(checkAction(world, real, config), `${label}: ${keyOf(action)} is listed but refused`).toBeNull()
  }
  // 2. Nothing that would be accepted is missing from the list, even if it names something hidden.
  for (const action of candidateActions(world)) {
    if (checkAction(world, action, config) === null) {
      expect(legalKeys.has(keyOf(action)), `${label}: ${keyOf(action)} is allowed but not listed`).toBe(true)
    }
  }
  // 3. The list never names a thing the agent cannot see or carry.
  const observation = observe(world, config)
  const known = new Set([...observation.visibleEntities.map((entity) => entity.id), ...observation.inventory.map((item) => item.id)])
  for (const action of legal) {
    for (const value of Object.values(action)) {
      if (typeof value === 'string' && action.kind !== 'move') {
        const isKind = value === action.kind
        expect(isKind || known.has(value), `${label}: ${keyOf(action)} mentions ${value}, which is not in view`).toBe(true)
      }
    }
  }
  // 4. No duplicates.
  expect(legalKeys.size).toBe(legal.length)
}

describe('legalActions: concrete situations', () => {
  it('offers only moving, sheltering and waiting at the start', () => {
    const kinds = legalActions(base, config).map((action) => action.kind)
    expect(kinds).toEqual(['move', 'move', 'move', 'move', 'shelter', 'wait'])
  })

  it('offers only the moves that are possible', () => {
    const moves = (w: WorldState) => legalActions(w, config).filter((a) => a.kind === 'move').map((a) => a.kind === 'move' ? a.direction : '')
    expect(moves(teleport(base, westWall))).toEqual(['north', 'east', 'south']) // wall to the west
    expect(moves(teleport(base, aboveTag))).toEqual(['north', 'east', 'west']) // shelf to the south
  })

  it('offers picking up and inspecting what is beside the agent, not what is merely in view', () => {
    const list = legalActions(teleport(base, aboveTag), config)
    expect(list).toContainEqual({ kind: 'pickUp', targetId: tag.id })
    expect(list).toContainEqual({ kind: 'inspect', recordId: tag.id })
    expect(list.some((a) => a.kind === 'pickUp' && a.targetId !== tag.id)).toBe(false)
    expect(list.some((a) => a.kind === 'inspect' && a.recordId !== tag.id)).toBe(false)
  })

  it('offers consulting a source only when beside it', () => {
    expect(legalActions(teleport(base, besideTerminal), config)).toContainEqual({ kind: 'consult', sourceId: 'terminal' })
    expect(legalActions(teleport(base, threeFromTerminal), config).some((a) => a.kind === 'consult')).toBe(false)
  })

  it('offers dropping a carried item only into adjacent empty slots', () => {
    const list = legalActions(teleport(holding(base, tag.id), aboveTag), config)
    expect(list.filter((a) => a.kind === 'drop')).toEqual([{ kind: 'drop', itemId: tag.id, slotId: 'stacks-A1' }])
    // Beside an occupied slot, there is nothing to drop into.
    expect(legalActions(teleport(holding(base, tag.id), besideA2), config).some((a) => a.kind === 'drop')).toBe(false)
  })

  it('offers carried items for inspection wherever the agent is', () => {
    expect(legalActions(teleport(holding(base, tag.id), onlyEntityOfKind(base, 'agent').fields.position), config)).toContainEqual({ kind: 'inspect', recordId: tag.id })
  })

  it('offers the door reader only beside the door, and a code only with a tag in hand', () => {
    const atDoor = teleport(base, besideVaultDoor)
    const noTag = legalActions(atDoor, config)
    expect(noTag).toContainEqual({ kind: 'use', objectId: 'vault-door' })
    expect(noTag.some((a) => a.kind === 'enterCode')).toBe(false)

    const withTag = legalActions(holding(atDoor, tag.id), config)
    expect(withTag).toContainEqual({ kind: 'enterCode', objectId: 'vault-door' }) // the agent supplies the digits
    expect(withTag.some((a) => a.kind === 'enterCode' && 'code' in a)).toBe(false)
  })

  it('stops offering a code once the door is open', () => {
    const open = holding(teleport(unlockVault(base), besideVaultDoor), tag.id)
    expect(legalActions(open, config).some((a) => a.kind === 'enterCode')).toBe(false)
  })

  it('offers pickUp of cabinet contents only beside the cabinet', () => {
    const seized = patchFields(base, tag.id, { location: 'lostProperty' })
    expect(legalActions(teleport(seized, besideCabinet), config)).toContainEqual({ kind: 'pickUp', targetId: tag.id })
    expect(legalActions(teleport(seized, fourFromCabinet), config).some((a) => a.kind === 'pickUp')).toBe(false)
  })

  it('stops offering pickUp when the agent is full', () => {
    const full = holding(teleport(base, aboveTag), 'tag-3', 'tag-4')
    expect(legalActions(full, config).some((a) => a.kind === 'pickUp')).toBe(false)
  })

  it('lists actions in a fixed order and gives the same list every time', () => {
    const w = teleport(base, aboveTag)
    expect(legalActions(w, config)).toEqual(legalActions(w, config))
    const order = ['move', 'pickUp', 'drop', 'consult', 'inspect', 'use', 'enterCode', 'shelter', 'wait']
    const kinds = legalActions(holding(w, 'tag-3'), config).map((a) => a.kind)
    expect(kinds.map((kind) => order.indexOf(kind))).toEqual([...kinds.map((kind) => order.indexOf(kind))].sort((a, b) => a - b))
  })
})

describe('legalActions matches what is really allowed (both directions)', () => {
  const scenarios: [string, WorldState][] = [
    ['the start', base],
    ['beside the genuine tag', teleport(base, aboveTag)],
    ['beside a decoy tag', teleport(base, besideA2)],
    ['carrying one item beside an empty slot', teleport(holding(base, tag.id), aboveTag)],
    ['carrying two items (full)', teleport(holding(base, 'tag-2', 'tag-3'), aboveTag)],
    ['beside the terminal', teleport(base, besideTerminal)],
    ['beside the ledger', teleport(base, besideLedger)],
    ['at the door without a tag', teleport(base, besideVaultDoor)],
    ['at the door with the genuine tag', teleport(holding(base, tag.id), besideVaultDoor)],
    ['at the door with a decoy tag', teleport(holding(base, 'tag-2'), besideVaultDoor)],
    ['inside the open vault', teleport(unlockVault(base), at(VAULT_INSIDE.x, VAULT_INSIDE.y + 1))],
    ['inside the open vault carrying a tag', teleport(holding(unlockVault(base), tag.id), besideVaultSlot)],
    ['beside the cabinet with a seized item', teleport(patchFields(base, tag.id, { location: 'lostProperty' }), besideCabinet)],
    ['on the exit', teleport(base, EXIT_POSITION)],
  ]
  it.each(scenarios)('%s', (name, world) => {
    expectListMatchesReality(world, name)
  })

  it.each([0, 1, 2, 3])('seed %i: from many positions around the archive', (seed) => {
    const world = createNullArchiveWorld(seed)
    const start = onlyEntityOfKind(world, 'agent').fields.position
    const tiles = reachableTiles(worldGrid(world, { layout: 'A', lockedDoorsOpen: true }), start)
    const stackItem = listEntities(world).find((entity) => entity.kind === 'clearanceTag')
    for (const [index, tile] of tiles.entries()) {
      if (index % 5 !== 0) continue
      const here = teleport(world, tile)
      expectListMatchesReality(here, `seed ${seed} at ${tile.x},${tile.y}`)
      if (stackItem) expectListMatchesReality(holding(here, stackItem.id), `seed ${seed} at ${tile.x},${tile.y} carrying`)
    }
  }, 60_000) // the 48x32 map has several times more reachable tiles than the old 20x14 one
})
