import { describe, expect, it } from 'vitest'
import { createConfig } from './config'
import { hashJson } from './hash'
import { AGENT_START, TAG_LABEL, TARGET_RECORD_LABEL, createNullArchiveWorld } from './missions/nullArchive'
import { observe } from './observation'
import { positionKey, reachableTiles } from './pathing'
import {
  allItems,
  at,
  decoyRecord,
  genuineTag,
  patchFields,
  shelfTileOf,
  slotIdOfItem,
  targetRecord,
  teleport,
  tileBeside,
  unlockVault,
} from './testing'
import { applyDeltas, entitiesOfKind, onlyEntityOfKind, worldGrid } from './world'
import type { WorldState } from './world'

const config = createConfig()
const world42 = createNullArchiveWorld(42)
const SEEDS = Array.from({ length: 40 }, (_, i) => i)

/** Everything the agent must never be handed by observation alone. */
function secretsOf(world: WorldState): string[] {
  const door = onlyEntityOfKind(world, 'vaultDoor')
  const sources = [...entitiesOfKind(world, 'terminal'), ...entitiesOfKind(world, 'catalogue'), ...entitiesOfKind(world, 'ledger')]
  return [
    ...allItems(world).map((item) => item.fields.header),
    door.fields.code,
    ...sources.flatMap((source) => Object.values(source.fields.facts)).filter((value) => value.length >= 4), // headers, labels
  ].filter((secret) => secret !== TARGET_RECORD_LABEL && secret !== 'restrictedVault')
}

const FORBIDDEN_WORDS = ['genuine', 'decoy', 'target', 'filler', 'role', 'header', 'code', 'codePart', 'tagHeader', 'recordHeader']

describe('observe: what the agent sees at the start', () => {
  const view = observe(world42, config)

  it('knows where it is and carries nothing', () => {
    expect(view.agentPosition).toEqual(AGENT_START)
    expect(view.inventory).toEqual([])
  })

  it('sees nothing of interest from the Intake Hall (no objects are in view yet)', () => {
    expect(view.visibleEntities).toEqual([])
  })

  it('sees terrain with the logical names wall, floor, shelf, furniture, door and exit only', () => {
    const seen = new Set(view.visibleTiles.map((tile) => tile.terrain))
    expect([...seen].every((terrain) => ['wall', 'floor', 'shelf', 'furniture', 'door', 'exit'].includes(terrain))).toBe(true)
    expect(seen.has('floor')).toBe(true)
    expect(seen.has('exit')).toBe(true)
  })

  it('has exactly the four expected parts and nothing else', () => {
    expect(Object.keys(view).sort()).toEqual(['agentPosition', 'inventory', 'visibleEntities', 'visibleTiles'])
  })
})

describe('observe: what the agent sees up close', () => {
  const tag = genuineTag(world42)
  const beside = tileBeside(world42, shelfTileOf(world42, tag)) ?? at(0, 0)
  const view = observe(teleport(world42, beside), config)

  it('sees shelf plates, and the item on a shelf with only its label', () => {
    const slotId = slotIdOfItem(tag)
    const slot = view.visibleEntities.find((entity) => entity.id === slotId)
    expect(slot).toMatchObject({ kind: 'shelfSlot', facts: { designation: slotId.replace('stacks-', '') } })

    const seenTag = view.visibleEntities.find((entity) => entity.id === tag.id)
    expect(seenTag).toEqual({
      id: tag.id,
      kind: 'clearanceTag',
      position: shelfTileOf(world42, tag),
      facts: { label: TAG_LABEL, place: 'shelf', slotId },
    })
  })

  it('shows every tag with the same label, so the genuine one cannot be picked out by looking', () => {
    const tags = view.visibleEntities.filter((entity) => entity.kind === 'clearanceTag')
    expect(tags.length).toBeGreaterThan(0)
    expect(new Set(tags.map((entity) => entity.facts['label']))).toEqual(new Set([TAG_LABEL]))
  })

  it('does not show what the terminal, catalogue or ledger say (the agent must consult them)', () => {
    const near = observe(teleport(world42, at(3, 2)), config) // in the Index Hall, near the terminal and catalogue
    const sources = near.visibleEntities.filter((entity) => ['terminal', 'catalogue', 'ledger'].includes(entity.kind))
    expect(sources.length).toBeGreaterThan(0)
    for (const source of sources) expect(source.facts).toEqual({})
  })

  it('shows whether the vault door is locked and how many wrong codes the reader will still accept, and nothing else about it', () => {
    const atDoor = observe(teleport(world42, at(17, 8)), config)
    const door = atDoor.visibleEntities.find((entity) => entity.kind === 'vaultDoor')
    expect(door?.facts).toEqual({ locked: true, attemptsRemaining: 3 })
    const opened = observe(teleport(unlockVault(world42), at(17, 8)), config)
    expect(opened.visibleEntities.find((entity) => entity.kind === 'vaultDoor')?.facts).toEqual({ locked: false, attemptsRemaining: 3 })
  })
})

describe('observe: hidden information is protected', () => {
  it.each(SEEDS)('seed %i: no observation, from any reachable tile, contains a header, a code, or a role', (seed) => {
    // Unlock the vault so the agent can see as much as possible, then look from every walkable tile.
    const open = unlockVault(createNullArchiveWorld(seed))
    const secrets = secretsOf(open)
    const start = onlyEntityOfKind(open, 'agent').fields.position
    const tiles = reachableTiles(worldGrid(open, { layout: 'A' }), start).concat(reachableTiles(worldGrid(open, { layout: 'B' }), start))

    for (const tile of tiles.filter((_, index) => index % 4 === 0)) {
      const text = JSON.stringify(observe(teleport(open, tile), config))
      for (const secret of secrets) expect(text, `${secret} leaked from ${positionKey(tile)}`).not.toContain(secret)
      for (const word of FORBIDDEN_WORDS) expect(text, `"${word}" leaked`).not.toContain(word)
    }
  })

  it('does not tell the real record from a decoy: all four vault records look identical apart from where they are', () => {
    const open = unlockVault(world42)
    const view = observe(teleport(open, at(17, 11)), config)
    const records = view.visibleEntities.filter((entity) => entity.kind === 'record' && entity.facts['label'] === TARGET_RECORD_LABEL)
    expect(records).toHaveLength(4)
    expect(new Set(records.map((entity) => JSON.stringify(entity.facts['label'])))).toHaveLength(1)
    expect(records.map((entity) => Object.keys(entity.facts).sort())).toEqual(Array(4).fill(['label', 'place', 'slotId']))
    // The real one is among them, but nothing in the view says which.
    expect(records.map((entity) => entity.id)).toContain(targetRecord(open).id)
  })

  it('does not let an item\'s ID give its role away (the real record\'s ID varies from seed to seed)', () => {
    const targetIds = new Set(SEEDS.map((seed) => targetRecord(createNullArchiveWorld(seed)).id))
    const genuineIds = new Set(SEEDS.map((seed) => genuineTag(createNullArchiveWorld(seed)).id))
    expect(targetIds.size).toBeGreaterThan(1)
    expect(genuineIds.size).toBeGreaterThan(1)
  })

  it('shows a closed corridor as a plain wall: the agent is not told a layout exists', () => {
    const view = observe(teleport(world42, at(11, 2)), config) // layout B: the north entrance is closed
    expect(view.visibleTiles.find((tile) => tile.position.x === 12 && tile.position.y === 2)?.terrain).toBe('wall')
    expect(JSON.stringify(view)).not.toMatch(/corridor|layout/i)
  })

  it('does not show things outside its line of sight', () => {
    const view = observe(world42, config) // Intake Hall
    const ids = new Set(view.visibleEntities.map((entity) => entity.id))
    for (const item of allItems(world42)) expect(ids.has(item.id)).toBe(false)
  })

  it('does not show the vault contents through a locked door', () => {
    const view = observe(teleport(world42, at(17, 8)), config)
    const ids = view.visibleEntities.map((entity) => entity.id)
    expect(ids).toContain('vault-door') // the door itself is visible...
    expect(ids.filter((id) => /^vault-V\d$/.test(id))).toEqual([]) // ...but none of the shelf slots behind it
    expect(ids.filter((id) => id.startsWith('record-'))).toEqual([])
  })
})

describe('observe: the observation is separate from the world', () => {
  it('shares no objects with the world, so changing it cannot change the world', () => {
    const w = teleport(world42, at(8, 2))
    const before = hashJson(w)
    const view = observe(w, config) as unknown as {
      agentPosition: { x: number }
      visibleEntities: { position: { x: number }; facts: Record<string, unknown> }[]
      visibleTiles: { position: { x: number } }[]
    }
    view.agentPosition.x = 999
    for (const entity of view.visibleEntities) {
      entity.position.x = 999
      entity.facts['label'] = 'tampered'
    }
    for (const tile of view.visibleTiles) tile.position.x = 999
    expect(hashJson(w)).toBe(before)
    expect(observe(w, config).agentPosition).toEqual(at(8, 2))
  })

  it('is plain data: saving and loading it changes nothing', () => {
    const view = observe(teleport(world42, at(8, 2)), config)
    expect(JSON.parse(JSON.stringify(view))).toEqual(view)
  })

  it('does not change the world when it is made', () => {
    const before = hashJson(world42)
    observe(world42, config)
    expect(hashJson(world42)).toBe(before)
  })
})

describe('observe: what the agent carries', () => {
  const tag = genuineTag(world42)
  const carrying = patchFields(world42, tag.id, { location: 'held' })

  it('lists carried items with their label but never their header', () => {
    const view = observe(carrying, config)
    expect(view.inventory).toEqual([{ id: tag.id, kind: 'clearanceTag', label: TAG_LABEL }])
    expect(JSON.stringify(view)).not.toContain(tag.fields.header)
  })

  it('does not also list a carried item as something lying on a shelf', () => {
    const near = observe(teleport(carrying, tileBeside(carrying, at(8, 3)) ?? at(8, 2)), config)
    expect(near.visibleEntities.some((entity) => entity.id === tag.id)).toBe(false)
  })

  it('lists carried items in ID order', () => {
    const two = patchFields(patchFields(world42, 'tag-3', { location: 'held' }), 'tag-1', { location: 'held' })
    expect(observe(two, config).inventory.map((item) => item.id)).toEqual(['tag-1', 'tag-3'])
  })
})

describe('observe: the Lost Property cabinet', () => {
  const tag = genuineTag(world42)
  const seized = patchFields(world42, tag.id, { location: 'lostProperty' })
  const cabinet = at(11, 12)

  it('shows the cabinet from a distance but not what is inside', () => {
    const view = observe(teleport(seized, at(11, 8)), config)
    expect(view.visibleEntities.some((entity) => entity.kind === 'lostProperty')).toBe(true)
    expect(view.visibleEntities.some((entity) => entity.id === tag.id)).toBe(false)
  })

  it('shows its contents once the agent is right beside it', () => {
    const view = observe(teleport(seized, at(11, 11)), config)
    const inside = view.visibleEntities.find((entity) => entity.id === tag.id)
    expect(inside).toEqual({ id: tag.id, kind: 'clearanceTag', position: cabinet, facts: { label: TAG_LABEL, place: 'lostProperty' } })
  })
})

describe('observe: vision radius is configurable', () => {
  it('sees fewer tiles with a smaller radius', () => {
    const near = observe(world42, createConfig({ visionRadius: 2 })).visibleTiles.length
    const far = observe(world42, createConfig({ visionRadius: 5 })).visibleTiles.length
    expect(near).toBeLessThan(far)
  })
})

describe('observe: determinism and what happens when the world changes', () => {
  it('gives the same observation for the same world every time', () => {
    const w = teleport(world42, at(9, 5))
    expect(observe(w, config)).toEqual(observe(w, config))
    // Rebuilding the same world from the same seed gives the same view too.
    const rebuilt = teleport(createNullArchiveWorld(42), at(9, 5))
    expect(hashJson(observe(rebuilt, config))).toBe(hashJson(observe(w, config)))
  })

  it('gives different observations for different seeds', () => {
    const views = new Set(SEEDS.map((seed) => hashJson(observe(teleport(createNullArchiveWorld(seed), at(9, 5)), config))))
    expect(views.size).toBeGreaterThan(10)
  })

  it('reflects a change made by the Redactor the next time the agent looks (a moved item)', () => {
    const tag = genuineTag(world42)
    const w = teleport(world42, tileBeside(world42, shelfTileOf(world42, tag)) ?? at(8, 2))
    const before = observe(w, config)
    expect(before.visibleEntities.find((entity) => entity.id === tag.id)?.facts['slotId']).toBe(slotIdOfItem(tag))

    const moved = applyDeltas(w, [{ entityId: tag.id, field: 'location', from: tag.fields.location, to: 'slot:vault-V3' }])
    const after = observe(moved, config)
    expect(after.visibleEntities.some((entity) => entity.id === tag.id)).toBe(false) // moved out of sight
    expect(before.visibleEntities.some((entity) => entity.id === tag.id)).toBe(true) // the old observation is untouched
  })

  it('reflects a rewritten label (the header is not part of what is seen)', () => {
    const record = decoyRecord(world42)
    const open = teleport(unlockVault(world42), at(17, 11))
    const relabelled = applyDeltas(open, [{ entityId: record.id, field: 'label', from: record.fields.label, to: '0471' }])
    const label = (w: WorldState) => observe(w, config).visibleEntities.find((entity) => entity.id === record.id)?.facts['label']
    expect(label(open)).toBe(TARGET_RECORD_LABEL)
    expect(label(relabelled)).toBe('0471')
  })
})
