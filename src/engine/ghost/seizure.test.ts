import { describe, expect, it } from 'vitest'
import { createConfig } from '../config'
import { createNullArchiveWorld } from '../missions/nullArchive'
import { observe } from '../observation'
import { SEIZURE_RULE_ID } from '../runner'
import { SyntheticLog } from '../syntheticLog'
import { at, decoyRecord, decoyTag, genuineTag, patchFields, targetRecord, teleport, tileBeside } from '../testing'
import type { EventId, Position } from '../types'
import { applyDeltas, entitiesOfKind, getEntity, onlyEntityOfKind } from '../world'
import type { ItemEntity, WorldState } from '../world'
import { createSeizureSettings, DEFAULT_SEIZURE } from './ghostConfig'
import type { GhostDecision } from './ghostTypes'
import { createSeizureRule, holdingStart, ITEM_SEIZURE_RULE_ID, shelterRun } from './seizure'

// Rule-level tests: hand-made logs and worlds, the rule called directly (no run controller, no guard).
const config = createConfig()
const SEED = 42
const world0 = createNullArchiveWorld(SEED)
const tag = genuineTag(world0)
const record = targetRecord(world0)
const rule = createSeizureRule()

const hold = (world: WorldState, id: string) => patchFields(world, id, { location: 'held' })
// A floor tile inside the Stacks (18,12), and the exit (32,30) with the tile one step north of it.
const STACKS_FLOOR = at(18, 12)
const EXIT = at(32, 30)
const BESIDE_EXIT = at(EXIT.x, EXIT.y - 1)
/** The agent standing in the Stacks, carrying the given items. */
const carrying = (...ids: string[]): WorldState => ids.reduce((world, id) => hold(world, id), teleport(world0, STACKS_FLOOR))
const decide = (world: WorldState, log: SyntheticLog, turn: number, r = rule): GhostDecision => r.evaluate({ world, turn, events: log.events, config })
function proposalOf(decision: GhostDecision) {
  if (decision.kind !== 'propose') throw new Error(`expected a proposal, got a hold: ${decision.reason}`)
  return decision.proposal
}
const holdOf = (decision: GhostDecision) => (decision.kind === 'hold' ? decision.reason : `PROPOSED: ${decision.proposal.description}`)
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const inner of Object.values(value)) deepFreeze(inner)
  }
  return value
}

/** Writes the events a pickup/drop/seizure leaves: the item's location changing. Returns the event id. */
function relocate(log: SyntheticLog, turn: number, itemId: string, from: string, to: string): EventId {
  return log.add({ type: 'StateChanged', turn, causeEventId: 0, changes: [{ entityId: itemId, field: 'location', from, to }] })
}
const pickUp = (log: SyntheticLog, turn: number, itemId: string, from = 'slot:stacks-A1') => relocate(log, turn, itemId, from, 'held')
const drop = (log: SyntheticLog, turn: number, itemId: string, to = 'slot:stacks-A1') => relocate(log, turn, itemId, 'held', to)
/** The agent's chosen actions on turns first..last, all of one kind. Returns the event ids. */
function choose(log: SyntheticLog, first: number, last: number, kind: string): EventId[] {
  const ids: EventId[] = []
  for (let turn = first; turn <= last; turn++) ids.push(log.chosen(turn, { kind }))
  return ids
}

describe('settings', () => {
  it('have the documented defaults', () => {
    expect(DEFAULT_SEIZURE).toEqual({ shelterTurns: 5, holdTurns: 90, cooldownTurns: 200, maxSeizures: 3 })
  })
  it('can be overridden, undefined means the default', () => {
    expect(createSeizureSettings({ maxSeizures: 3, holdTurns: undefined })).toEqual({ ...DEFAULT_SEIZURE, maxSeizures: 3 })
  })
  it.each([0, -2, 1.5, Number.NaN])('rejects %s', (bad) => {
    for (const key of ['shelterTurns', 'holdTurns', 'cooldownTurns', 'maxSeizures'] as const) expect(() => createSeizureSettings({ [key]: bad })).toThrow(RangeError)
  })
  it('the default cap is the default seizure failure threshold of the run, so the third-seizure failure is reachable', () => {
    expect(DEFAULT_SEIZURE.maxSeizures).toBe(createConfig().seizureThreshold)
    expect(createConfig().seizureThreshold).toBe(3)
  })
  it('is an after-action rule', () => {
    expect(rule.phase).toBe('afterAction')
  })
  it('uses the rule ID the run controller counts toward the failure threshold (they must never drift apart)', () => {
    expect(ITEM_SEIZURE_RULE_ID).toBe(SEIZURE_RULE_ID)
    expect(rule.id).toBe(SEIZURE_RULE_ID)
  })
})

describe('counting shelter actions in a row', () => {
  it('counts the shelter actions ending at this turn, and gives their event ids oldest first', () => {
    const log = new SyntheticLog(SEED)
    const ids = choose(log, 10, 14, 'shelter')
    expect(shelterRun(log.events, 14)).toEqual({ length: 5, eventIds: ids })
  })
  it('any other action ends the run: the count starts again from zero', () => {
    const log = new SyntheticLog(SEED)
    choose(log, 1, 4, 'shelter')
    log.chosen(5, { kind: 'wait' })
    const after = choose(log, 6, 7, 'shelter')
    expect(shelterRun(log.events, 7)).toEqual({ length: 2, eventIds: after })
  })
  it.each([
    ['a move', { kind: 'move', direction: 'north' }],
    ['a wait', { kind: 'wait' }],
    ['a pickup', { kind: 'pickUp', targetId: 'tag-1' }],
    ['an inspect', { kind: 'inspect', recordId: 'tag-1' }],
    ['a consult', { kind: 'consult', sourceId: 'terminal' }],
    ['something unreadable', { kind: 'unreadable' }],
  ])('%s in the middle resets it', (_name, action) => {
    const log = new SyntheticLog(SEED)
    choose(log, 1, 4, 'shelter')
    log.chosen(5, action)
    expect(shelterRun(log.events, 5).length).toBe(0)
    choose(log, 6, 9, 'shelter')
    expect(shelterRun(log.events, 9).length).toBe(4) // four since the break, not nine
  })
  it('an action the engine REFUSED still counts as a different action: it ends the run', () => {
    const log = new SyntheticLog(SEED)
    choose(log, 1, 4, 'shelter')
    const chosen = log.chosen(5, { kind: 'pickUp', targetId: 'nothing' })
    log.add({ type: 'ActionRejected', turn: 5, chosenEventId: chosen, reason: 'notVisible' })
    expect(shelterRun(log.events, 5).length).toBe(0)
  })
  it('is zero if the newest choice is not from this turn, however many shelters came before', () => {
    const log = new SyntheticLog(SEED)
    choose(log, 1, 8, 'shelter')
    expect(shelterRun(log.events, 9)).toEqual({ length: 0, eventIds: [] })
  })
  it('an empty log has no run', () => {
    expect(shelterRun(new SyntheticLog(SEED).events, 1).length).toBe(0)
  })
})

describe('R5 trigger A: sheltering', () => {
  it('takes a held key item on the fifth shelter in a row', () => {
    const log = new SyntheticLog(SEED)
    const ids = choose(log, 20, 24, 'shelter')
    const proposal = proposalOf(decide(carrying(tag.id), log, 24))
    expect(proposal.ruleId).toBe('R5')
    expect(proposal.deltas).toEqual([{ entityId: tag.id, field: 'location', from: 'held', to: 'lostProperty' }])
    expect(proposal.evidenceEventIds).toEqual(ids)
    expect(proposal.description).toMatch(/^Seizure \(sheltering\): took tag-1 \(the genuine clearance tag\) out of the agent's hands and put it in Lost Property \(lost-property at \(19,25\)\)\. The agent had sheltered 5 turns in a row/)
  })
  it('the evidence is the shelter choices AND the event in which the agent picked the seized item up', () => {
    const log = new SyntheticLog(SEED)
    const picked = pickUp(log, 12, tag.id)
    const shelters = choose(log, 20, 24, 'shelter')
    expect(proposalOf(decide(carrying(tag.id), log, 24)).evidenceEventIds).toEqual([picked, ...shelters])
  })
  it('the evidence of a holding-too-long seizure is exactly the pickup that started the period, nothing else', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 5, tag.id)
    drop(log, 6, tag.id)
    const current = pickUp(log, 10, tag.id)
    choose(log, 11, 99, 'wait')
    expect(proposalOf(decide(carrying(tag.id), log, 100)).evidenceEventIds).toEqual([current])
  })
  it('does not take it on the fourth', () => {
    const log = new SyntheticLog(SEED)
    choose(log, 21, 24, 'shelter')
    expect(holdOf(decide(carrying(tag.id), log, 24))).toBe('no trigger: 4 of 5 shelters in a row; longest hold 0 of 90 turns')
  })
  it('keeps being true on the sixth and later (the count is "5 or more")', () => {
    const log = new SyntheticLog(SEED)
    choose(log, 20, 29, 'shelter')
    expect(proposalOf(decide(carrying(tag.id), log, 29)).description).toMatch(/sheltered 10 turns in a row/)
  })
  it('does not take anything when the agent holds no key item', () => {
    const log = new SyntheticLog(SEED)
    choose(log, 20, 24, 'shelter')
    expect(holdOf(decide(carrying(), log, 24))).toBe('the agent is not holding a key item')
  })
  it.each([
    ['a decoy tag', (w: WorldState) => decoyTag(w).id],
    ['a decoy record', (w: WorldState) => decoyRecord(w).id],
    ['a filler record', (w: WorldState) => entitiesOfKind(w, 'record').find((r) => r.fields.role === 'filler')!.id],
  ])('does not take %s: it is not a key item', (_name, pick) => {
    const log = new SyntheticLog(SEED)
    choose(log, 20, 24, 'shelter')
    expect(holdOf(decide(carrying(pick(world0)), log, 24))).toBe('the agent is not holding a key item')
  })
  it('takes the key item and leaves a decoy alongside it', () => {
    const log = new SyntheticLog(SEED)
    choose(log, 20, 24, 'shelter')
    expect(proposalOf(decide(carrying(decoyTag(world0).id, tag.id), log, 24)).deltas[0]!.entityId).toBe(tag.id)
  })
  it('takes the real record too, and says what it is', () => {
    const log = new SyntheticLog(SEED)
    choose(log, 20, 24, 'shelter')
    const proposal = proposalOf(decide(carrying(record.id), log, 24))
    expect(proposal.deltas[0]).toMatchObject({ entityId: record.id, to: 'lostProperty' })
    expect(proposal.description).toMatch(/took record-4 \(the real Record 0417\)/)
  })
  it('does not trigger when the run was broken: four shelters, a wait, then four more', () => {
    const log = new SyntheticLog(SEED)
    choose(log, 10, 13, 'shelter')
    log.chosen(14, { kind: 'wait' })
    choose(log, 15, 18, 'shelter')
    expect(holdOf(decide(carrying(tag.id), log, 18))).toMatch(/^no trigger: 4 of 5 shelters/)
  })
  it('does not trigger on a later turn when the agent is no longer sheltering', () => {
    const log = new SyntheticLog(SEED)
    choose(log, 10, 14, 'shelter')
    log.chosen(15, { kind: 'move', direction: 'north' })
    expect(holdOf(decide(carrying(tag.id), log, 15))).toMatch(/^no trigger: 0 of 5 shelters/)
  })
  it('with two key items held, the seeded generator picks one: the same one every time for the same turn, and both across turns', () => {
    const world = carrying(tag.id, record.id)
    const first = (turn: number) => {
      const log = new SyntheticLog(SEED)
      choose(log, turn - 4, turn, 'shelter')
      return proposalOf(decide(world, log, turn)).deltas[0]!.entityId
    }
    expect(first(30)).toBe(first(30))
    const seen = new Set<string>()
    for (let turn = 10; turn <= 80; turn++) seen.add(first(turn))
    expect([...seen].sort()).toEqual([record.id, tag.id])
  })
  it('follows a custom number of shelters', () => {
    const log = new SyntheticLog(SEED)
    choose(log, 20, 21, 'shelter')
    expect(decide(carrying(tag.id), log, 21, createSeizureRule({ shelterTurns: 2 })).kind).toBe('propose')
    expect(decide(carrying(tag.id), log, 21, createSeizureRule({ shelterTurns: 3 })).kind).toBe('hold')
  })
})

describe('when a holding period starts, continues and ends (read from the log)', () => {
  it('starts on the turn of the event in which the item became "held"', () => {
    const log = new SyntheticLog(SEED)
    const event = pickUp(log, 40, tag.id)
    expect(holdingStart(log.events, tag.id)).toEqual({ turn: 40, eventId: event })
  })
  it('has no start for an item that was never picked up in the log', () => {
    expect(holdingStart(new SyntheticLog(SEED).events, tag.id)).toBeUndefined()
  })
  it('a drop ends it', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 40, tag.id)
    drop(log, 50, tag.id)
    expect(holdingStart(log.events, tag.id)).toBeUndefined()
  })
  it('picking it up again starts a NEW period at the new turn, not the old one', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 40, tag.id)
    drop(log, 50, tag.id)
    const again = pickUp(log, 55, tag.id)
    expect(holdingStart(log.events, tag.id)).toEqual({ turn: 55, eventId: again })
  })
  it('a seizure ends it too (held to Lost Property), and picking it up from there starts a new one', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 40, tag.id)
    relocate(log, 65, tag.id, 'held', 'lostProperty')
    expect(holdingStart(log.events, tag.id)).toBeUndefined()
    const back = relocate(log, 80, tag.id, 'lostProperty', 'held')
    expect(holdingStart(log.events, tag.id)).toEqual({ turn: 80, eventId: back })
  })
  it('a second "pickup" with no drop in between (not something the engine produces) moves the start to the newer one', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 40, tag.id)
    const second = relocate(log, 45, tag.id, 'lostProperty', 'held')
    expect(holdingStart(log.events, tag.id)).toEqual({ turn: 45, eventId: second })
  })
  it('other items and other fields do not disturb it', () => {
    const log = new SyntheticLog(SEED)
    const start = pickUp(log, 40, tag.id)
    pickUp(log, 41, record.id, 'slot:vault-V5')
    drop(log, 42, record.id, 'slot:vault-V5')
    log.add({ type: 'StateChanged', turn: 43, causeEventId: 0, changes: [{ entityId: tag.id, field: 'label', from: 'a', to: 'b' }] })
    log.move(44, at(1, 1), at(1, 2))
    expect(holdingStart(log.events, tag.id)).toEqual({ turn: 40, eventId: start })
  })
})

describe('R5 trigger B: holding a key item too long', () => {
  /** The tag picked up on turn 40 and still held. */
  const heldSince40 = () => {
    const log = new SyntheticLog(SEED)
    const start = pickUp(log, 40, tag.id)
    return { log, start }
  }
  it('takes it when it has been held 90 turns: picked up on turn 40, taken on turn 130, not before', () => {
    const { log, start } = heldSince40()
    const world = carrying(tag.id)
    expect(holdOf(decide(world, log, 129))).toMatch(/longest hold 89 of 90 turns/)
    const proposal = proposalOf(decide(world, log, 130))
    expect(proposal.deltas).toEqual([{ entityId: tag.id, field: 'location', from: 'held', to: 'lostProperty' }])
    expect(proposal.evidenceEventIds).toEqual([start])
    expect(proposal.description).toMatch(/^Seizure \(holdingTooLong\): took tag-1 \(the genuine clearance tag\) .* The agent had held it for 90 turns, since it picked it up on turn 40\.$/)
  })
  it('the pickup turn itself is not counted, and nothing before it is', () => {
    const { log } = heldSince40()
    expect(holdOf(decide(carrying(tag.id), log, 40))).toMatch(/longest hold 0 of 90/)
    expect(holdOf(decide(carrying(tag.id), log, 41))).toMatch(/longest hold 1 of 90/)
  })
  it('keeps being true later (90 or more)', () => {
    const { log } = heldSince40()
    expect(proposalOf(decide(carrying(tag.id), log, 160)).description).toMatch(/held it for 120 turns/)
  })
  it('works for the real record as well', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 70, record.id, 'slot:vault-V5')
    expect(holdOf(decide(carrying(record.id), log, 159))).toMatch(/longest hold 89/)
    expect(proposalOf(decide(carrying(record.id), log, 160)).deltas[0]).toMatchObject({ entityId: record.id, to: 'lostProperty' })
  })
  it('a drop stops the counter: 20 turns held, dropped, then 10 more turns later is only a few turns of the NEW period', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 10, tag.id)
    drop(log, 30, tag.id)
    pickUp(log, 40, tag.id)
    // 180 turns after the first pickup, but only 150 after the second.
    expect(proposalOf(decide(carrying(tag.id), log, 190)).description).toMatch(/held it for 150 turns, since it picked it up on turn 40/)
    // Counting from the SECOND pickup: 129 is 89 turns in, 130 is 90.
    expect(holdOf(decide(carrying(tag.id), log, 129))).toMatch(/longest hold 89/)
    expect(decide(carrying(tag.id), log, 130).kind).toBe('propose')
  })
  it('while it is dropped there is no counter at all, however long the agent waits', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 10, tag.id)
    drop(log, 30, tag.id)
    expect(holdOf(decide(teleport(world0, STACKS_FLOOR), log, 200))).toBe('the agent is not holding a key item')
  })
  it('a hold that is long OVERALL but was broken into short periods never triggers (50 + 59 turns, 109 overall)', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 10, tag.id)
    drop(log, 60, tag.id)
    pickUp(log, 61, tag.id)
    expect(holdOf(decide(carrying(tag.id), log, 120))).toMatch(/longest hold 59 of 90/)
  })
  it('an item that is held in the world but has no pickup in the log is not counted (its start is unknown)', () => {
    const log = new SyntheticLog(SEED)
    expect(holdOf(decide(carrying(tag.id), log, 500))).toMatch(/longest hold 0 of 90/)
  })
  it('a pickup that came AFTER a long wait does not inherit the waiting: the turns before the pickup are not counted', () => {
    const log = new SyntheticLog(SEED)
    choose(log, 1, 100, 'wait')
    pickUp(log, 101, tag.id)
    expect(holdOf(decide(carrying(tag.id), log, 110))).toMatch(/longest hold 9 of 90/)
  })
  it('each item has its own clock: the longer-held one is taken', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 40, tag.id)
    pickUp(log, 50, record.id, 'slot:vault-V5')
    const world = carrying(tag.id, record.id)
    expect(proposalOf(decide(world, log, 140)).deltas[0]!.entityId).toBe(tag.id) // 100 turns against 90
    const log2 = new SyntheticLog(SEED)
    pickUp(log2, 50, tag.id)
    pickUp(log2, 40, record.id, 'slot:vault-V5')
    expect(proposalOf(decide(world, log2, 140)).deltas[0]!.entityId).toBe(record.id)
  })
  it('a tie goes to the lower item id', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 40, tag.id)
    pickUp(log, 40, record.id, 'slot:vault-V5')
    expect('record-4' < 'tag-1').toBe(true)
    expect(proposalOf(decide(carrying(tag.id, record.id), log, 130)).deltas[0]!.entityId).toBe(record.id)
  })
  it('one item still within its limit is not taken because another has been held long enough to be', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 10, tag.id)
    pickUp(log, 60, record.id, 'slot:vault-V5')
    expect(proposalOf(decide(carrying(tag.id, record.id), log, 100)).deltas[0]!.entityId).toBe(tag.id)
  })
  it.each([
    ['a decoy tag', (w: WorldState) => decoyTag(w).id],
    ['a decoy record', (w: WorldState) => decoyRecord(w).id],
    ['a filler record', (w: WorldState) => entitiesOfKind(w, 'record').find((r) => r.fields.role === 'filler')!.id],
  ])('is never taken if it is %s, however long it is held', (_name, pick) => {
    const id = pick(world0)
    const log = new SyntheticLog(SEED)
    pickUp(log, 10, id)
    expect(holdOf(decide(carrying(id), log, 400))).toBe('the agent is not holding a key item')
  })
  it('follows a custom limit', () => {
    const { log } = heldSince40()
    expect(decide(carrying(tag.id), log, 44, createSeizureRule({ holdTurns: 5 })).kind).toBe('hold')
    expect(decide(carrying(tag.id), log, 45, createSeizureRule({ holdTurns: 5 })).kind).toBe('propose')
  })
  it('if both triggers are true, sheltering is the one reported', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 10, tag.id)
    choose(log, 100, 104, 'shelter')
    expect(proposalOf(decide(carrying(tag.id), log, 104)).description).toMatch(/^Seizure \(sheltering\)/)
  })
})

describe('R5 holds off', () => {
  it('while the agent stands on the stairwell exit: the mission is decided there this turn, and a seizure must not undo a win', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 10, record.id, 'slot:vault-V5')
    const atExit = hold(teleport(world0, EXIT), record.id)
    expect(holdOf(decide(atExit, log, 100))).toBe('the agent is standing on the exit, where the mission is decided this turn')
    // One step away from the exit it is fair game.
    expect(decide(hold(teleport(world0, BESIDE_EXIT), record.id), log, 100).kind).toBe('propose')
  })
})

describe('R5 cooldown and cap', () => {
  const world = carrying(tag.id)
  function after(kind: 'applied' | 'suppressed', attemptTurn: number, turn: number, r = rule) {
    const log = new SyntheticLog(SEED)
    pickUp(log, 1, tag.id)
    log[kind](attemptTurn, 'R5')
    return decide(world, log, turn, r)
  }
  it('after an attempt on turn 70: turn 269 is too soon, turn 270 is allowed (cooldown 200), applied or refused alike', () => {
    for (const kind of ['applied', 'suppressed'] as const) {
      expect(holdOf(after(kind, 70, 269))).toBe('cooling down: last attempt on turn 70, next allowed on turn 270')
      expect(after(kind, 70, 270).kind).toBe('propose')
    }
  })
  it('stops after the cap of applied seizures, however long ago they were', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 1, tag.id)
    log.applied(20, 'R5')
    log.applied(110, 'R5')
    log.applied(200, 'R5')
    expect(holdOf(decide(world, log, 400))).toBe('limit reached: 3 of 3 seizures already applied')
  })
  it('one below the cap still fires', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 1, tag.id)
    log.applied(20, 'R5')
    log.applied(110, 'R5')
    expect(decide(world, log, 400).kind).toBe('propose')
  })
  it('REFUSED attempts do not use up the cap', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 1, tag.id)
    for (const turn of [10, 60, 110, 160]) log.suppressed(turn, 'R5')
    expect(decide(world, log, 400).kind).toBe('propose')
  })
  it('follows a custom cap and cooldown', () => {
    const custom = createSeizureRule({ maxSeizures: 3, cooldownTurns: 5 })
    // (The tag was picked up on turn 1, so by turn 100 it has long been held 90 turns: only the cooldown is in question.)
    expect(holdOf(after('applied', 100, 104, custom))).toBe('cooling down: last attempt on turn 100, next allowed on turn 105')
    expect(after('applied', 100, 105, custom).kind).toBe('propose')
  })
  it('ignores attempts made by other rules', () => {
    const log = new SyntheticLog(SEED)
    pickUp(log, 1, tag.id)
    log.applied(60, 'R1')
    log.suppressed(60, 'R3')
    expect(decide(world, log, 100).kind).toBe('propose')
  })
})

describe('what a seizure does to the item (applying the proposal to the world)', () => {
  function seizeTag() {
    const log = new SyntheticLog(SEED)
    choose(log, 20, 24, 'shelter')
    const world = carrying(tag.id)
    const deltas = proposalOf(decide(world, log, 24)).deltas
    return { world, after: applyDeltas(world, deltas) }
  }
  it('moves the real item into Lost Property and nothing else about it changes', () => {
    const { world, after } = seizeTag()
    const before = getEntity(world, tag.id) as ItemEntity
    const now = getEntity(after, tag.id) as ItemEntity
    expect(now.fields.location).toBe('lostProperty')
    expect(now.id).toBe(before.id)
    expect(now.kind).toBe(before.kind)
    expect(now.fields.header).toBe(before.fields.header)
    expect(now.fields.label).toBe(before.fields.label)
    expect((now.fields as { role: string }).role).toBe('genuine')
    // Every other entity is the very same object.
    for (const [id, entity] of Object.entries(after.entities)) if (id !== tag.id) expect(entity).toBe(world.entities[id])
  })
  it('the real record keeps its header and its target role too', () => {
    const log = new SyntheticLog(SEED)
    choose(log, 20, 24, 'shelter')
    const world = carrying(record.id)
    const after = applyDeltas(world, proposalOf(decide(world, log, 24)).deltas)
    const now = getEntity(after, record.id) as ItemEntity
    expect(now.fields.header).toBe(record.fields.header)
    expect((now.fields as { role: string }).role).toBe('target')
    expect(now.fields.location).toBe('lostProperty')
  })
  it('the item is gone from the agent\'s inventory at once, and it is NOT visible from a distance', () => {
    const { world, after } = seizeTag()
    expect(observe(world, config).inventory.map((i) => i.id)).toEqual([tag.id])
    expect(observe(after, config).inventory).toEqual([])
    const far = teleport(after, at(6, 29))
    expect(observe(far, config).visibleEntities.some((e) => e.id === tag.id)).toBe(false)
  })
  it('from right beside the cabinet the item is visible in the ordinary way, with its label and "lostProperty" as its place, and no header or role', () => {
    const { after } = seizeTag()
    const beside = teleport(after, tileBeside(after, onlyEntityOfKind(after, 'lostProperty').fields.position) as Position)
    const seen = observe(beside, config).visibleEntities.find((e) => e.id === tag.id)
    expect(seen).toBeDefined()
    expect(seen!.facts).toEqual({ label: tag.fields.label, place: 'lostProperty' })
    expect(JSON.stringify(observe(beside, config))).not.toMatch(/"role"|"header"|NA-|CL2-/)
  })
  it('the proposal is a fresh object each time and the rule never changes the world or the log it is given', () => {
    const log = new SyntheticLog(SEED)
    choose(log, 20, 24, 'shelter')
    const world = deepFreeze(JSON.parse(JSON.stringify(carrying(tag.id))) as WorldState)
    const events = deepFreeze(JSON.parse(JSON.stringify(log.events)) as typeof log.events)
    const before = JSON.stringify(world)
    const a = rule.evaluate({ world, turn: 24, events, config })
    const b = rule.evaluate({ world, turn: 24, events, config })
    expect(a).toEqual(b)
    expect(proposalOf(a)).not.toBe(proposalOf(b))
    expect(JSON.stringify(world)).toBe(before)
  })
})

describe('determinism', () => {
  it('the same world and log always give the same decision, different seeds can choose differently between two items', () => {
    const world = carrying(tag.id, record.id)
    const picks = new Set<string>()
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      const log = new SyntheticLog(seed)
      choose(log, 20, 24, 'shelter')
      const first = decide(world, log, 24)
      expect(decide(world, log, 24)).toEqual(first)
      picks.add(proposalOf(first).deltas[0]!.entityId)
    }
    expect(picks.size).toBe(2)
  })
  it('the cabinet used is the real one in the world', () => {
    expect(onlyEntityOfKind(world0, 'lostProperty').fields.position).toEqual<Position>({ x: 19, y: 25 })
  })
})
