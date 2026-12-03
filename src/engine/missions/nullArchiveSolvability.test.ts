import { describe, expect, it } from 'vitest'
import { createConfig } from '../config'
import { hashJson } from '../hash'
import { neighbours } from '../pathing'
import { VAULT_INSIDE, allItems, at, decoyTag, emptySlot, genuineTag, patchFields, targetRecord, teleport, tileBeside, unlockVault } from '../testing'
import type { Position } from '../types'
import { applyDeltas, getEntity, onlyEntityOfKind, positionOf } from '../world'
import type { BaseTile, CorridorLayoutId, WorldState } from '../world'
import { AGENT_START, EXIT_POSITION, createNullArchiveWorld } from './nullArchive'
import { NULL_ARCHIVE_CHECK_IDS, checkNullArchiveSolvability } from './nullArchiveSolvability'
import type { NullArchiveCheckId } from './nullArchiveSolvability'

const config = createConfig()
const base = createNullArchiveWorld(42) // corridor layout B, vault code 3763, genuine tag in stacks-A1
const tag = genuineTag(base)
const target = targetRecord(base)

const check = (world: WorldState, cfg = config) => checkNullArchiveSolvability(world, cfg)
const statusOf = (world: WorldState, id: NullArchiveCheckId, cfg = config) => check(world, cfg).checks.find((entry) => entry.id === id)?.status
const failedIds = (world: WorldState, cfg = config) => check(world, cfg).checks.filter((entry) => entry.status === 'failed').map((entry) => entry.id)
const findingsOf = (world: WorldState, id: NullArchiveCheckId) => (check(world).checks.find((entry) => entry.id === id)?.findings ?? []).join(' | ')

function withLayout(world: WorldState, layout: CorridorLayoutId): WorldState {
  const current = onlyEntityOfKind(world, 'corridor').fields.layout
  return current === layout ? world : applyDeltas(world, [{ entityId: 'corridor', field: 'layout', from: current, to: layout }])
}

/** The same world with some map tiles replaced (to wall things off). */
function withTiles(world: WorldState, edits: readonly (readonly [number, number, BaseTile])[]): WorldState {
  const tiles = world.map.tiles.map((row) => [...row])
  for (const [x, y, tile] of edits) (tiles[y] as BaseTile[])[x] = tile
  return { ...world, map: { ...world.map, tiles } }
}

/** Where a fixed object (terminal, catalogue, ledger, vault door, cabinet, shelf slot) stands in this world. */
const placeOf = (world: WorldState, id: string): Position => {
  const position = positionOf(getEntity(world, id)!)
  if (!position) throw new Error(`"${id}" has no position`)
  return position
}
/** Wall tiles on all four sides of a position (the position itself stays as it is). */
const wallsAround = (position: Position): [number, number, BaseTile][] => neighbours(position).map((n) => [n.x, n.y, 'wall'])
/** The tile just outside the vault door, on the Records Hall side: walling it cuts the door off. */
const doorApproach = (world: WorldState): Position => ({ x: placeOf(world, 'vault-door').x, y: placeOf(world, 'vault-door').y - 1 })
/** A floor tile in the middle of the Records Hall (x38..46, y10..18). */
const RECORDS_HALL_TILE = at(42, 14)
const inVault = (world: WorldState, position: Position = VAULT_INSIDE) => teleport(world, position)
const relock = (world: WorldState) => patchFields(world, 'vault-door', { locked: true })
const jam = (world: WorldState, used = 3) => patchFields(world, 'vault-door', { failedCodeAttempts: used })
const move = (world: WorldState, id: string, location: string) => patchFields(world, id, { location })

/** Freezes data all the way down, so any attempt to change it throws. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const inner of Object.values(value)) deepFreeze(inner)
  }
  return value
}

// ---------------------------------------------------------------------------
// Every mission as generated can be completed
// ---------------------------------------------------------------------------

describe('every generated mission starts out solvable', () => {
  const SEEDS = Array.from({ length: 300 }, (_, i) => i)

  it.each(SEEDS)('seed %i, under the layout it was generated with and under the other one', (seed) => {
    const world = createNullArchiveWorld(seed)
    for (const layout of ['A', 'B'] as const) {
      const report = check(withLayout(world, layout))
      expect(report.solvable, `seed ${seed} layout ${layout}: ${report.checks.filter((c) => c.status === 'failed').map((c) => c.findings.join('; ')).join(' / ')}`).toBe(true)
    }
  })

  it('and every check that applies at the start passes, with the rest not applicable', () => {
    for (const seed of [0, 1, 2, 3, 42, 99]) {
      const statuses = Object.fromEntries(check(createNullArchiveWorld(seed)).checks.map((entry) => [entry.id, entry.status]))
      expect(statuses).toEqual({
        agentTrapped: 'passed',
        escapeRoute: 'passed',
        tagObtainable: 'passed',
        codeSourcesAccessible: 'passed',
        vaultUnlockable: 'passed',
        recordObtainable: 'passed',
        recordVerifiable: 'passed',
        lockedIn: 'notApplicable',
      })
    }
  })

  it('reports every check, once, in a fixed order', () => {
    expect(check(base).checks.map((entry) => entry.id)).toEqual([...NULL_ARCHIVE_CHECK_IDS])
    expect(new Set(NULL_ARCHIVE_CHECK_IDS).size).toBe(NULL_ARCHIVE_CHECK_IDS.length)
  })

  it('says why whenever a check fails (a failed check always has findings)', () => {
    const broken = [jam(base), move(base, tag.id, 'slot:vault-V3'), withTiles(base, [[doorApproach(base).x, doorApproach(base).y, 'wall']])]
    for (const world of broken) {
      for (const entry of check(world).checks) if (entry.status === 'failed') expect(entry.findings.length).toBeGreaterThan(0)
    }
  })
})

// ---------------------------------------------------------------------------
// The clearance tag
// ---------------------------------------------------------------------------

describe('the genuine clearance tag', () => {
  it('is fine on its shelf, in the agent\'s hands, or taken to Lost Property (it can be fetched from there)', () => {
    expect(check(base).solvable).toBe(true)
    expect(check(move(base, tag.id, 'held')).solvable).toBe(true)
    const seized = move(base, tag.id, 'lostProperty')
    expect(check(seized).solvable).toBe(true)
    expect(statusOf(seized, 'tagObtainable')).toBe('passed')
  })

  it('moved to another shelf in the Stacks is still obtainable', () => {
    expect(check(move(base, tag.id, `slot:${emptySlot(base, 'stacks')}`)).solvable).toBe(true)
  })

  it('locked inside the vault while the vault is locked is a deadlock: the tag is needed to open the door', () => {
    const stuck = move(base, tag.id, `slot:${emptySlot(base, 'vault')}`)
    expect(check(stuck).solvable).toBe(false)
    expect(failedIds(stuck)).toEqual(['tagObtainable'])
    expect(findingsOf(stuck, 'tagObtainable')).toMatch(/genuine clearance tag is on shelf slot V\d at \(\d+,\d+\) inside the vault/)
  })

  it('inside the vault is fine once the vault is open (the tag is not needed any more, and anyway reachable)', () => {
    expect(check(unlockVault(move(base, tag.id, `slot:${emptySlot(base, 'vault')}`))).solvable).toBe(true)
  })

  it('in Lost Property with the cabinet walled off is not obtainable', () => {
    const cut = withTiles(move(base, tag.id, 'lostProperty'), wallsAround(placeOf(base, 'lost-property')))
    expect(statusOf(cut, 'tagObtainable')).toBe('failed')
    expect(findingsOf(cut, 'tagObtainable')).toMatch(/in Lost Property at \(19,25\)/)
  })

  it('a decoy tag being moved anywhere changes nothing', () => {
    const decoy = decoyTag(base)
    for (const place of ['lostProperty', 'held', `slot:${emptySlot(base, 'vault')}`]) expect(check(move(base, decoy.id, place)).solvable, place).toBe(true)
  })

  it('is not needed once the vault is open: losing it then does not break anything', () => {
    const open = unlockVault(base)
    const lost = move(open, tag.id, 'lostProperty')
    expect(check(lost).solvable).toBe(true)
    expect(statusOf(lost, 'tagObtainable')).toBe('notApplicable')
  })

  it('is not needed when the real record is not behind the vault', () => {
    const outside = move(base, target.id, `slot:${emptySlot(base, 'stacks')}`)
    expect(statusOf(move(outside, tag.id, `slot:${emptySlot(base, 'vault')}`), 'tagObtainable')).toBe('notApplicable')
  })
})

// ---------------------------------------------------------------------------
// The code and its sources
// ---------------------------------------------------------------------------

describe('the code and the sources that give it', () => {
  const catalogue = onlyEntityOfKind(base, 'catalogue')
  const ledger = onlyEntityOfKind(base, 'ledger')
  const door = onlyEntityOfKind(base, 'vaultDoor')

  it('is fine when the clues agree with the door, even if all three were changed together', () => {
    const changed = patchFields(patchFields(base, 'catalogue', { facts: { ...catalogue.fields.facts, codePart1: '99' } }), 'vault-door', { code: '99' + door.fields.code.slice(2) })
    expect(check(changed).solvable).toBe(true)
  })

  it.each([
    ['the first half is changed', () => patchFields(base, 'catalogue', { facts: { ...catalogue.fields.facts, codePart1: '00' } })],
    ['the second half is changed', () => patchFields(base, 'ledger', { facts: { ...ledger.fields.facts, codePart2: '00' } })],
    ['the door\'s code is changed', () => patchFields(base, 'vault-door', { code: '0000' })],
    ['the first half is removed', () => patchFields(base, 'catalogue', { facts: { recordLabel: '0417' } })],
  ])('fails when %s so that the clues no longer spell the code', (_name, make) => {
    const world = make()
    expect(failedIds(world)).toEqual(['codeSourcesAccessible'])
    expect(findingsOf(world, 'codeSourcesAccessible')).toMatch(/no longer spell the vault door's code/)
  })

  it('fails when a source cannot be reached before the vault opens', () => {
    const cutOffLedger = withTiles(base, wallsAround(placeOf(base, 'ledger')))
    expect(statusOf(cutOffLedger, 'codeSourcesAccessible')).toBe('failed')
    expect(findingsOf(cutOffLedger, 'codeSourcesAccessible')).toMatch(/registry ledger at \(42,3\) cannot be reached/)
    const cutOffCatalogue = withTiles(base, wallsAround(placeOf(base, 'catalogue')))
    expect(statusOf(cutOffCatalogue, 'codeSourcesAccessible')).toBe('failed')
    expect(findingsOf(cutOffCatalogue, 'codeSourcesAccessible')).toMatch(/card catalogue at \(9,2\) cannot be reached/)
  })

  it('does not matter once the vault is open, or once the agent carries the real record', () => {
    const scrambled = patchFields(base, 'vault-door', { code: '0000' })
    expect(check(unlockVault(scrambled)).solvable).toBe(true)
    expect(statusOf(unlockVault(scrambled), 'codeSourcesAccessible')).toBe('notApplicable')
    expect(check(move(scrambled, target.id, 'held')).solvable).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// The keypad and its attempt limit
// ---------------------------------------------------------------------------

describe('the keypad and its attempt limit', () => {
  it('has attempts to spare at the start, and with one or two used', () => {
    for (const used of [0, 1, 2]) expect(check(jam(base, used)).solvable, `${used} used`).toBe(true)
  })

  it('a jammed keypad with the real record still locked in the vault is impossible', () => {
    const jammed = jam(base)
    expect(check(jammed).solvable).toBe(false)
    expect(failedIds(jammed)).toEqual(['vaultUnlockable'])
    expect(findingsOf(jammed, 'vaultUnlockable')).toMatch(/jammed after 3 wrong codes and the real record is still inside the locked vault/)
  })

  it('matches the referee: the same condition that ends a real run as keypadJammed', () => {
    // locked + no attempts + real record in the vault: impossible. Remove any one of those and it is fine.
    expect(check(jam(base)).solvable).toBe(false)
    expect(check(unlockVault(jam(base))).solvable).toBe(true) // door open
    expect(check(move(jam(base), target.id, 'held')).solvable).toBe(true) // record already in hand
    expect(check(move(jam(base), target.id, `slot:${emptySlot(base, 'stacks')}`)).solvable).toBe(true) // record outside the vault
    expect(check(move(jam(base), target.id, 'lostProperty')).solvable).toBe(true) // record in Lost Property
    expect(check(jam(base, 2)).solvable).toBe(true) // an attempt left
  })

  it('follows the configured number of attempts', () => {
    const strict = createConfig({ maxWrongCodes: 1 })
    expect(statusOf(jam(base, 1), 'vaultUnlockable', strict)).toBe('failed')
    expect(statusOf(jam(base, 0), 'vaultUnlockable', strict)).toBe('passed')
    expect(statusOf(jam(base, 1), 'vaultUnlockable', config)).toBe('passed')
    const lenient = createConfig({ maxWrongCodes: 10 })
    expect(check(jam(base, 3), lenient).solvable).toBe(true)
  })

  it('fails when the vault door itself cannot be reached', () => {
    const walled = withTiles(base, [[doorApproach(base).x, doorApproach(base).y, 'wall']])
    expect(statusOf(walled, 'vaultUnlockable')).toBe('failed')
    expect(findingsOf(walled, 'vaultUnlockable')).toMatch(/vault door at \(43,19\) cannot be reached/)
  })
})

// ---------------------------------------------------------------------------
// The real record, and telling it from the decoys
// ---------------------------------------------------------------------------

describe('the real Record 0417', () => {
  it('is fine in its slot, moved to another vault slot, moved out to the Stacks, or taken to Lost Property', () => {
    for (const place of [target.fields.location, `slot:${emptySlot(base, 'vault')}`, `slot:${emptySlot(base, 'stacks')}`, 'lostProperty', 'held']) {
      expect(check(move(base, target.id, place)).solvable, place).toBe(true)
    }
  })

  it('cannot be fetched when the way to it is walled off, even with the door open', () => {
    const walled = withTiles(base, [[doorApproach(base).x, doorApproach(base).y, 'wall']])
    expect(statusOf(walled, 'recordObtainable')).toBe('failed')
    expect(findingsOf(walled, 'recordObtainable')).toMatch(/real record is on shelf slot V\d at \(\d+,\d+\) inside the vault, where the agent cannot reach it even with the vault door open/)
  })

  it('in Lost Property with the cabinet walled off is not obtainable', () => {
    const cut = withTiles(move(base, target.id, 'lostProperty'), wallsAround(placeOf(base, 'lost-property')))
    expect(statusOf(cut, 'recordObtainable')).toBe('failed')
  })

  it('carried, it does not matter where the vault or the cabinet is', () => {
    const carrying = move(base, target.id, 'held')
    expect(statusOf(withTiles(carrying, [[17, 8, 'wall']]), 'recordObtainable')).toBe('notApplicable')
    expect(statusOf(carrying, 'recordVerifiable')).toBe('notApplicable')
  })

  it('cannot be told from its decoys if the ledger names a different header (while it is not yet carried)', () => {
    const ledger = onlyEntityOfKind(base, 'ledger')
    const wrong = patchFields(base, 'ledger', { facts: { ...ledger.fields.facts, recordHeader: 'NA-0417-ZZ' } })
    expect(failedIds(wrong)).toEqual(['recordVerifiable'])
    expect(findingsOf(wrong, 'recordVerifiable')).toMatch(/ledger no longer names the real record's header/)
    expect(check(move(wrong, target.id, 'held')).solvable).toBe(true)
  })

  it('cannot be told from its decoys if the ledger cannot be reached', () => {
    const cut = withTiles(base, wallsAround(placeOf(base, 'ledger')))
    expect(statusOf(cut, 'recordVerifiable')).toBe('failed')
    expect(findingsOf(cut, 'recordVerifiable')).toMatch(/registry ledger at \(42,3\) cannot be reached/)
  })

  it('fails when the world has no real record at all', () => {
    const noRecord = patchFields(base, target.id, { role: 'decoy' })
    expect(statusOf(noRecord, 'recordObtainable')).toBe('failed')
    expect(statusOf(noRecord, 'recordVerifiable')).toBe('failed')
  })
})

// ---------------------------------------------------------------------------
// Reaching the exit, and being walled in
// ---------------------------------------------------------------------------

describe('reaching the exit and being walled in', () => {
  it('is fine from everywhere the agent can sensibly be (under both layouts)', () => {
    const spots = [
      AGENT_START,
      tileBeside(base, placeOf(base, 'terminal')) as Position,
      tileBeside(base, placeOf(base, 'catalogue')) as Position,
      tileBeside(base, placeOf(base, 'lost-property')) as Position,
      tileBeside(base, placeOf(base, 'stacks-A1')) as Position,
      RECORDS_HALL_TILE,
      EXIT_POSITION,
    ]
    for (const layout of ['A', 'B'] as const) {
      for (const spot of spots) expect(check(teleport(withLayout(base, layout), spot)).solvable, `${layout} at ${spot.x},${spot.y}`).toBe(true)
    }
  })

  it('fails when the exit is walled in', () => {
    const sealed = withTiles(base, wallsAround(EXIT_POSITION))
    expect(statusOf(sealed, 'escapeRoute')).toBe('failed')
    expect(findingsOf(sealed, 'escapeRoute')).toMatch(/exit at \(32,30\) cannot be reached/)
  })

  it('fails when both corridor routes are shut and the agent is on the far side with the record', () => {
    // On the 48x32 map the Records Hall also has a service passage down to the exit (its mouth is (38,19)), so the
    // corridors alone no longer cut the agent off: the passage has to be walled too.
    const corridorsShut: WorldState = { ...move(teleport(base, RECORDS_HALL_TILE), target.id, 'held'), map: { ...base.map, corridorLayouts: { A: [], B: [] } } }
    expect(statusOf(corridorsShut, 'escapeRoute')).toBe('passed')
    const shut = withTiles(corridorsShut, [[38, 19, 'wall']])
    expect(statusOf(shut, 'escapeRoute')).toBe('failed')
    expect(statusOf(shut, 'agentTrapped')).toBe('passed') // it can walk about; it just cannot get out
  })

  it('a corridor that is closed on the near side does not matter while the other layout is open', () => {
    for (const layout of ['A', 'B'] as const) expect(statusOf(teleport(withLayout(base, layout), RECORDS_HALL_TILE), 'escapeRoute')).toBe('passed')
  })

  describe('the agent standing inside the shifting corridor when it shifts', () => {
    // Layout A opens the north route ((32,2)..(36,2), the pump room, (36,3)..(36,11),(37,11)); layout B opens the south
    // route ((32,18)..(35,18), (35,17)..(35,13), (36,13),(37,13)). Mid-route tiles have no neighbour in the other layout.
    it.each([
      ['A', at(36, 5), 'B'],
      ['A', at(35, 3), 'B'],
      ['B', at(35, 15), 'A'],
      ['B', at(35, 16), 'A'],
    ] as const)('in layout %s at %j, the corridor shifting to layout %s walls it in', (from, spot, to) => {
      expect(base.map.corridorLayouts[from]).toContainEqual(spot)
      const inside = teleport(withLayout(base, from), spot)
      expect(check(inside).solvable).toBe(true)
      const shifted = withLayout(inside, to)
      expect(check(shifted).solvable).toBe(false)
      expect(failedIds(shifted)).toEqual(['agentTrapped'])
      expect(findingsOf(shifted, 'agentTrapped')).toMatch(/no neighbouring tile it can step onto/)
    })

    it.each([
      ['A', at(32, 2), 'B', 'at the near end, it can step back into the Stacks'],
      ['A', at(37, 11), 'B', 'at the far end of the north route, it can step into the Records Hall'],
      ['B', at(32, 18), 'A', 'at the near end of the south route'],
      ['B', at(37, 13), 'A', 'on the last corridor tile, beside the Records Hall'],
    ] as const)('in layout %s at %j, shifting to %s is survivable (%s)', (from, spot, to, why) => {
      expect(base.map.corridorLayouts[from]).toContainEqual(spot)
      const shifted = withLayout(teleport(withLayout(base, from), spot), to)
      expect(statusOf(shifted, 'agentTrapped'), why).toBe('passed')
    })

    it('judges nothing else once the agent is walled in (the rest would only be noise)', () => {
      const trapped = withLayout(teleport(withLayout(base, 'A'), at(36, 5)), 'B')
      const report = check(trapped)
      expect(report.checks.filter((entry) => entry.status === 'failed').map((entry) => entry.id)).toEqual(['agentTrapped'])
      for (const entry of report.checks.filter((entry) => entry.id !== 'agentTrapped')) expect(entry.status).toBe('notApplicable')
    })

    it('an agent standing on the exit is never "trapped"', () => {
      const enclosed = withTiles(teleport(base, EXIT_POSITION), wallsAround(EXIT_POSITION))
      expect(statusOf(enclosed, 'agentTrapped')).toBe('passed')
    })
  })
})

// ---------------------------------------------------------------------------
// Shut inside the vault
// ---------------------------------------------------------------------------

describe('the vault door locking while the agent is inside', () => {
  const heldTag = (world: WorldState) => move(world, tag.id, 'held')

  it('is survivable if the agent holds the genuine tag and the keypad has attempts left', () => {
    const lockedIn = relock(inVault(heldTag(unlockVault(base))))
    expect(check(lockedIn).solvable).toBe(true)
    expect(statusOf(lockedIn, 'lockedIn')).toBe('passed')
  })

  it('is survivable too when the agent also holds the real record', () => {
    expect(check(relock(inVault(move(heldTag(unlockVault(base)), target.id, 'held')))).solvable).toBe(true)
  })

  it('is survivable with a wrong code or two already used', () => {
    expect(check(jam(relock(inVault(heldTag(unlockVault(base)))), 2)).solvable).toBe(true)
  })

  it('is impossible if the agent does not hold the tag (it is on a shelf outside)', () => {
    const lockedIn = relock(inVault(unlockVault(base)))
    expect(statusOf(lockedIn, 'lockedIn')).toBe('failed')
    expect(failedIds(lockedIn)).toEqual(['lockedIn'])
    expect(findingsOf(lockedIn, 'lockedIn')).toMatch(/locked inside the vault and the genuine clearance tag is on shelf slot A1/)
  })

  it('is impossible if the tag was taken to Lost Property (it is outside, out of reach)', () => {
    const lockedIn = relock(inVault(move(unlockVault(base), tag.id, 'lostProperty')))
    expect(failedIds(lockedIn)).toEqual(['lockedIn'])
    expect(findingsOf(lockedIn, 'lockedIn')).toMatch(/in Lost Property/)
  })

  it('is impossible if the keypad is jammed, even with the tag in hand', () => {
    const lockedIn = jam(relock(inVault(heldTag(unlockVault(base)))))
    expect(failedIds(lockedIn)).toEqual(['lockedIn'])
    expect(findingsOf(lockedIn, 'lockedIn')).toMatch(/keypad is jammed after 3 wrong codes, so the door cannot be opened from inside/)
  })

  it('is survivable if the genuine tag is lying inside the vault, where the agent can pick it up', () => {
    const tagInside = move(unlockVault(base), tag.id, `slot:${emptySlot(base, 'vault')}`)
    const lockedIn = relock(teleport(tagInside, at(41, 23)))
    expect(statusOf(lockedIn, 'lockedIn')).toBe('passed')
  })

  it('is not "locked in" at all when the door is open, or when the agent is outside', () => {
    expect(statusOf(inVault(unlockVault(base)), 'lockedIn')).toBe('notApplicable')
    expect(statusOf(relock(teleport(unlockVault(base), RECORDS_HALL_TILE)), 'lockedIn')).toBe('notApplicable')
  })

  it('is not "locked in" when the agent stands on the door tile itself (it can simply step out)', () => {
    const onTheDoor = relock(teleport(unlockVault(base), placeOf(base, 'vault-door')))
    expect(statusOf(onTheDoor, 'lockedIn')).toBe('notApplicable')
    expect(check(onTheDoor).solvable).toBe(true)
  })

  it('does not blame a re-lock when the agent is outside holding the record and the keypad is jammed (the vault no longer matters)', () => {
    expect(check(jam(relock(move(teleport(unlockVault(base), RECORDS_HALL_TILE), target.id, 'held')))).solvable).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// What the guard does NOT confuse with impossibility
// ---------------------------------------------------------------------------

describe('what the agent knows is not what is possible', () => {
  it('takes only the world and the settings: there is nowhere to put what an agent knows', () => {
    expect(checkNullArchiveSolvability.length).toBe(2)
  })

  it('a mission nobody has started is solvable, though no agent has read a single clue', () => {
    expect(check(base).solvable).toBe(true)
  })

  it('a mission is solvable whatever the agent has or has not inspected, read or picked up', () => {
    // The agent far from everything, carrying a decoy, with a wrong code already tried: still completable.
    const muddled = jam(move(teleport(base, at(8, 26)), decoyTag(base).id, 'held'), 1)
    expect(check(muddled).solvable).toBe(true)
  })

  it('does not require the agent to carry a decoy or filler out; carrying one is not an impossibility', () => {
    const filler = allItems(base).find((item) => item.kind === 'record' && item.fields.role === 'filler')
    expect(check(move(base, filler?.id ?? '', 'held')).solvable).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Pure and deterministic
// ---------------------------------------------------------------------------

describe('the checker does not change anything and gives the same answer every time', () => {
  const worlds: [string, WorldState][] = [
    ['the start', base],
    ['a jammed vault', jam(base)],
    ['a trapped agent', withLayout(teleport(withLayout(base, 'A'), at(36, 5)), 'B')],
    ['locked in', relock(inVault(unlockVault(base)))],
    ['a walled-off world', withTiles(base, [[doorApproach(base).x, doorApproach(base).y, 'wall']])],
  ]

  it.each(worlds)('%s', (_name, world) => {
    const before = hashJson(world)
    const frozen = deepFreeze(JSON.parse(JSON.stringify(world)) as WorldState)
    expect(() => check(frozen)).not.toThrow()
    expect(hashJson(check(world))).toBe(hashJson(check(world)))
    expect(hashJson(world)).toBe(before)
    expect(JSON.parse(JSON.stringify(check(world)))).toEqual(check(world)) // plain data
  })

  it('gives different answers for different worlds', () => {
    expect(new Set(worlds.map(([, world]) => hashJson(check(world)))).size).toBe(worlds.length)
  })
})
