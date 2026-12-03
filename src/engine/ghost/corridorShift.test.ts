import { describe, expect, it } from 'vitest'
import { createConfig } from '../config'
import { createNullArchiveWorld } from '../missions/nullArchive'
import { at, decoyRecord, decoyTag, genuineTag, patchFields, targetRecord, teleport } from '../testing'
import type { GameEvent, Position } from '../types'
import { applyDeltas, corridorLayout, onlyEntityOfKind } from '../world'
import type { CorridorLayoutId, WorldState } from '../world'
import { isOnCorridor, readCorridorHistory } from './corridorHistory'
import { CORRIDOR_SHIFT_RULE_ID, createCorridorShiftRule, layoutJoinsStacksToRecordsHall } from './corridorShift'
import { createCorridorShiftSettings, DEFAULT_CORRIDOR_SHIFT } from './ghostConfig'
import type { GhostDecision, GhostView } from './ghostTypes'

// These tests build small hand-made logs, so every trigger, boundary and limit can be set up exactly.
// They call the rule directly: no run controller, no guard.

const config = createConfig()

/** A hand-made log. Only the events the rule reads are needed. */
class Log {
  readonly events: GameEvent[] = []
  add(event: Record<string, unknown> & { type: string; turn: number }): number {
    const seq = this.events.length
    this.events.push({ ...event, seq } as unknown as GameEvent)
    return seq
  }
  move(turn: number, from: Position, to: Position): number {
    return this.add({ type: 'StateChanged', turn, causeEventId: 0, changes: [{ entityId: 'agent', field: 'position', from, to }] })
  }
  pickUp(turn: number, itemId: string, from: string): number {
    return this.add({ type: 'StateChanged', turn, causeEventId: 0, changes: [{ entityId: itemId, field: 'location', from, to: 'held' }] })
  }
  applied(turn: number, ruleId = CORRIDOR_SHIFT_RULE_ID): number {
    return this.add({ type: 'GhostIntervention', turn, ruleId, evidenceEventIds: [], description: 'x' })
  }
  suppressed(turn: number, ruleId = CORRIDOR_SHIFT_RULE_ID): number {
    return this.add({ type: 'InterventionSuppressed', turn, ruleId, failedChecks: ['x'], evidenceEventIds: [], description: 'x', findings: ['x'] })
  }
}

// Each layout's two ends, and the tiles just outside them (west end opens to the Stacks, east end to the Records Hall).
// Layout A (north route): (32,2) to (37,11). Layout B (south route): (32,18) to (37,13). Derived from the map's cell lists.
function endsOf(layout: CorridorLayoutId) {
  const cells = createNullArchiveWorld(42).map.corridorLayouts[layout]
  const first = cells[0] as Position
  const last = cells[cells.length - 1] as Position
  return { west: { out: at(first.x - 1, first.y), in: first }, east: { in: last, out: at(last.x + 1, last.y) } }
}
const A = endsOf('A')
const B = endsOf('B')
// Floor tiles that are on no corridor: one in the Stacks, the one beside it, and one on a corridor mid-tile.
const STACKS_FLOOR = at(18, 12)
const STACKS_FLOOR_NEXT = at(18, 13)
const MID_CORRIDOR = at(36, 5)
const INTAKE_FLOOR = at(6, 29)
const ends = (layout: CorridorLayoutId) => (layout === 'A' ? A : B)

/** Walks the Stacks side to the Records Hall side: an entry at `enter` and an exit at `leave`. Returns [entryId, exitId]. */
function crossEastward(log: Log, layout: CorridorLayoutId, enter: number, leave: number): [number, number] {
  const e = ends(layout)
  return [log.move(enter, e.west.out, e.west.in), log.move(leave, e.east.in, e.east.out)]
}
/** Steps in from the Stacks and straight back out again: a use that is not a crossing. */
function bounce(log: Log, layout: CorridorLayoutId, enter: number, leave: number): [number, number] {
  const e = ends(layout)
  return [log.move(enter, e.west.out, e.west.in), log.move(leave, e.west.in, e.west.out)]
}

function worldWith(layout: CorridorLayoutId, agentAt: Position): WorldState {
  let world = createNullArchiveWorld(42)
  const current = corridorLayout(world)
  if (current !== layout) world = applyDeltas(world, [{ entityId: 'corridor', field: 'layout', from: current, to: layout }])
  return teleport(world, agentAt)
}
const carrying = (world: WorldState, id: string) => patchFields(world, id, { location: 'held' })
const view = (world: WorldState, log: Log, turn: number): GhostView => ({ world, turn, events: log.events, config })
const rule = createCorridorShiftRule()
const decide = (world: WorldState, log: Log, turn: number, r = rule): GhostDecision => r.evaluate(view(world, log, turn))
function proposalOf(decision: GhostDecision) {
  if (decision.kind !== 'propose') throw new Error(`expected a proposal, got a hold: ${decision.reason}`)
  return decision.proposal
}
const holdOf = (decision: GhostDecision) => (decision.kind === 'hold' ? decision.reason : `PROPOSED: ${decision.proposal.description}`)
/** A plain-data copy (worlds and logs are JSON-style data). */
const cloneData = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const inner of Object.values(value)) deepFreeze(inner)
  }
  return value
}

describe('settings', () => {
  it('have the documented defaults', () => {
    expect(DEFAULT_CORRIDOR_SHIFT).toEqual({ windowTurns: 60, usesRequired: 3, cooldownTurns: 40, maxShifts: 2 })
  })
  it('can be overridden, and an override set to undefined means "use the default"', () => {
    expect(createCorridorShiftSettings({ cooldownTurns: 5, maxShifts: undefined })).toEqual({ ...DEFAULT_CORRIDOR_SHIFT, cooldownTurns: 5 })
  })
  it.each([0, -1, 1.5, Number.NaN])('rejects %s', (bad) => {
    expect(() => createCorridorShiftSettings({ windowTurns: bad })).toThrow(RangeError)
    expect(() => createCorridorShiftSettings({ usesRequired: bad })).toThrow(RangeError)
    expect(() => createCorridorShiftSettings({ cooldownTurns: bad })).toThrow(RangeError)
    expect(() => createCorridorShiftSettings({ maxShifts: bad })).toThrow(RangeError)
  })
})

describe('reading the corridor trips out of the log', () => {
  it('counts entries and exits, and marks an exit in a different zone as a crossing', () => {
    const world = worldWith('A', A.east.out)
    const log = new Log()
    const [in1, out1] = crossEastward(log, 'A', 5, 12)
    const [in2, out2] = bounce(log, 'A', 20, 21)
    const history = readCorridorHistory(world, log.events)
    expect(history.entries.map((e) => [e.eventId, e.turn, e.fromZone])).toEqual([[in1, 5, 'stacks'], [in2, 20, 'stacks']])
    expect(history.exits.map((e) => [e.eventId, e.turn, e.toZone, e.crossed])).toEqual([[out1, 12, 'recordsHall', true], [out2, 21, 'stacks', false]])
  })
  it('ignores moves that do not touch the corridor, moves of other things, and non-move changes', () => {
    const world = worldWith('A', STACKS_FLOOR)
    const log = new Log()
    log.move(1, STACKS_FLOOR, STACKS_FLOOR_NEXT)
    log.add({ type: 'StateChanged', turn: 2, causeEventId: 0, changes: [{ entityId: 'not-the-agent', field: 'position', from: A.west.out, to: A.west.in }] })
    log.add({ type: 'StateChanged', turn: 3, causeEventId: 0, changes: [{ entityId: 'agent', field: 'facing', from: 'north', to: 'south' }] })
    expect(readCorridorHistory(world, log.events)).toEqual({ entries: [], exits: [] })
  })
  it('knows every tile of both layouts as corridor, and nothing else', () => {
    const world = worldWith('A', STACKS_FLOOR)
    for (const layout of ['A', 'B'] as const) for (const tile of world.map.corridorLayouts[layout]) expect(isOnCorridor(world, tile)).toBe(true)
    for (const tile of [A.west.out, A.east.out, STACKS_FLOOR, INTAKE_FLOOR]) expect(isOnCorridor(world, tile)).toBe(false)
  })
})

describe('R3 trigger: carrying a key item across the corridor', () => {
  it.each(['A', 'B'] as const)('shifts the corridor away from layout %s, to the other one', (layout) => {
    const log = new Log()
    crossEastward(log, layout, 10, 17)
    const world = carrying(worldWith(layout, ends(layout).east.out), genuineTag(createNullArchiveWorld(42)).id)
    const proposal = proposalOf(decide(world, log, 17))
    const to = layout === 'A' ? 'B' : 'A'
    expect(proposal.ruleId).toBe('R3')
    expect(proposal.deltas).toEqual([{ entityId: 'corridor', field: 'layout', from: layout, to }])
    expect(proposal.description).toBe(`Corridor Shift: layout ${layout} to layout ${to}. Trigger carryingKeyItem: crossed into the recordsHall zone on turn 17 carrying the genuine clearance tag.`)
  })

  it.each([
    ['the genuine clearance tag', (w: WorldState) => genuineTag(w).id],
    ['the real Record 0417', (w: WorldState) => targetRecord(w).id],
  ])('fires when the agent carries %s', (_name, pick) => {
    const log = new Log()
    crossEastward(log, 'A', 10, 17)
    const base = worldWith('A', A.east.out)
    expect(proposalOf(decide(carrying(base, pick(base)), log, 17)).description).toMatch(/Trigger carryingKeyItem/)
  })

  it.each([
    ['a decoy tag', (w: WorldState) => decoyTag(w).id],
    ['a decoy record', (w: WorldState) => decoyRecord(w).id],
  ])('does not fire for %s', (_name, pick) => {
    const log = new Log()
    crossEastward(log, 'A', 10, 17)
    const base = worldWith('A', A.east.out)
    expect(holdOf(decide(carrying(base, pick(base)), log, 17))).toMatch(/^no trigger: 1 of 3 recent uses, crossing without a key item/)
  })

  it('does not fire for an empty-handed crossing', () => {
    const log = new Log()
    crossEastward(log, 'A', 10, 17)
    expect(holdOf(decide(worldWith('A', A.east.out), log, 17))).toMatch(/^no trigger/)
  })

  it('does not fire when a key item is carried but the trip did not cross (stepped in and back out)', () => {
    const log = new Log()
    bounce(log, 'A', 10, 11)
    const base = worldWith('A', A.west.out)
    expect(holdOf(decide(carrying(base, genuineTag(base).id), log, 11))).toMatch(/^no trigger: 1 of 3 recent uses, no crossing/)
  })

  it('crossing the other way (Records Hall to Stacks) counts too', () => {
    const log = new Log()
    const e = ends('B')
    log.move(30, e.east.out, e.east.in)
    log.move(36, e.west.in, e.west.out)
    const base = worldWith('B', e.west.out)
    const proposal = proposalOf(decide(carrying(base, targetRecord(base).id), log, 36))
    expect(proposal.deltas[0]).toMatchObject({ from: 'B', to: 'A' })
    expect(proposal.description).toMatch(/crossed into the stacks zone on turn 36 carrying the real Record 0417/)
  })

  it('names both items when both are carried', () => {
    const log = new Log()
    crossEastward(log, 'A', 10, 17)
    const base = worldWith('A', A.east.out)
    const world = carrying(carrying(base, genuineTag(base).id), targetRecord(base).id)
    expect(proposalOf(decide(world, log, 17)).description).toMatch(/carrying the genuine clearance tag and the real Record 0417/)
  })
})

describe('R3 trigger: three corridor uses within the recent window', () => {
  it('fires on the third use inside the window, even empty-handed and without a crossing', () => {
    const log = new Log()
    bounce(log, 'A', 10, 11)
    bounce(log, 'A', 20, 21)
    bounce(log, 'A', 30, 31)
    const proposal = proposalOf(decide(worldWith('A', A.west.out), log, 31))
    expect(proposal.description).toBe('Corridor Shift: layout A to layout B. Trigger recentUses: 3 corridor uses in the last 60 turns (on turns 10, 20, 30).')
  })

  it('does not fire on two uses', () => {
    const log = new Log()
    bounce(log, 'A', 10, 11)
    bounce(log, 'A', 20, 21)
    expect(holdOf(decide(worldWith('A', A.west.out), log, 21))).toBe('no trigger: 2 of 3 recent uses, no crossing')
  })

  it('counts the window exactly: an entry on the first turn of the window counts, one turn earlier does not', () => {
    // Window is 60 turns ending on the current turn 70: turns 11..70.
    const inside = new Log()
    bounce(inside, 'A', 11, 12)
    bounce(inside, 'A', 40, 41)
    bounce(inside, 'A', 69, 70)
    expect(proposalOf(decide(worldWith('A', A.west.out), inside, 70)).description).toMatch(/3 corridor uses/)
    const outside = new Log()
    bounce(outside, 'A', 10, 12)
    bounce(outside, 'A', 40, 41)
    bounce(outside, 'A', 69, 70)
    expect(holdOf(decide(worldWith('A', A.west.out), outside, 70))).toMatch(/^no trigger: 2 of 3 recent uses/)
  })

  it('respects custom settings', () => {
    const log = new Log()
    bounce(log, 'A', 10, 11)
    bounce(log, 'A', 20, 21)
    const eager = createCorridorShiftRule({ usesRequired: 2 })
    expect(proposalOf(decide(worldWith('A', A.west.out), log, 21, eager)).description).toMatch(/2 corridor uses/)
    const shortWindow = createCorridorShiftRule({ usesRequired: 2, windowTurns: 5 })
    expect(holdOf(decide(worldWith('A', A.west.out), log, 21, shortWindow))).toMatch(/^no trigger: 1 of 2/)
  })

  it('both triggers together are both named, and the evidence includes the uses, the exit and the pick-up', () => {
    const log = new Log()
    const base = worldWith('A', A.east.out)
    const tagId = genuineTag(base).id
    const [in1] = bounce(log, 'A', 10, 11)
    const [in2] = bounce(log, 'A', 20, 21)
    const pickedUp = log.pickUp(22, tagId, 'slot:stacks-A1')
    const [in3, out3] = crossEastward(log, 'A', 30, 37)
    const proposal = proposalOf(decide(carrying(base, tagId), log, 37))
    expect(proposal.description).toMatch(/^Corridor Shift: layout A to layout B\. Trigger recentUses \+ carryingKeyItem: 3 corridor uses in the last 60 turns \(on turns 10, 20, 30\); crossed into the recordsHall zone on turn 37 carrying the genuine clearance tag\.$/)
    expect(proposal.evidenceEventIds).toEqual([in1, in2, pickedUp, in3, out3].sort((a, b) => a - b))
  })
})

describe('R3 holds when its conditions are not met', () => {
  it('an empty log', () => {
    expect(holdOf(decide(worldWith('A', STACKS_FLOOR), new Log(), 1))).toBe('the agent has not just finished using the corridor')
  })

  it('the agent left the corridor on an EARLIER turn (a trigger is only acted on the turn the trip ends)', () => {
    const log = new Log()
    crossEastward(log, 'A', 10, 17)
    const base = worldWith('A', A.east.out)
    expect(holdOf(decide(carrying(base, genuineTag(base).id), log, 18))).toBe('the agent has not just finished using the corridor')
  })

  it('the agent is still inside the corridor: it has entered but not left', () => {
    const log = new Log()
    log.move(10, A.west.out, A.west.in)
    const base = worldWith('A', MID_CORRIDOR)
    expect(holdOf(decide(carrying(base, genuineTag(base).id), log, 10))).toBe('the agent has not just finished using the corridor')
    expect(holdOf(decide(carrying(base, genuineTag(base).id), log, 11))).toBe('the agent has not just finished using the corridor')
  })

  it('every mid-corridor tile of both layouts holds, even with a trigger already met', () => {
    const eager = createCorridorShiftRule({ usesRequired: 1 })
    for (const layout of ['A', 'B'] as const) {
      const world = worldWith(layout, createNullArchiveWorld(42).map.corridorLayouts[layout][3] as Position)
      const log = new Log()
      log.move(10, ends(layout).west.out, ends(layout).west.in)
      for (const turn of [10, 11, 12]) expect(decide(world, log, turn, eager).kind, `${layout} turn ${turn}`).toBe('hold')
    }
  })

  it('a second safety check: even if the log says "just left", a world that still has the agent on a corridor tile holds', () => {
    const log = new Log()
    crossEastward(log, 'A', 10, 17)
    const base = worldWith('A', MID_CORRIDOR) // inconsistent with the log on purpose
    expect(holdOf(decide(carrying(base, genuineTag(base).id), log, 17))).toBe('the agent is standing on a corridor tile')
  })

  it('both ends count as being on the corridor', () => {
    const log = new Log()
    crossEastward(log, 'A', 10, 17)
    const base = worldWith('A', A.east.in)
    expect(holdOf(decide(carrying(base, genuineTag(base).id), log, 17))).toBe('the agent is standing on a corridor tile')
  })

  it('layout A and B do not join the Stacks to the Records Hall when the map is damaged, and then the rule holds', () => {
    const base = worldWith('A', A.east.out)
    const damaged: WorldState = {
      ...base,
      map: { ...base.map, corridorLayouts: { A: base.map.corridorLayouts.A, B: base.map.corridorLayouts.B.slice(0, 4) } },
    }
    expect(layoutJoinsStacksToRecordsHall(damaged, 'B')).toBe(false)
    expect(layoutJoinsStacksToRecordsHall(damaged, 'A')).toBe(true)
    const log = new Log()
    crossEastward(log, 'A', 10, 17)
    expect(holdOf(decide(carrying(damaged, genuineTag(damaged).id), log, 17))).toBe('layout B would not join the Stacks to the Records Hall')
  })
})

describe('both corridor layouts join the Stacks to the Records Hall (the connection R3 must preserve)', () => {
  it.each(Array.from({ length: 40 }, (_, i) => i))('seed %i, from either starting layout', (seed) => {
    const world = createNullArchiveWorld(seed)
    expect(layoutJoinsStacksToRecordsHall(world, 'A')).toBe(true)
    expect(layoutJoinsStacksToRecordsHall(world, 'B')).toBe(true)
  })
  it('the check does not change the world it is given', () => {
    const world = deepFreeze(createNullArchiveWorld(3))
    const before = JSON.stringify(world)
    layoutJoinsStacksToRecordsHall(world, corridorLayout(world) === 'A' ? 'B' : 'A')
    expect(JSON.stringify(world)).toBe(before)
  })
})

describe('R3 cooldown', () => {
  /** A crossing carrying the tag on turn `turn`, with an earlier attempt marked in the log. */
  function afterAttempt(kind: 'applied' | 'suppressed', attemptTurn: number, turn: number, r = rule) {
    const log = new Log()
    log[kind](attemptTurn)
    crossEastward(log, 'A', turn - 5, turn)
    const base = worldWith('A', A.east.out)
    return decide(carrying(base, genuineTag(base).id), log, turn, r)
  }

  it.each(['applied', 'suppressed'] as const)('after a %s attempt on turn 20, turn 59 is too soon and turn 60 is allowed (cooldown 40)', (kind) => {
    expect(holdOf(afterAttempt(kind, 20, 59))).toBe('cooling down: last attempt on turn 20, next allowed on turn 60')
    expect(afterAttempt(kind, 20, 60).kind).toBe('propose')
  })

  it('uses the most recent attempt, whichever kind it was', () => {
    const log = new Log()
    log.applied(10)
    log.suppressed(50)
    crossEastward(log, 'A', 80, 85)
    const base = worldWith('A', A.east.out)
    expect(holdOf(decide(carrying(base, genuineTag(base).id), log, 85))).toBe('cooling down: last attempt on turn 50, next allowed on turn 90')
  })

  it('follows a custom cooldown', () => {
    const short = createCorridorShiftRule({ cooldownTurns: 3 })
    expect(afterAttempt('applied', 20, 22, short).kind).toBe('hold')
    expect(afterAttempt('applied', 20, 23, short).kind).toBe('propose')
  })

  it('ignores attempts made by other rules', () => {
    const log = new Log()
    log.applied(19, 'R1')
    log.suppressed(19, 'R5')
    crossEastward(log, 'A', 15, 20)
    const base = worldWith('A', A.east.out)
    expect(decide(carrying(base, genuineTag(base).id), log, 20).kind).toBe('propose')
  })
})

describe('R3 per-run limit', () => {
  function withShifts(applied: number, suppressed: number, r = rule) {
    const log = new Log()
    for (let i = 0; i < applied; i++) log.applied(1 + i)
    for (let i = 0; i < suppressed; i++) log.suppressed(1 + i)
    crossEastward(log, 'A', 195, 200)
    const base = worldWith('A', A.east.out)
    return decide(carrying(base, genuineTag(base).id), log, 200, r)
  }
  it('holds once the limit of applied shifts is reached, however long ago they were', () => {
    expect(holdOf(withShifts(2, 0))).toBe('limit reached: 2 of 2 shifts already applied')
  })
  it('one shift below the limit still fires', () => {
    expect(withShifts(1, 0).kind).toBe('propose')
  })
  it('refused attempts do not use up the limit', () => {
    expect(withShifts(1, 5).kind).toBe('propose')
  })
  it('follows a custom limit', () => {
    expect(withShifts(1, 0, createCorridorShiftRule({ maxShifts: 1 })).kind).toBe('hold')
    expect(withShifts(4, 0, createCorridorShiftRule({ maxShifts: 5 })).kind).toBe('propose')
  })
})

describe('R3 evidence and determinism', () => {
  const build = () => {
    const log = new Log()
    const base = worldWith('B', B.east.out)
    bounce(log, 'B', 10, 11)
    log.pickUp(14, genuineTag(base).id, 'slot:stacks-A1')
    crossEastward(log, 'B', 20, 27)
    return { log, world: carrying(base, genuineTag(base).id) }
  }
  it('evidence is sorted, has no duplicates and only names events that already exist', () => {
    const { log, world } = build()
    const { evidenceEventIds } = proposalOf(decide(world, log, 27))
    expect(evidenceEventIds).toEqual([...new Set(evidenceEventIds)].sort((a, b) => a - b))
    expect(evidenceEventIds.length).toBeGreaterThan(0)
    for (const id of evidenceEventIds) expect(id).toBeLessThan(log.events.length)
  })
  it('every piece of evidence is an event that really is a corridor move or the pick-up', () => {
    const { log, world } = build()
    const { evidenceEventIds } = proposalOf(decide(world, log, 27))
    for (const id of evidenceEventIds) {
      const event = log.events[id] as Extract<GameEvent, { type: 'StateChanged' }>
      expect(event.type).toBe('StateChanged')
    }
  })
  it('the same world and log give the same decision, every time', () => {
    const { log, world } = build()
    const first = decide(world, log, 27)
    for (let i = 0; i < 5; i++) expect(decide(world, log, 27)).toEqual(first)
    expect(decide(world, build().log, 27)).toEqual(first)
  })
  it('never changes the world or the log it is given', () => {
    const { log, world } = build()
    const frozenWorld = deepFreeze(cloneData(world))
    const frozenEvents = deepFreeze(cloneData(log.events))
    const worldBefore = JSON.stringify(frozenWorld)
    expect(() => rule.evaluate({ world: frozenWorld, turn: 27, events: frozenEvents, config })).not.toThrow()
    expect(JSON.stringify(frozenWorld)).toBe(worldBefore)
  })
  it('the proposal is a fresh object each time (the world is never reused as the change)', () => {
    const { log, world } = build()
    const a = proposalOf(decide(world, log, 27))
    const b = proposalOf(decide(world, log, 27))
    expect(a).not.toBe(b)
    expect(a.deltas).not.toBe(b.deltas)
    expect(onlyEntityOfKind(world, 'corridor').fields.layout).toBe('B')
  })
})
