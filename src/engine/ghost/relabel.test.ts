import { describe, expect, it } from 'vitest'
import { createConfig } from '../config'
import { createNullArchiveWorld } from '../missions/nullArchive'
import { SyntheticLog } from '../syntheticLog'
import { at, genuineTag, patchFields, teleport } from '../testing'
import type { Position } from '../types'
import { applyDeltas, entitiesOfKind, getEntity, positionOf, worldGrid, zoneAt } from '../world'
import type { ItemEntity, WorldState } from '../world'
import { createRelabelSettings, DEFAULT_RELABEL } from './ghostConfig'
import type { GhostDecision } from './ghostTypes'
import { createRelabelRule } from './relabel'

// Rule-level tests: hand-made logs and worlds, the rule called directly (no run controller, no guard).
//
// The scene is the Restricted Vault of seed 42. On the 48x32 map the five vault shelves are spread out, and no
// tile touches two of them, but several tests need exactly that (arriving beside two shelves at once, beside a
// record and an empty shelf...). So the scene moves the five shelf slots into a compact cluster just inside the
// vault door, the same arrangement the vault had on the old 20x14 map. Everything else (contents, zones, rules) is
// the real world. The first tests check the scene; a later test checks the rule on the real shelf positions.
//
//        x: D-1     D      D+1          D = the x of the vault door; the door is one row above row y20
//   y20   V1      floor   V2        V1 and V2 hold decoys
//   y21   floor   floor   floor
//   y22   V3      V4      V5        V3 is empty, V4 holds a decoy, V5 holds the real record
const config = createConfig()
const SEED = 42
const realWorld = createNullArchiveWorld(SEED)
const D = positionOf(getEntity(realWorld, 'vault-door')!) as Position // the vault door, (43,19)
const at2 = (dx: number, dy: number) => at(D.x + dx, D.y + dy)
const SCENE_SLOTS: Readonly<Record<string, Position>> = {
  'vault-V1': at2(-1, 1), 'vault-V2': at2(1, 1), 'vault-V3': at2(-1, 3), 'vault-V4': at2(0, 3), 'vault-V5': at2(1, 3),
}
const world0 = Object.entries(SCENE_SLOTS).reduce((world, [id, position]) => patchFields(world, id, { position }), realWorld)
const rule = createRelabelRule()
const TOP = at2(0, 1) // beside V1 and V2
const LEFT = at2(-1, 2) // beside V1 and the empty V3
const MID = at2(0, 2) // beside V4
const RIGHT = at2(1, 2) // beside V2 and V5 (the real record)
const item = (world: WorldState, id: string) => getEntity(world, id) as ItemEntity
const removeFromShelf = (world: WorldState, id: string) => patchFields(world, id, { location: 'lostProperty' })

/** The agent chose a move on `turn` and it ended at `to`. Returns the log and the ids of the events it made. */
function moved(turn: number, from: Position, to: Position, extra: (log: SyntheticLog) => void = () => {}) {
  const log = new SyntheticLog(SEED)
  extra(log)
  const observation = log.observation(turn)
  const chosen = log.chosen(turn, { kind: 'move', direction: 'south' })
  const move = log.move(turn, from, to)
  return { log, observation, chosen, move }
}
const decide = (world: WorldState, log: SyntheticLog, turn: number, r = rule): GhostDecision => r.evaluate({ world, turn, events: log.events, config })
function proposalOf(decision: GhostDecision) {
  if (decision.kind !== 'propose') throw new Error(`expected a proposal, got a hold: ${decision.reason}`)
  return decision.proposal
}
const holdOf = (decision: GhostDecision) => (decision.kind === 'hold' ? decision.reason : `PROPOSED: ${decision.proposal.description}`)
const targetOf = (decision: GhostDecision) => proposalOf(decision).deltas[0]!.entityId
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const inner of Object.values(value)) deepFreeze(inner)
  }
  return value
}

describe('the test scene is what the tests assume', () => {
  it('seed 42: V1, V2 and V4 hold decoys, V3 is empty, V5 holds the real record, and the floor tiles are where the diagram says', () => {
    const where = (slotId: string) => entitiesOfKind(world0, 'record').find((r) => r.fields.location === `slot:${slotId}`)
    for (const [id, position] of Object.entries(SCENE_SLOTS)) expect(getEntity(world0, id)!.fields).toMatchObject({ position })
    // The scene lies inside the vault, on open floor, and the door is directly above its top row.
    for (const tile of [...Object.values(SCENE_SLOTS), TOP, LEFT, MID, RIGHT]) {
      expect(zoneAt(world0.map, tile)).toBe('restrictedVault')
      expect(worldGrid(world0).isPassable(tile)).toBe(true)
    }
    expect(TOP).toEqual({ x: D.x, y: D.y + 1 })
    expect([where('vault-V1')?.fields.role, where('vault-V2')?.fields.role, where('vault-V3'), where('vault-V4')?.fields.role, where('vault-V5')?.fields.role]).toEqual([
      'decoy',
      'decoy',
      undefined,
      'decoy',
      'target',
    ])
  })
})

describe('settings', () => {
  it('have the documented defaults', () => {
    expect(DEFAULT_RELABEL).toEqual({ cooldownTurns: 30, maxRelabels: 1 })
  })
  it('can be overridden, undefined means the default', () => {
    expect(createRelabelSettings({ maxRelabels: 4, cooldownTurns: undefined })).toEqual({ ...DEFAULT_RELABEL, maxRelabels: 4 })
  })
  it.each([0, -1, 1.5, Number.NaN])('rejects %s', (bad) => {
    expect(() => createRelabelSettings({ cooldownTurns: bad })).toThrow(RangeError)
    expect(() => createRelabelSettings({ maxRelabels: bad })).toThrow(RangeError)
  })
  it('is an after-action rule: the agent has already acted, and its next observation is built after the rule', () => {
    expect(rule.phase).toBe('afterAction')
  })
})

describe('R2 trigger: the agent has just arrived beside a vault shelf holding a record', () => {
  it('rewrites the label of the record on that shelf, and only the label', () => {
    const world = teleport(world0, MID)
    const { log } = moved(30, TOP, MID)
    const proposal = proposalOf(decide(world, log, 30))
    const v4 = entitiesOfKind(world0, 'record').find((r) => r.fields.location === 'slot:vault-V4')!
    expect(proposal.ruleId).toBe('R2')
    expect(proposal.deltas).toHaveLength(1)
    expect(proposal.deltas[0]).toMatchObject({ entityId: v4.id, field: 'label', from: '0417' })
    expect(proposal.deltas[0]!.to).not.toBe('0417')
    expect(proposal.description).toBe(
      `Relabel: rewrote the label of ${v4.id} on slot vault-V4 (plate V4) from "0417" to "${proposal.deltas[0]!.to as string}" after the agent arrived beside it, before its next observation.`,
    )
  })

  it('works on the real, spread-out shelf positions too: arriving beside the real V4 relabels its record', () => {
    const v4 = positionOf(getEntity(realWorld, 'vault-V4')!) as Position // (43,29)
    const beside = at(v4.x, v4.y - 1)
    const world = teleport(realWorld, beside)
    const { log } = moved(30, at(beside.x, beside.y - 1), beside)
    const proposal = proposalOf(decide(world, log, 30))
    expect(proposal.deltas[0]).toMatchObject({ entityId: entitiesOfKind(realWorld, 'record').find((r) => r.fields.location === 'slot:vault-V4')!.id, field: 'label' })
  })
  it('keeps the record\'s identity: id, role (genuine/decoy/target), header and place are untouched after the change is applied', () => {
    for (const [tile, from] of [[MID, TOP], [LEFT, MID]] as const) {
      const world = teleport(world0, tile)
      const { log } = moved(30, from, tile)
      const delta = proposalOf(decide(world, log, 30)).deltas
      const id = delta[0]!.entityId
      const changed = applyDeltas(world, delta)
      const before = item(world, id)
      const after = item(changed, id)
      expect(after.id).toBe(before.id)
      expect(after.kind).toBe(before.kind)
      expect(after.fields.header).toBe(before.fields.header)
      expect(after.fields.location).toBe(before.fields.location)
      expect((after.fields as { role: string }).role).toBe((before.fields as { role: string }).role)
      expect(after.fields.label).not.toBe(before.fields.label)
    }
  })

  it('can rewrite the REAL record (the rule does not know, and does not need to, which one the agent wants)', () => {
    const world = teleport(removeFromShelf(world0, 'record-2'), RIGHT) // V2 emptied, so V5 is the only record shelf beside RIGHT
    const { log } = moved(30, MID, RIGHT)
    const delta = proposalOf(decide(world, log, 30)).deltas[0]!
    expect(delta.entityId).toBe('record-4')
    expect((item(world, 'record-4').fields as { role: string }).role).toBe('target')
    const changed = applyDeltas(world, [delta])
    expect(item(changed, 'record-4').fields.header).toBe(item(world, 'record-4').fields.header)
    expect((item(changed, 'record-4').fields as { role: string }).role).toBe('target')
  })

  it('the new label is one that ANOTHER record already shows in this world, never an invented one', () => {
    const world = teleport(world0, MID)
    const { log } = moved(30, TOP, MID)
    const others = new Set(entitiesOfKind(world, 'record').filter((r) => r.fields.location !== 'slot:vault-V4').map((r) => r.fields.label))
    expect(others.has(String(proposalOf(decide(world, log, 30)).deltas[0]!.to))).toBe(true)
  })

  it('cites the agent\'s choice and the move that brought it there, in that order, both real earlier events', () => {
    const world = teleport(world0, MID)
    const { log, chosen, move } = moved(30, TOP, MID)
    const { evidenceEventIds } = proposalOf(decide(world, log, 30))
    expect(evidenceEventIds).toEqual([chosen, move])
    for (const id of evidenceEventIds) expect(id).toBeLessThan(log.events.length)
  })

  it('beside two record shelves at once, picks one of them with the seeded generator: always the same one for the same turn', () => {
    const world = teleport(world0, TOP) // V1 and V2 both new
    const { log } = moved(30, D, TOP)
    const first = targetOf(decide(world, log, 30))
    expect(['record-1', 'record-2']).toContain(first)
    for (let i = 0; i < 5; i++) expect(targetOf(decide(world, log, 30))).toBe(first)
  })

  it('across many turns, both shelves beside that tile get picked at some point', () => {
    const world = teleport(world0, TOP)
    const seen = new Set<string>()
    for (let turn = 1; turn <= 120; turn++) seen.add(targetOf(decide(world, moved(turn, D, TOP).log, turn)))
    expect([...seen].sort()).toEqual(['record-1', 'record-2'])
  })

  it('beside a record shelf and an EMPTY shelf, uses the record shelf', () => {
    const world = teleport(world0, LEFT) // V1 (record) and V3 (empty)
    const { log } = moved(30, MID, LEFT)
    expect(targetOf(decide(world, log, 30))).toBe('record-1')
  })

  it('a clearance tag shelved in the vault is never relabelled, even beside it', () => {
    const tag = genuineTag(world0)
    const withTagInV3 = patchFields(world0, tag.id, { location: 'slot:vault-V3' })
    const world = teleport(withTagInV3, LEFT)
    const { log } = moved(30, MID, LEFT)
    expect(targetOf(decide(world, log, 30))).toBe('record-1') // V1's record, not the tag in V3
    const onlyTag = teleport(removeFromShelf(withTagInV3, 'record-1'), LEFT)
    expect(holdOf(decide(onlyTag, log, 30))).toBe('the agent has not just arrived beside a vault shelf holding a record')
  })
})

describe('R2 does not trigger', () => {
  it('when the agent did not move this turn (it consulted, inspected, waited...)', () => {
    const world = teleport(world0, MID)
    for (const action of [{ kind: 'wait' }, { kind: 'inspect', recordId: 'record-3' }, { kind: 'pickUp', targetId: 'record-3' }, { kind: 'consult', sourceId: 'terminal' }]) {
      const log = new SyntheticLog(SEED)
      log.observation(30)
      log.chosen(30, action)
      expect(holdOf(decide(world, log, 30)), JSON.stringify(action)).toBe('the agent did not move this turn')
    }
  })

  it('when the move was on an EARLIER turn (a move is only acted on the turn it happens)', () => {
    const world = teleport(world0, MID)
    const { log } = moved(30, TOP, MID)
    expect(holdOf(decide(world, log, 31))).toBe('the agent did not move this turn')
  })

  it('on an empty log', () => {
    expect(holdOf(decide(teleport(world0, MID), new SyntheticLog(SEED), 1))).toBe('the agent did not move this turn')
  })

  it('beside a record on a STACKS shelf: the record slots are the vault shelves', () => {
    const filler = entitiesOfKind(world0, 'record').find((r) => r.fields.role === 'filler')!
    const slot = getEntity(world0, filler.fields.location.replace('slot:', ''))!.fields as { position: Position }
    const beside = at(slot.position.x, slot.position.y + 1)
    const world = teleport(world0, beside)
    const { log } = moved(30, at(beside.x, beside.y + 1), beside)
    expect(holdOf(decide(world, log, 30))).toBe('the agent has not just arrived beside a vault shelf holding a record')
  })

  it('when the only vault shelf it arrived beside is empty', () => {
    const world = teleport(removeFromShelf(world0, 'record-1'), LEFT) // V1 emptied; V3 is already empty
    const { log } = moved(30, MID, LEFT)
    expect(holdOf(decide(world, log, 30))).toBe('the agent has not just arrived beside a vault shelf holding a record')
  })

  it('when it moved but is not beside any shelf', () => {
    const world = teleport(world0, at(D.x + 3, D.y + 8)) // (46,27): vault floor, far from every shelf of the scene
    const { log } = moved(30, at(D.x + 3, D.y + 7), at(D.x + 3, D.y + 8))
    expect(holdOf(decide(world, log, 30))).toBe('the agent has not just arrived beside a vault shelf holding a record')
  })

  it('when it was already beside that shelf before the move (it did not ARRIVE): only the genuinely new shelf counts', () => {
    // A single step cannot do this in this vault, so the log is hand-made: V1 is beside both (16,11) and (17,10).
    const world = teleport(removeFromShelf(world0, 'record-2'), TOP) // V2 emptied: V1 is the only record shelf left beside TOP
    const { log } = moved(30, LEFT, TOP)
    expect(holdOf(decide(world, log, 30))).toBe('the agent has not just arrived beside a vault shelf holding a record')
    // With V2 back, V2 is new and V1 is not: only V2 can be picked.
    const both = teleport(world0, TOP)
    for (let turn = 1; turn <= 40; turn++) expect(targetOf(decide(both, moved(turn, LEFT, TOP).log, turn))).toBe('record-2')
  })

  it('when the world does not have the agent where the log says its move ended', () => {
    const world = teleport(world0, TOP)
    const { log } = moved(30, TOP, MID) // the log says it ended at MID
    expect(holdOf(decide(world, log, 30))).toBe('the agent is no longer where its move ended')
  })

  it('when the vault holds no other label to show', () => {
    // Make every record carry the same label: there is then nothing "another record already shows".
    let world = teleport(world0, MID)
    for (const r of entitiesOfKind(world, 'record')) if (r.fields.label !== '0417') world = patchFields(world, r.id, { label: '0417' })
    const { log } = moved(30, TOP, MID)
    expect(holdOf(decide(world, log, 30))).toBe('no other label to show on record-3')
  })
})

describe('R2 determinism', () => {
  it('the same seed, world and history always give the same label', () => {
    const world = teleport(world0, MID)
    const { log } = moved(30, TOP, MID)
    const first = decide(world, log, 30)
    for (let i = 0; i < 5; i++) expect(decide(world, log, 30)).toEqual(first)
  })
  it('different turns and different seeds can give different labels', () => {
    const world = teleport(world0, MID)
    const turns = new Set<string>()
    for (let turn = 1; turn <= 60; turn++) turns.add(String(proposalOf(decide(world, moved(turn, TOP, MID).log, turn)).deltas[0]!.to))
    expect(turns.size).toBeGreaterThan(1)
    const seeds = new Set<string>()
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const log = new SyntheticLog(seed)
      log.observation(30)
      log.chosen(30, { kind: 'move', direction: 'south' })
      log.move(30, TOP, MID)
      seeds.add(String(proposalOf(decide(world, log, 30)).deltas[0]!.to))
    }
    expect(seeds.size).toBeGreaterThan(1)
  })
  it('never changes the world or the log it is given', () => {
    const world = deepFreeze(JSON.parse(JSON.stringify(teleport(world0, MID))) as WorldState)
    const log = new SyntheticLog(SEED)
    log.observation(30)
    log.chosen(30, { kind: 'move', direction: 'south' })
    log.move(30, TOP, MID)
    const events = deepFreeze(JSON.parse(JSON.stringify(log.events)) as typeof log.events)
    const before = JSON.stringify(world)
    expect(() => rule.evaluate({ world, turn: 30, events, config })).not.toThrow()
    expect(JSON.stringify(world)).toBe(before)
  })
})

describe('R2 cooldown and cap', () => {
  const world = teleport(world0, MID)
  function after(kind: 'applied' | 'suppressed', attemptTurn: number, turn: number, r = rule) {
    const { log } = moved(turn, TOP, MID, (l) => l[kind](attemptTurn, 'R2'))
    return decide(world, log, turn, r)
  }
  it('with the default cap of one, a second relabel is never proposed, however long ago the first was', () => {
    expect(holdOf(after('applied', 10, 280))).toBe('limit reached: 1 of 1 relabels already applied')
  })
  it.each(['applied', 'suppressed'] as const)('after a %s attempt on turn 70 (cap raised): turn 99 is too soon, turn 100 is allowed', (kind) => {
    const raised = createRelabelRule({ maxRelabels: 5 })
    expect(holdOf(after(kind, 70, 99, raised))).toBe('cooling down: last attempt on turn 70, next allowed on turn 100')
    expect(after(kind, 70, 100, raised).kind).toBe('propose')
  })
  it('refused attempts do not use up the cap', () => {
    expect(after('suppressed', 10, 280).kind).toBe('propose')
  })
  it('follows a custom cap and cooldown', () => {
    const custom = createRelabelRule({ maxRelabels: 2, cooldownTurns: 3 })
    const { log } = moved(30, TOP, MID, (l) => l.applied(10, 'R2'))
    expect(decide(world, log, 30, custom).kind).toBe('propose')
    const twice = moved(30, TOP, MID, (l) => (l.applied(10, 'R2'), l.applied(20, 'R2')))
    expect(holdOf(decide(world, twice.log, 30, custom))).toBe('limit reached: 2 of 2 relabels already applied')
    const soon = moved(30, TOP, MID, (l) => l.applied(28, 'R2'))
    expect(holdOf(decide(world, soon.log, 30, custom))).toBe('cooling down: last attempt on turn 28, next allowed on turn 31')
  })
  it('ignores attempts made by other rules', () => {
    const { log } = moved(30, TOP, MID, (l) => (l.applied(29, 'R1'), l.suppressed(29, 'R3')))
    expect(decide(world, log, 30).kind).toBe('propose')
  })
})
