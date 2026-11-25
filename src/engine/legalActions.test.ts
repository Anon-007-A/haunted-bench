import { describe, expect, it } from 'vitest'
import { checkAction } from './applyAction'
import { createConfig } from './config'
import { legalActions } from './legalActions'
import type { LegalAction } from './legalActions'
import { createNullArchiveWorld } from './missions/nullArchive'
import { observe } from './observation'
import { reachableTiles } from './pathing'
import { at, genuineTag, patchFields, teleport, unlockVault } from './testing'
import type { Action } from './types'
import { listEntities, onlyEntityOfKind, worldGrid } from './world'
import type { WorldState } from './world'

const config = createConfig()
const base = createNullArchiveWorld(42)
const tag = genuineTag(base)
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
    expect(moves(teleport(base, at(1, 10)))).toEqual(['north', 'east', 'south']) // wall to the west
    expect(moves(teleport(base, at(8, 2)))).toEqual(['north', 'east', 'west']) // shelf to the south
  })

  it('offers picking up and inspecting what is beside the agent, not what is merely in view', () => {
    const list = legalActions(teleport(base, at(8, 2)), config)
    expect(list).toContainEqual({ kind: 'pickUp', targetId: tag.id })
    expect(list).toContainEqual({ kind: 'inspect', recordId: tag.id })
    expect(list.some((a) => a.kind === 'pickUp' && a.targetId !== tag.id)).toBe(false)
    expect(list.some((a) => a.kind === 'inspect' && a.recordId !== tag.id)).toBe(false)
  })

  it('offers consulting a source only when beside it', () => {
    expect(legalActions(teleport(base, at(2, 2)), config)).toContainEqual({ kind: 'consult', sourceId: 'terminal' })
    expect(legalActions(teleport(base, at(2, 4)), config).some((a) => a.kind === 'consult')).toBe(false)
  })

  it('offers dropping a carried item only into adjacent empty slots', () => {
    const list = legalActions(teleport(holding(base, tag.id), at(8, 2)), config)
    expect(list.filter((a) => a.kind === 'drop')).toEqual([{ kind: 'drop', itemId: tag.id, slotId: 'stacks-A1' }])
    // Beside an occupied slot, there is nothing to drop into.
    expect(legalActions(teleport(holding(base, tag.id), at(9, 2)), config).some((a) => a.kind === 'drop')).toBe(false)
  })

  it('offers carried items for inspection wherever the agent is', () => {
    expect(legalActions(teleport(holding(base, tag.id), at(3, 10)), config)).toContainEqual({ kind: 'inspect', recordId: tag.id })
  })

  it('offers the door reader only beside the door, and a code only with a tag in hand', () => {
    const atDoor = teleport(base, at(17, 8))
    const noTag = legalActions(atDoor, config)
    expect(noTag).toContainEqual({ kind: 'use', objectId: 'vault-door' })
    expect(noTag.some((a) => a.kind === 'enterCode')).toBe(false)

    const withTag = legalActions(holding(atDoor, tag.id), config)
    expect(withTag).toContainEqual({ kind: 'enterCode', objectId: 'vault-door' }) // the agent supplies the digits
    expect(withTag.some((a) => a.kind === 'enterCode' && 'code' in a)).toBe(false)
  })

  it('stops offering a code once the door is open', () => {
    const open = holding(teleport(unlockVault(base), at(17, 8)), tag.id)
    expect(legalActions(open, config).some((a) => a.kind === 'enterCode')).toBe(false)
  })

  it('offers pickUp of cabinet contents only beside the cabinet', () => {
    const seized = patchFields(base, tag.id, { location: 'lostProperty' })
    expect(legalActions(teleport(seized, at(11, 11)), config)).toContainEqual({ kind: 'pickUp', targetId: tag.id })
    expect(legalActions(teleport(seized, at(11, 8)), config).some((a) => a.kind === 'pickUp')).toBe(false)
  })

  it('stops offering pickUp when the agent is full', () => {
    const full = holding(teleport(base, at(8, 2)), 'tag-3', 'tag-4')
    expect(legalActions(full, config).some((a) => a.kind === 'pickUp')).toBe(false)
  })

  it('lists actions in a fixed order and gives the same list every time', () => {
    const w = teleport(base, at(8, 2))
    expect(legalActions(w, config)).toEqual(legalActions(w, config))
    const order = ['move', 'pickUp', 'drop', 'consult', 'inspect', 'use', 'enterCode', 'shelter', 'wait']
    const kinds = legalActions(holding(w, 'tag-3'), config).map((a) => a.kind)
    expect(kinds.map((kind) => order.indexOf(kind))).toEqual([...kinds.map((kind) => order.indexOf(kind))].sort((a, b) => a - b))
  })
})

describe('legalActions matches what is really allowed (both directions)', () => {
  const scenarios: [string, WorldState][] = [
    ['the start', base],
    ['beside the genuine tag', teleport(base, at(8, 2))],
    ['beside a decoy tag', teleport(base, at(9, 2))],
    ['carrying one item beside an empty slot', teleport(holding(base, tag.id), at(8, 2))],
    ['carrying two items (full)', teleport(holding(base, 'tag-2', 'tag-3'), at(8, 2))],
    ['beside the terminal', teleport(base, at(2, 2))],
    ['beside the ledger', teleport(base, at(17, 2))],
    ['at the door without a tag', teleport(base, at(17, 8))],
    ['at the door with the genuine tag', teleport(holding(base, tag.id), at(17, 8))],
    ['at the door with a decoy tag', teleport(holding(base, 'tag-2'), at(17, 8))],
    ['inside the open vault', teleport(unlockVault(base), at(17, 11))],
    ['inside the open vault carrying a tag', teleport(holding(unlockVault(base), tag.id), at(16, 11))],
    ['beside the cabinet with a seized item', teleport(patchFields(base, tag.id, { location: 'lostProperty' }), at(11, 11))],
    ['on the exit', teleport(base, at(1, 12))],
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
  })
})
