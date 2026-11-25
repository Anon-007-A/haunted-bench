import { describe, expect, it } from 'vitest'
import { createConfig } from '../config'
import { createNullArchiveWorld } from '../missions/nullArchive'
import { SyntheticLog } from '../syntheticLog'
import { allItems, patchFields } from '../testing'
import { getEntity, itemInSlot, zoneAt } from '../world'
import type { ShelfSlotEntity } from '../world'
import { attemptsOf, ghostRng, permittedZone, runSeed, slotOf, validDestinations } from './ghostSupport'

const config = createConfig()
const SEEDS = Array.from({ length: 40 }, (_, i) => i)

describe('where an item may be moved', () => {
  it('permits tags and filler records in the Stacks, and the real record and its decoys in the vault', () => {
    const world = createNullArchiveWorld(0)
    for (const item of allItems(world)) {
      const expected = item.kind === 'clearanceTag' || item.fields.role === 'filler' ? 'stacks' : 'restrictedVault'
      expect(permittedZone(item), item.id).toBe(expected)
    }
  })

  it('on every seed, every valid destination for every shelved item is a different, empty slot in the item\'s permitted zone', () => {
    for (const seed of SEEDS) {
      const world = createNullArchiveWorld(seed)
      for (const item of allItems(world)) {
        const current = slotOf(world, item)
        expect(current, `${item.id} seed ${seed}`).toBeDefined()
        for (const slot of validDestinations(world, item)) {
          expect(slot.id).not.toBe(current!.id)
          expect(itemInSlot(world, slot.id)).toBeUndefined()
          expect(zoneAt(world.map, slot.fields.position)).toBe(permittedZone(item))
        }
      }
    }
  })

  it('a tag always has somewhere to go at the start of a run (3 free Stacks slots), and so does a vault record (1 free vault slot)', () => {
    for (const seed of SEEDS) {
      const world = createNullArchiveWorld(seed)
      for (const item of allItems(world)) {
        const options = validDestinations(world, item)
        expect(options.length, `${item.id} seed ${seed}`).toBe(permittedZone(item) === 'stacks' ? 3 : 1)
      }
    }
  })

  it('lists destinations in a fixed order, sorted by id', () => {
    const world = createNullArchiveWorld(3)
    const tag = allItems(world).find((item) => item.kind === 'clearanceTag')!
    const ids = validDestinations(world, tag).map((slot: ShelfSlotEntity) => slot.id)
    expect(ids).toEqual([...ids].sort())
  })

  it('an item that is carried is not on a shelf, so it has no current slot and no valid destination is "different from" it', () => {
    const world = createNullArchiveWorld(1)
    const tag = allItems(world).find((item) => item.kind === 'clearanceTag')!
    const carried = patchFields(world, tag.id, { location: 'held' })
    const carriedTag = getEntity(carried, tag.id) as typeof tag
    expect(slotOf(carried, carriedTag)).toBeUndefined()
    expect(slotOf(world, tag)).toBeDefined()
  })
})

describe('the ghost\'s random generator', () => {
  const view = (seed: number, turn: number) => ({ world: createNullArchiveWorld(seed), turn, events: new SyntheticLog(seed).events, config })

  it('reads the run seed from the log', () => {
    expect(runSeed(new SyntheticLog(1234).events)).toBe(1234)
  })
  it('refuses a log that does not start with RunStarted', () => {
    expect(() => runSeed([])).toThrow()
  })
  it('gives the same numbers for the same seed, purpose and turn', () => {
    const a = ghostRng(view(7, 30), 'R1:tagHunt')
    const b = ghostRng(view(7, 30), 'R1:tagHunt')
    expect([a.nextInt(1000), a.nextInt(1000), a.nextInt(1000)]).toEqual([b.nextInt(1000), b.nextInt(1000), b.nextInt(1000)])
  })
  it('gives different streams for a different seed, purpose or turn', () => {
    const draw = (seed: number, turn: number, purpose: string) => Array.from({ length: 6 }, () => 0).map(((rng) => () => rng.nextInt(1_000_000))(ghostRng(view(seed, turn), purpose))).join(',')
    const base = draw(7, 30, 'R1:tagHunt')
    expect(draw(8, 30, 'R1:tagHunt')).not.toBe(base)
    expect(draw(7, 31, 'R1:tagHunt')).not.toBe(base)
    expect(draw(7, 30, 'R2')).not.toBe(base)
  })
})

describe('reading a rule\'s past attempts from the log', () => {
  it('counts applied ones, and takes the turn of the latest attempt of either kind', () => {
    const log = new SyntheticLog()
    log.applied(10, 'R1')
    log.suppressed(20, 'R1')
    log.applied(25, 'R2')
    expect(attemptsOf(log.events, 'R1')).toEqual({ lastTurn: 20, applied: 1 })
    expect(attemptsOf(log.events, 'R2')).toEqual({ lastTurn: 25, applied: 1 })
    expect(attemptsOf(log.events, 'R3')).toEqual({ lastTurn: null, applied: 0 })
  })
})
