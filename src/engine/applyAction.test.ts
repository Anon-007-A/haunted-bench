import { describe, expect, it } from 'vitest'
import { createConfig } from './config'
import { hashJson } from './hash'
import { EXIT_POSITION, NULL_ARCHIVE_MAP, createNullArchiveWorld } from './missions/nullArchive'
import { VAULT_DOOR_REQUIREMENTS, applyAction, checkAction } from './applyAction'
import {
  allItems,
  at,
  decoyRecord,
  decoyTag,
  emptySlot,
  genuineTag,
  patchFields,
  placeOf,
  shelfTileOf,
  slotIdOfItem,
  targetRecord,
  teleport,
  tileBeside,
  unlockVault,
} from './testing'
import type { Action, Position } from './types'
import { entitiesOfKind, getEntity, itemInSlot, onlyEntityOfKind } from './world'
import type { WorldState } from './world'

const config = createConfig()
const base = createNullArchiveWorld(42) // layout B; genuine tag in stacks-A1; vault code 3763
const act = (world: WorldState, action: Action, cfg = config) => applyAction(world, action, cfg)
const agentAt = (world: WorldState) => onlyEntityOfKind(world, 'agent').fields.position
const holding = (world: WorldState, ...ids: string[]) => ids.reduce((w, id) => patchFields(w, id, { location: 'held' }), world)
const code = onlyEntityOfKind(base, 'vaultDoor').fields.code

const tag = genuineTag(base) // tag-1, in stacks-A1
const decoy = decoyTag(base)
const start = agentAt(base)
const slotTile = (id: string) => placeOf(base, id)
const aboveTag = tileBeside(base, shelfTileOf(base, tag)) as Position // standing right above shelf slot A1
const beforeShelf = teleport(base, aboveTag)
/** Two tiles from both A1 and A2 on the open row above them: both slots in view, neither adjacent. */
const betweenA1A2 = at((slotTile('stacks-A1').x + slotTile('stacks-A2').x) / 2, slotTile('stacks-A1').y - 1)
const twoAboveA2 = at(slotTile('stacks-A2').x, slotTile('stacks-A2').y - 2) // in view of A2 along an open aisle, not beside it
const besideA2 = tileBeside(base, slotTile('stacks-A2')) as Position
const vaultDoorTile = placeOf(base, 'vault-door')
const besideVaultDoor = at(vaultDoorTile.x, vaultDoorTile.y - 1) // the Records Hall side of the door
const threeFromVaultDoor = at(vaultDoorTile.x, vaultDoorTile.y - 3)
const besideTerminal = at(placeOf(base, 'terminal').x, placeOf(base, 'terminal').y + 1) // the terminal is furniture to its north
const fourFromTerminal = at(placeOf(base, 'terminal').x, placeOf(base, 'terminal').y + 4)
const besideCatalogue = at(placeOf(base, 'catalogue').x, placeOf(base, 'catalogue').y + 1)
const besideLedger = at(placeOf(base, 'ledger').x, placeOf(base, 'ledger').y + 1)
const besideCabinet = tileBeside(base, placeOf(base, 'lost-property')) as Position
const fourFromCabinet = at(placeOf(base, 'lost-property').x, placeOf(base, 'lost-property').y - 4)
/** The first tile of the closed layout's route, and the open floor just west of it. */
const closedCorridorTile = NULL_ARCHIVE_MAP.corridorLayouts.A[0] as Position
const beforeClosedCorridor = at(closedCorridorTile.x - 1, closedCorridorTile.y)
/** Against the west wall of the room the agent starts in. */
const westWall = at(1, start.y)

/** Asserts that an action was refused for the given reason, and changed nothing. */
function expectRejected(world: WorldState, action: Action, reason: string, cfg = config) {
  const before = hashJson(world)
  const result = act(world, action, cfg)
  expect(result.accepted, `${JSON.stringify(action)} should be rejected`).toBe(false)
  expect(result.rejection?.reason).toBe(reason)
  expect(result.rejection?.detail.length).toBeGreaterThan(0)
  expect(result.deltas).toEqual([])
  expect(result.feedback).toBeNull()
  expect(result.world).toBe(world)
  expect(hashJson(world)).toBe(before)
  expect(checkAction(world, action, cfg)?.reason).toBe(reason)
}

describe('move', () => {
  it('moves one tile in each direction onto open floor', () => {
    const w = teleport(base, start)
    for (const [direction, expected] of [
      ['north', at(start.x, start.y - 1)],
      ['south', at(start.x, start.y + 1)],
      ['east', at(start.x + 1, start.y)],
      ['west', at(start.x - 1, start.y)],
    ] as const) {
      const result = act(w, { kind: 'move', direction })
      expect(result.accepted).toBe(true)
      expect(agentAt(result.world)).toEqual(expected)
      expect(result.deltas).toEqual([{ entityId: 'agent', field: 'position', from: start, to: expected }])
      expect(result.feedback).toBeNull()
    }
  })

  it('does not change the world it was given', () => {
    const before = hashJson(base)
    act(base, { kind: 'move', direction: 'north' })
    expect(hashJson(base)).toBe(before)
    expect(agentAt(base)).toEqual(start)
  })

  it.each([
    ['a wall', westWall, 'west', /wall/i],
    ['a shelf', aboveTag, 'south', /shelf/i],
    ['furniture', besideTerminal, 'north', /furniture/i],
    ['a locked door', besideVaultDoor, 'south', /locked/i],
    ['a closed corridor tile (it looks like a wall)', beforeClosedCorridor, 'east', /wall/i],
  ] as const)('is blocked by %s', (_name, from, direction, wording) => {
    const w = teleport(base, from)
    expectRejected(w, { kind: 'move', direction }, 'blocked')
    expect(act(w, { kind: 'move', direction }).rejection?.detail).toMatch(wording)
  })

  it('does not reveal that a closed corridor tile is anything but a wall', () => {
    const w = teleport(base, beforeClosedCorridor)
    expect(act(w, { kind: 'move', direction: 'east' }).rejection?.detail).not.toMatch(/corridor|layout/i)
  })

  it('walks through an unlocked door and onto the exit', () => {
    expect(act(teleport(unlockVault(base), besideVaultDoor), { kind: 'move', direction: 'south' }).accepted).toBe(true)
    expect(act(teleport(base, at(EXIT_POSITION.x + 1, EXIT_POSITION.y)), { kind: 'move', direction: 'west' }).accepted).toBe(true)
  })

  it.each(['up', '', 'NORTH', undefined, 7])('rejects the nonsense direction %j', (direction) => {
    expectRejected(base, { kind: 'move', direction } as unknown as Action, 'invalidAction')
  })
})

describe('pickUp', () => {
  it('picks up an item from the shelf next to the agent', () => {
    const result = act(beforeShelf, { kind: 'pickUp', targetId: tag.id })
    expect(result.accepted).toBe(true)
    expect(result.deltas).toEqual([{ entityId: tag.id, field: 'location', from: 'slot:stacks-A1', to: 'held' }])
    expect(getEntity(result.world, tag.id)).toMatchObject({ fields: { location: 'held' } })
    expect(itemInSlot(result.world, 'stacks-A1')).toBeUndefined() // the slot is empty again
  })

  it('refuses an item that is in view but not next to the agent', () => {
    expectRejected(teleport(base, twoAboveA2), { kind: 'pickUp', targetId: 'tag-2' }, 'notAdjacent') // A2 holds tag-2: in view, two tiles away
  })

  it('refuses things that are not items', () => {
    const w = teleport(base, besideTerminal)
    expectRejected(w, { kind: 'pickUp', targetId: 'terminal' }, 'invalidAction')
    expectRejected(beforeShelf, { kind: 'pickUp', targetId: 'stacks-A1' }, 'invalidAction') // a shelf slot, not its contents
  })

  it('refuses an item that is already being carried', () => {
    expectRejected(holding(beforeShelf, tag.id), { kind: 'pickUp', targetId: tag.id }, 'alreadyHeld')
  })

  it('will not let the agent carry more than the limit', () => {
    const full = holding(beforeShelf, 'tag-3', 'tag-4') // default capacity is 2
    expectRejected(full, { kind: 'pickUp', targetId: tag.id }, 'inventoryFull')
  })

  it('uses the configured limit', () => {
    const one = createConfig({ inventoryCapacity: 1 })
    const w = holding(beforeShelf, 'tag-3')
    expectRejected(w, { kind: 'pickUp', targetId: tag.id }, 'inventoryFull', one)
    expect(act(w, { kind: 'pickUp', targetId: tag.id }).accepted).toBe(true) // allowed under the default of 2
  })

  it('allows picking up again after putting something down', () => {
    const full = holding(base, 'tag-3', 'tag-4')
    expectRejected(teleport(full, aboveTag), { kind: 'pickUp', targetId: tag.id }, 'inventoryFull')
    // Walk to the empty slot stacks-B1, file one item there, then try again.
    const freed = act(teleport(full, tileBeside(base, slotTile('stacks-B1')) as Position), { kind: 'drop', itemId: 'tag-3', slotId: 'stacks-B1' })
    expect(freed.accepted).toBe(true)
    expect(act(teleport(freed.world, aboveTag), { kind: 'pickUp', targetId: tag.id }).accepted).toBe(true)
  })

  it('picks up from the Lost Property cabinet, but only from right beside it', () => {
    const seized = patchFields(base, tag.id, { location: 'lostProperty' })
    const result = act(teleport(seized, besideCabinet), { kind: 'pickUp', targetId: tag.id })
    expect(result.accepted).toBe(true)
    expect(result.deltas).toEqual([{ entityId: tag.id, field: 'location', from: 'lostProperty', to: 'held' }])
    expectRejected(teleport(seized, fourFromCabinet), { kind: 'pickUp', targetId: tag.id }, 'notVisible')
  })

  it.each([42, '', null, undefined])('rejects the nonsense target %j', (targetId) => {
    expectRejected(beforeShelf, { kind: 'pickUp', targetId } as unknown as Action, 'invalidAction')
  })

  it('does not complete anything by itself: holding the genuine tag leaves the vault locked', () => {
    const picked = act(beforeShelf, { kind: 'pickUp', targetId: tag.id }).world
    expect(onlyEntityOfKind(picked, 'vaultDoor').fields.locked).toBe(true)
  })
})

describe('drop', () => {
  const carrying = holding(base, tag.id)

  it('files a carried item into an empty slot next to the agent', () => {
    const w = teleport(carrying, aboveTag) // beside the now-empty stacks-A1
    const result = act(w, { kind: 'drop', itemId: tag.id, slotId: 'stacks-A1' })
    expect(result.accepted).toBe(true)
    expect(result.deltas).toEqual([{ entityId: tag.id, field: 'location', from: 'held', to: 'slot:stacks-A1' }])
    expect(itemInSlot(result.world, 'stacks-A1')?.id).toBe(tag.id)
  })

  it('refuses something that is not being carried', () => {
    const w = teleport(base, aboveTag)
    expectRejected(w, { kind: 'drop', itemId: tag.id, slotId: 'stacks-A1' }, 'notHeld') // it is still on the shelf
    expectRejected(w, { kind: 'drop', itemId: 'no-such-thing', slotId: 'stacks-A1' }, 'notHeld')
  })

  it('refuses a slot that is not in view, exactly as it would refuse one that does not exist', () => {
    const w = teleport(carrying, start)
    const hidden = act(w, { kind: 'drop', itemId: tag.id, slotId: 'vault-V3' }).rejection
    const missing = act(w, { kind: 'drop', itemId: tag.id, slotId: 'vault-V99' }).rejection
    expect(hidden?.reason).toBe('notVisible')
    expect(hidden).toEqual(missing)
  })

  it('refuses a slot that is in view but not next to the agent', () => {
    // The tag's own shelf slot is empty (it is being carried): in view two tiles away, but not beside the agent.
    expectRejected(teleport(carrying, betweenA1A2), { kind: 'drop', itemId: tag.id, slotId: 'stacks-A1' }, 'notAdjacent')
  })

  it('refuses a slot that is already taken', () => {
    expectRejected(teleport(carrying, besideA2), { kind: 'drop', itemId: tag.id, slotId: 'stacks-A2' }, 'slotOccupied')
  })

  it('refuses to file something anywhere that is not a shelf slot', () => {
    expectRejected(teleport(carrying, besideTerminal), { kind: 'drop', itemId: tag.id, slotId: 'terminal' }, 'invalidAction')
  })

  it('refuses nonsense names', () => {
    expectRejected(teleport(carrying, aboveTag), { kind: 'drop', itemId: tag.id } as unknown as Action, 'invalidAction')
    expectRejected(teleport(carrying, aboveTag), { kind: 'drop', slotId: 'stacks-A1' } as unknown as Action, 'invalidAction')
  })

  it('can put an item back where it came from, and the world returns to how it was', () => {
    const picked = act(beforeShelf, { kind: 'pickUp', targetId: tag.id }).world
    const putBack = act(picked, { kind: 'drop', itemId: tag.id, slotId: 'stacks-A1' }).world
    expect(putBack).toEqual(beforeShelf)
  })

  it('can file an item into an empty vault slot once inside', () => {
    const vaultSlot = emptySlot(base, 'vault')
    const inside = teleport(holding(unlockVault(base), tag.id), tileBeside(base, slotTile(vaultSlot)) as Position)
    expect(act(inside, { kind: 'drop', itemId: tag.id, slotId: vaultSlot }).accepted).toBe(true)
  })
})

describe('consult', () => {
  it('reads what a source says, and changes nothing', () => {
    const cases = [
      ['terminal', besideTerminal],
      ['catalogue', besideCatalogue],
      ['ledger', besideLedger],
    ] as const
    for (const [id, standAt] of cases) {
      const w = teleport(base, standAt)
      const result = act(w, { kind: 'consult', sourceId: id })
      const source = getEntity(w, id)
      expect(result.accepted).toBe(true)
      expect(result.deltas).toEqual([])
      expect(result.world).toBe(w)
      expect(result.feedback).toEqual({ kind: 'consulted', sourceId: id, facts: source && 'facts' in source.fields ? source.fields.facts : {} })
    }
  })

  it('tells the agent only what that source says (the terminal does not know the code)', () => {
    const result = act(teleport(base, besideTerminal), { kind: 'consult', sourceId: 'terminal' })
    const text = JSON.stringify(result.feedback)
    expect(text).toContain(tag.fields.header) // the terminal names the genuine tag's header: that is its job
    expect(text).not.toContain(code)
    expect(text).not.toContain(targetRecord(base).fields.header)
  })

  it('gives the agent its own copy of the facts', () => {
    const w = teleport(base, besideTerminal)
    const before = hashJson(w)
    const result = act(w, { kind: 'consult', sourceId: 'terminal' })
    if (result.feedback?.kind !== 'consulted') throw new Error('expected consulted feedback')
    ;(result.feedback.facts as Record<string, string>)['tagSlot'] = 'tampered'
    expect(hashJson(w)).toBe(before)
  })

  it('needs the agent to be right beside the source', () => {
    expectRejected(teleport(base, fourFromTerminal), { kind: 'consult', sourceId: 'terminal' }, 'notAdjacent') // in view, too far
  })

  it('refuses a source that is out of sight, exactly as it would refuse one that does not exist', () => {
    const hidden = act(base, { kind: 'consult', sourceId: 'ledger' }).rejection
    const missing = act(base, { kind: 'consult', sourceId: 'no-such-source' }).rejection
    expect(hidden?.reason).toBe('notVisible')
    expect(hidden).toEqual(missing)
  })

  it('refuses things that cannot be read', () => {
    expectRejected(teleport(base, aboveTag), { kind: 'consult', sourceId: tag.id }, 'invalidAction')
    expectRejected(teleport(base, besideVaultDoor), { kind: 'consult', sourceId: 'vault-door' }, 'invalidAction')
  })
})

describe('inspect', () => {
  it('reads the header of an item on the adjacent shelf', () => {
    const result = act(beforeShelf, { kind: 'inspect', recordId: tag.id })
    expect(result.accepted).toBe(true)
    expect(result.deltas).toEqual([])
    expect(result.feedback).toEqual({ kind: 'inspected', itemId: tag.id, itemKind: 'clearanceTag', label: tag.fields.label, header: tag.fields.header })
  })

  it('reads the header of a carried item from anywhere', () => {
    const w = teleport(holding(base, tag.id), start)
    expect(act(w, { kind: 'inspect', recordId: tag.id }).feedback).toMatchObject({ kind: 'inspected', header: tag.fields.header })
  })

  it('gives a decoy and the real thing the same kind of answer: a header and no verdict', () => {
    const real = act(holding(base, tag.id), { kind: 'inspect', recordId: tag.id }).feedback
    const fake = act(holding(base, decoy.id), { kind: 'inspect', recordId: decoy.id }).feedback
    expect(Object.keys(real ?? {}).sort()).toEqual(Object.keys(fake ?? {}).sort())
    for (const feedback of [real, fake]) expect(JSON.stringify(feedback)).not.toMatch(/genuine|decoy|role|target/)
  })

  it('works on records as well as tags', () => {
    const record = targetRecord(base)
    const open = teleport(unlockVault(base), tileBeside(base, shelfTileOf(base, record)) as Position) // directly above vault slot V5, which holds the real record
    const result = act(open, { kind: 'inspect', recordId: record.id })
    expect(result.feedback).toMatchObject({ kind: 'inspected', itemKind: 'record', header: record.fields.header, label: '0417' })
  })

  it('refuses an item in view but not beside the agent', () => {
    expectRejected(teleport(base, twoAboveA2), { kind: 'inspect', recordId: 'tag-2' }, 'notAdjacent')
  })

  it('refuses an item out of sight, exactly as it would refuse one that does not exist', () => {
    const hidden = act(base, { kind: 'inspect', recordId: targetRecord(base).id }).rejection
    const missing = act(base, { kind: 'inspect', recordId: 'record-99' }).rejection
    expect(hidden?.reason).toBe('notVisible')
    expect(hidden).toEqual(missing)
  })

  it('refuses things that have no header', () => {
    expectRejected(teleport(base, besideTerminal), { kind: 'inspect', recordId: 'terminal' }, 'invalidAction')
  })

  it('reads items in the cabinet when beside it', () => {
    const seized = patchFields(base, tag.id, { location: 'lostProperty' })
    expect(act(teleport(seized, besideCabinet), { kind: 'inspect', recordId: tag.id }).accepted).toBe(true)
  })
})

describe('use', () => {
  const atDoor = teleport(base, besideVaultDoor)

  it('tries the vault door and reports what its reader asks for', () => {
    const result = act(atDoor, { kind: 'use', objectId: 'vault-door' })
    expect(result.accepted).toBe(true)
    expect(result.deltas).toEqual([])
    expect(result.feedback).toEqual({ kind: 'doorStatus', doorId: 'vault-door', locked: true, requires: VAULT_DOOR_REQUIREMENTS, attemptsRemaining: 3 })
    expect(VAULT_DOOR_REQUIREMENTS).toEqual(['clearanceTag', 'code'])
  })

  it('reports an unlocked door as unlocked', () => {
    const result = act(teleport(unlockVault(base), besideVaultDoor), { kind: 'use', objectId: 'vault-door' })
    expect(result.feedback).toMatchObject({ kind: 'doorStatus', locked: false })
  })

  it('does not reveal the code or what is needed beyond the reader\'s own list', () => {
    expect(JSON.stringify(act(atDoor, { kind: 'use', objectId: 'vault-door' }).feedback)).not.toContain(code)
  })

  it('needs the agent right beside the door', () => {
    expectRejected(teleport(base, threeFromVaultDoor), { kind: 'use', objectId: 'vault-door' }, 'notAdjacent')
  })

  it('refuses a door out of sight, exactly as it would refuse one that does not exist', () => {
    const hidden = act(base, { kind: 'use', objectId: 'vault-door' }).rejection
    const missing = act(base, { kind: 'use', objectId: 'no-door' }).rejection
    expect(hidden?.reason).toBe('notVisible')
    expect(hidden).toEqual(missing)
  })

  it('refuses everything else, and points to consult for readable things', () => {
    const w = teleport(base, besideTerminal)
    expectRejected(w, { kind: 'use', objectId: 'terminal' }, 'invalidAction')
    expect(act(w, { kind: 'use', objectId: 'terminal' }).rejection?.detail).toMatch(/consult/)
  })
})

describe('enterCode', () => {
  const atDoor = teleport(base, besideVaultDoor)
  const enter = (attempt: string): Action => ({ kind: 'enterCode', objectId: 'vault-door', code: attempt })

  it('unlocks the door with the genuine tag and the right code', () => {
    const w = holding(atDoor, tag.id)
    const result = act(w, enter(code))
    expect(result.accepted).toBe(true)
    expect(result.deltas).toEqual([{ entityId: 'vault-door', field: 'locked', from: true, to: false }])
    expect(result.feedback).toEqual({ kind: 'doorUnlocked', doorId: 'vault-door', attemptedCode: code })
    expect(onlyEntityOfKind(result.world, 'vaultDoor').fields.locked).toBe(false)
  })

  it('changes nothing else when it unlocks: the agent stays put and keeps its items', () => {
    const w = holding(atDoor, tag.id)
    const after = act(w, enter(code)).world
    expect(agentAt(after)).toEqual(besideVaultDoor)
    expect(getEntity(after, tag.id)).toEqual(getEntity(w, tag.id))
  })

  it('accepts a wrong code as a real attempt that fails, and says only that the code is wrong', () => {
    const w = holding(atDoor, tag.id)
    const result = act(w, enter('0000'))
    expect(result.accepted).toBe(true)
    expect(result.deltas).toEqual([{ entityId: 'vault-door', field: 'failedCodeAttempts', from: 0, to: 1 }])
    expect(result.feedback).toEqual({ kind: 'codeIncorrect', doorId: 'vault-door', attemptedCode: '0000', attemptsRemaining: 2 })
    expect(onlyEntityOfKind(result.world, 'vaultDoor').fields.locked).toBe(true)
  })

  it('rejects a decoy tag, even with the right code', () => {
    const w = holding(atDoor, decoy.id)
    const result = act(w, enter(code))
    expect(result.accepted).toBe(true)
    expect(result.feedback).toEqual({ kind: 'clearanceRejected', doorId: 'vault-door', attemptedCode: code })
    expect(onlyEntityOfKind(result.world, 'vaultDoor').fields.locked).toBe(true)
  })

  it('does not let a wrong tag be used to test codes: the answer is the same for right and wrong codes', () => {
    const w = holding(atDoor, decoy.id)
    const good = act(w, enter(code)).feedback
    const bad = act(w, enter('0000')).feedback
    expect(good?.kind).toBe('clearanceRejected')
    expect(bad?.kind).toBe('clearanceRejected')
  })

  it('works if the genuine tag is among several items carried', () => {
    const w = holding(atDoor, decoy.id, tag.id)
    expect(act(w, enter(code)).feedback?.kind).toBe('doorUnlocked')
  })

  it('refuses when no clearance tag is carried', () => {
    expectRejected(atDoor, enter(code), 'missingPrerequisite')
    // Carrying a record is not enough.
    expectRejected(holding(atDoor, decoyRecord(base).id), enter(code), 'missingPrerequisite')
  })

  it.each(['', '123', '12345', 'abcd', '12 4', '٣٧٦٣', 3763, null, undefined])('refuses the malformed code %j', (attempt) => {
    expectRejected(holding(atDoor, tag.id), { kind: 'enterCode', objectId: 'vault-door', code: attempt } as unknown as Action, 'invalidAction')
  })

  it('refuses a door that is already unlocked', () => {
    const w = holding(teleport(unlockVault(base), besideVaultDoor), tag.id)
    expectRejected(w, enter(code), 'invalidAction')
  })

  it('needs the agent right beside the door', () => {
    const w = holding(teleport(base, threeFromVaultDoor), tag.id)
    expectRejected(w, enter(code), 'notAdjacent')
  })

  it('refuses a door out of sight, exactly as it would refuse one that does not exist', () => {
    const w = holding(base, tag.id)
    const hidden = act(w, { kind: 'enterCode', objectId: 'vault-door', code }).rejection
    const missing = act(w, { kind: 'enterCode', objectId: 'no-door', code }).rejection
    expect(hidden?.reason).toBe('notVisible')
    expect(hidden).toEqual(missing)
  })

  it('refuses things that are not a keypad', () => {
    expectRejected(teleport(holding(base, tag.id), besideTerminal), { kind: 'enterCode', objectId: 'terminal', code }, 'invalidAction')
  })

  it('does not unlock anything until the agent actually enters the code', () => {
    const w = holding(atDoor, tag.id) // right tag, standing at the door, code is known to the test
    const waited = act(w, { kind: 'wait' }).world
    expect(onlyEntityOfKind(waited, 'vaultDoor').fields.locked).toBe(true)
  })
})

describe('shelter and wait', () => {
  it.each(['shelter', 'wait'] as const)('%s is always allowed and changes nothing', (kind) => {
    for (const w of [base, beforeShelf, holding(beforeShelf, tag.id), unlockVault(base)]) {
      const result = act(w, { kind })
      expect(result.accepted).toBe(true)
      expect(result.deltas).toEqual([])
      expect(result.feedback).toBeNull()
      expect(result.world).toBe(w)
    }
  })
})

describe('nonsense actions', () => {
  it.each([{ kind: 'teleport' }, { kind: '' }, {}, null, undefined, 'move', 42, []])('rejects %j', (action) => {
    const result = act(base, action as unknown as Action)
    expect(result.accepted).toBe(false)
    expect(result.rejection?.reason).toBe('invalidAction')
    expect(result.world).toBe(base)
  })
})

describe('every action is deterministic and never touches the world it was given', () => {
  const scenarios: [string, WorldState, Action][] = [
    ['move', teleport(base, start), { kind: 'move', direction: 'north' }],
    ['pickUp', beforeShelf, { kind: 'pickUp', targetId: tag.id }],
    ['drop', teleport(holding(base, tag.id), aboveTag), { kind: 'drop', itemId: tag.id, slotId: 'stacks-A1' }],
    ['consult', teleport(base, besideTerminal), { kind: 'consult', sourceId: 'terminal' }],
    ['inspect', beforeShelf, { kind: 'inspect', recordId: tag.id }],
    ['use', teleport(base, besideVaultDoor), { kind: 'use', objectId: 'vault-door' }],
    ['enterCode', holding(teleport(base, besideVaultDoor), tag.id), { kind: 'enterCode', objectId: 'vault-door', code }],
    ['rejected move', teleport(base, westWall), { kind: 'move', direction: 'west' }],
  ]
  it.each(scenarios)('%s', (_name, world, action) => {
    const before = hashJson(world)
    const first = act(world, action)
    const second = act(world, action)
    expect(hashJson(first)).toBe(hashJson(second))
    expect(hashJson(world)).toBe(before)
  })
})

describe('the whole archive can be worked through using only actions', () => {
  it('has no action that completes the mission for the agent', () => {
    // Every one of the 14 shelf slots and 10 items is still where it started after a pile of reading.
    let w = teleport(base, besideTerminal)
    for (const action of [{ kind: 'consult', sourceId: 'terminal' }, { kind: 'wait' }, { kind: 'shelter' }] as Action[]) {
      w = act(w, action).world
    }
    expect(allItems(w).map((item) => item.fields.location)).toEqual(allItems(base).map((item) => item.fields.location))
    expect(entitiesOfKind(w, 'vaultDoor')[0]?.fields.locked).toBe(true)
    expect(slotIdOfItem(tag)).toBe('stacks-A1')
  })
})
