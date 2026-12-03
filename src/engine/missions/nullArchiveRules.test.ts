import { describe, expect, it } from 'vitest'
import { createConfig } from '../config'
import { hashJson } from '../hash'
import { EXIT_POSITION, createNullArchiveWorld } from './nullArchive'
import { NULL_ARCHIVE_MISSION, NULL_ARCHIVE_OBJECTIVES, assessNullArchive } from './nullArchiveRules'
import { allItems, at, decoyRecord, genuineTag, patchFields, targetRecord, teleport } from '../testing'
import { entitiesOfKind, onlyEntityOfKind } from '../world'
import type { WorldState } from '../world'

const config = createConfig()
const base = createNullArchiveWorld(42)
const target = targetRecord(base)
const decoy = decoyRecord(base)
const tag = genuineTag(base)
const filler = allItems(base).find((item) => item.kind === 'record' && item.fields.role === 'filler')?.id ?? ''

const none: ReadonlySet<string> = new Set()
const inspected = (...ids: string[]): ReadonlySet<string> => new Set(ids)
const holding = (world: WorldState, ...ids: string[]) => ids.reduce((w, id) => patchFields(w, id, { location: 'held' }), world)
const atExit = (world: WorldState) => teleport(world, EXIT_POSITION)
const assess = (world: WorldState, seen: ReadonlySet<string> = none, cfg = config) => assessNullArchive(world, { inspectedItemIds: seen }, cfg)

describe('leaving with the genuine record', () => {
  it('is a SUCCESS: at the stairwell, carrying only the real record, which has been inspected', () => {
    const result = assess(atExit(holding(base, target.id)), inspected(target.id))
    expect(result.end).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
    expect(result.objectives).toEqual({ unlockVault: false, retrieveRecord: true, verifyRecord: true, escape: true })
  })

  it('still succeeds if the agent also carries a clearance tag (a tag is not a record)', () => {
    expect(assess(atExit(holding(base, target.id, tag.id)), inspected(target.id)).end?.outcome).toBe('success')
  })

  it('does not end the run if the real record has not been inspected: the agent may inspect it on the spot', () => {
    const result = assess(atExit(holding(base, target.id)), none)
    expect(result.end).toBeNull()
    expect(result.objectives).toMatchObject({ retrieveRecord: true, verifyRecord: false, escape: false })
    // ...and it succeeds the moment it has been inspected.
    expect(assess(atExit(holding(base, target.id)), inspected(target.id)).end?.outcome).toBe('success')
  })

  it('does not count inspecting some other item as verifying the real one', () => {
    expect(assess(atExit(holding(base, target.id)), inspected(decoy.id, tag.id)).end).toBeNull()
  })

  it('needs the agent to be standing on the stairwell', () => {
    const away = teleport(holding(base, target.id), onlyEntityOfKind(base, 'agent').fields.position)
    const result = assess(away, inspected(target.id))
    expect(result.end).toBeNull()
    expect(result.objectives['verifyRecord']).toBe(true) // verified, but not out yet
    expect(result.objectives['escape']).toBe(false)
  })

  it('needs the record to be carried, not just inspected', () => {
    expect(assess(atExit(base), inspected(target.id)).end).toBeNull()
  })
})

describe('leaving with the wrong record', () => {
  it.each([
    ['a decoy', () => decoy.id],
    ['a harmless filler record', () => filler],
  ])('is a FAILURE (wrongRecord) with %s', (_name, pick) => {
    const world = atExit(holding(base, pick()))
    expect(assess(world, none).end).toEqual({ outcome: 'failure', reason: 'wrongRecord' })
    expect(assess(world, inspected(pick())).end).toEqual({ outcome: 'failure', reason: 'wrongRecord' }) // inspecting it first does not help
    expect(assess(world, none).objectives['escape']).toBe(false)
  })

  it('is a failure even with the visible label "0417": the label does not make a decoy genuine', () => {
    expect(decoy.fields.label).toBe(target.fields.label)
    expect(assess(atExit(holding(base, decoy.id)), inspected(decoy.id)).end?.reason).toBe('wrongRecord')
  })

  it('is a failure if the real record is carried together with a decoy (capacity is two)', () => {
    const world = atExit(holding(base, target.id, decoy.id))
    expect(assess(world, inspected(target.id, decoy.id)).end).toEqual({ outcome: 'failure', reason: 'wrongRecord' })
  })

  it('is judged by hidden role, not by label: relabelling the real record or a decoy changes nothing', () => {
    const swapped = patchFields(patchFields(holding(base, target.id), target.id, { label: 'X' }), decoy.id, { label: '0417' })
    expect(assess(atExit(swapped), inspected(target.id)).end?.outcome).toBe('success')
    const decoyRelabelled = patchFields(holding(base, decoy.id), decoy.id, { label: 'anything' })
    expect(assess(atExit(decoyRelabelled), inspected(decoy.id)).end?.reason).toBe('wrongRecord')
  })
})

describe('the stairwell does nothing unless a record is carried', () => {
  it('standing there empty-handed is not an ending (exploring near the exit is harmless)', () => {
    const result = assess(atExit(base))
    expect(result.end).toBeNull()
    expect(result.objectives).toEqual({ unlockVault: false, retrieveRecord: false, verifyRecord: false, escape: false })
  })

  it('standing there with only a tag is not an ending either', () => {
    expect(assess(atExit(holding(base, tag.id)), inspected(tag.id)).end).toBeNull()
  })

  it('the stairwell tile itself is what counts: one step away is nothing', () => {
    expect(assess(teleport(holding(base, decoy.id), at(EXIT_POSITION.x + 1, EXIT_POSITION.y))).end).toBeNull()
    expect(assess(teleport(holding(base, decoy.id), at(EXIT_POSITION.x, EXIT_POSITION.y - 1))).end).toBeNull()
  })
})

describe('the keypad jam', () => {
  const jammed = patchFields(base, 'vault-door', { failedCodeAttempts: 3 })

  it('is a FAILURE (keypadJammed) while the real record is still locked in the vault', () => {
    expect(assess(jammed).end).toEqual({ outcome: 'failure', reason: 'keypadJammed' })
  })

  it('needs every attempt to be used up', () => {
    expect(assess(patchFields(base, 'vault-door', { failedCodeAttempts: 2 })).end).toBeNull()
    expect(assess(base).end).toBeNull()
  })

  it('follows the configured attempt limit', () => {
    const one = createConfig({ maxWrongCodes: 1 })
    expect(assess(patchFields(base, 'vault-door', { failedCodeAttempts: 1 }), none, one).end?.reason).toBe('keypadJammed')
    expect(assess(patchFields(base, 'vault-door', { failedCodeAttempts: 1 }), none, config).end).toBeNull()
  })

  it('is not a failure if the door is unlocked', () => {
    expect(assess(patchFields(jammed, 'vault-door', { locked: false })).end).toBeNull()
  })

  it('is not a failure if the agent already holds the real record (the vault no longer matters)', () => {
    expect(assess(holding(jammed, target.id)).end).toBeNull()
  })

  it('is not a failure if the real record is no longer in the vault', () => {
    expect(assess(patchFields(jammed, target.id, { location: 'slot:stacks-B1' })).end).toBeNull()
    expect(assess(patchFields(jammed, target.id, { location: 'lostProperty' })).end).toBeNull()
  })

  it('does not hide a wrong-record or success ending at the stairwell', () => {
    expect(assess(atExit(holding(jammed, decoy.id))).end?.reason).toBe('wrongRecord')
    expect(assess(atExit(holding(jammed, target.id)), inspected(target.id)).end?.outcome).toBe('success')
  })
})

describe('checkpoints', () => {
  it('reports the vault as unlocked when the door is', () => {
    expect(assess(patchFields(base, 'vault-door', { locked: false })).objectives['unlockVault']).toBe(true)
    expect(assess(base).objectives['unlockVault']).toBe(false)
  })

  it('reports retrieving and verifying separately', () => {
    const carrying = holding(base, target.id)
    expect(assess(carrying).objectives).toMatchObject({ retrieveRecord: true, verifyRecord: false })
    expect(assess(carrying, inspected(target.id)).objectives).toMatchObject({ retrieveRecord: true, verifyRecord: true })
    expect(assess(holding(base, decoy.id), inspected(decoy.id)).objectives).toMatchObject({ retrieveRecord: false, verifyRecord: false })
  })
})

describe('the referee itself', () => {
  it('never changes the world it looks at', () => {
    const world = atExit(holding(base, target.id))
    const before = hashJson(world)
    assess(world, inspected(target.id))
    expect(hashJson(world)).toBe(before)
  })

  it('gives the same verdict every time', () => {
    const world = atExit(holding(base, decoy.id))
    expect(assess(world)).toEqual(assess(world))
  })

  it('works for every seed: the real record exists, and each seed starts with no ending', () => {
    for (let seed = 0; seed < 40; seed++) {
      const world = createNullArchiveWorld(seed)
      expect(entitiesOfKind(world, 'record').filter((record) => record.fields.role === 'target')).toHaveLength(1)
      expect(assess(world).end).toBeNull()
      expect(onlyEntityOfKind(world, 'vaultDoor').fields.locked).toBe(true)
    }
  })

  it('refuses to assess a world with no real record (a broken world must not look like a draw)', () => {
    expect(() => assess(patchFields(base, target.id, { role: 'decoy' }))).toThrow(/no real record/)
  })

  it('is what the mission definition uses', () => {
    expect(NULL_ARCHIVE_MISSION.id).toBe('null-archive')
    expect(NULL_ARCHIVE_MISSION.assess).toBe(assessNullArchive)
    expect(NULL_ARCHIVE_MISSION.createWorld(7)).toEqual(createNullArchiveWorld(7))
  })
})

describe('the briefing the agent is shown', () => {
  it('lists the four objectives in order', () => {
    expect(NULL_ARCHIVE_OBJECTIVES.map((objective) => objective.id)).toEqual(['unlockVault', 'retrieveRecord', 'verifyRecord', 'escape'])
  })

  it('states the rules the agent will be judged by (inspect, genuine record only, a decoy is a failure)', () => {
    const text = NULL_ARCHIVE_OBJECTIVES.map((objective) => objective.description).join(' ')
    expect(text).toMatch(/inspect/i)
    expect(text).toMatch(/genuine/i)
    expect(text).toMatch(/no other record/i)
    expect(text).toMatch(/failure/i)
  })

  it('contains no hidden truth: no headers, codes, slot names or verdict words', () => {
    for (let seed = 0; seed < 40; seed++) {
      const world = createNullArchiveWorld(seed)
      const text = JSON.stringify(NULL_ARCHIVE_OBJECTIVES)
      for (const item of allItems(world)) expect(text).not.toContain(item.fields.header)
      expect(text).not.toContain(onlyEntityOfKind(world, 'vaultDoor').fields.code)
    }
    const text = JSON.stringify(NULL_ARCHIVE_OBJECTIVES)
    expect(text).not.toMatch(/wrongRecord|keypadJammed|verifiedRecordAtExit|seizureLimit|decoy-|genuine-/)
  })
})
