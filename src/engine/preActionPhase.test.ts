import { describe, expect, it } from 'vitest'
import { createNullArchiveWorld } from './missions/nullArchive'
import { NULL_ARCHIVE_MISSION } from './missions/nullArchiveRules'
import type { MissionDefinition } from './missions/mission'
import { runMission } from './runner'
import type { Intervention, InterventionContext, InterventionSource, RunResult } from './runner'
import { genuineTag, missionScript, scriptedAgent } from './testing'
import type { Action, GameEvent } from './types'

// The run controller's before-action phase: the agent's choice is logged, pre-action interventions get
// their turn, and only THEN is the action checked and carried out, against the world they left.
// These tests use stand-in proposals, so the ordering is tested on its own, without R2.

const SEED = 42
const script = missionScript(SEED).actions
const pickTurn = script.findIndex((a) => a.kind === 'pickUp') + 1 // the turn of the first pickup (the genuine tag)
const tag = genuineTag(createNullArchiveWorld(SEED))
const ofType = <T extends GameEvent['type']>(events: readonly GameEvent[], type: T) => events.filter((event): event is Extract<GameEvent, { type: T }> => event.type === type)
const play = (extra: { preActionInterventions?: InterventionSource; interventions?: InterventionSource; mission?: MissionDefinition }, actions: readonly Action[] = script): RunResult =>
  runMission({ seed: SEED, agent: scriptedAgent(actions), ...extra })
const relabelTag = (to: string): Intervention => ({ ruleId: 'T1', description: 'rewrite the tag label', evidenceEventIds: [1], deltas: [{ entityId: tag.id, field: 'label', from: tag.fields.label, to }] })
const onPickTurn = (make: (ctx: InterventionContext) => Intervention): InterventionSource => (ctx) => (ctx.turn === pickTurn ? [make(ctx)] : [])

describe('the before-action phase', () => {
  it('the scripted run really does pick the tag up on the turn the tests assume', () => {
    expect(pickTurn).toBeGreaterThan(10)
    expect(script[pickTurn - 1]).toEqual({ kind: 'pickUp', targetId: tag.id })
  })

  it('a change made there is in the log AFTER the choice and BEFORE the answer to it, in that order', () => {
    const { events } = play({ preActionInterventions: onPickTurn(() => relabelTag('SOMETHING ELSE')) })
    const chosen = ofType(events, 'ActionChosen').find((e) => e.turn === pickTurn)!
    const ghost = ofType(events, 'GhostIntervention').find((e) => e.turn === pickTurn)!
    const change = ofType(events, 'StateChanged').find((e) => e.causeEventId === ghost.seq)!
    const accepted = ofType(events, 'ActionAccepted').find((e) => e.turn === pickTurn)!
    const pickedUp = ofType(events, 'StateChanged').find((e) => e.causeEventId === chosen.seq)!
    expect(chosen.seq).toBeLessThan(ghost.seq)
    expect(ghost.seq).toBeLessThan(change.seq)
    expect(change.seq).toBeLessThan(accepted.seq)
    expect(accepted.seq).toBeLessThan(pickedUp.seq)
    expect(accepted.chosenEventId).toBe(chosen.seq)
    expect(change.changes[0]).toMatchObject({ entityId: tag.id, field: 'label', to: 'SOMETHING ELSE' })
    expect(pickedUp.changes[0]).toMatchObject({ entityId: tag.id, field: 'location', to: 'held' })
  })

  it('the action is then carried out on the changed world: the agent picks up the item with its NEW label', () => {
    const { events } = play({ preActionInterventions: onPickTurn(() => relabelTag('SOMETHING ELSE')) })
    const next = ofType(events, 'ObservationMade').find((e) => e.turn === pickTurn + 1)!
    expect(next.observation.inventory).toEqual([{ id: tag.id, kind: 'clearanceTag', label: 'SOMETHING ELSE' }])
  })

  it('the same change proposed AFTER the action fits nothing: a label cannot be rewritten twice from the old value, so the order is real', () => {
    // After the pickup the tag's place is "held". A proposal that still says "it is on the shelf" does not fit the world.
    const staleMove: InterventionSource = onPickTurn(() => ({
      ruleId: 'T1',
      description: 'move the tag',
      evidenceEventIds: [1],
      deltas: [{ entityId: tag.id, field: 'location', from: tag.fields.location, to: 'lostProperty' }],
    }))
    expect(() => play({ interventions: staleMove })).toThrow()
    // Proposed BEFORE the action, the same move fits, and the pickup then meets an empty shelf.
    const result = play({ preActionInterventions: staleMove })
    const rejected = ofType(result.events, 'ActionRejected').find((e) => e.turn === pickTurn)
    expect(rejected).toBeDefined()
    expect(ofType(result.events, 'ActionAccepted').some((e) => e.turn === pickTurn)).toBe(false)
  })

  it('the source is given the world as it is before the action, and a log whose newest event is this turn\'s ActionChosen', () => {
    const seen: { turn: number; lastType: string; lastActionKind: string; tagLocation: string }[] = []
    play({
      preActionInterventions: (ctx) => {
        const last = ctx.events[ctx.events.length - 1]!
        const location = (ctx.world.entities[tag.id] as typeof tag).fields.location
        seen.push({ turn: ctx.turn, lastType: last.type, lastActionKind: last.type === 'ActionChosen' ? last.action.kind : '', tagLocation: location })
        return []
      },
    })
    expect(seen.every((s) => s.lastType === 'ActionChosen')).toBe(true)
    const atPick = seen.find((s) => s.turn === pickTurn)!
    expect(atPick).toMatchObject({ lastActionKind: 'pickUp', tagLocation: tag.fields.location }) // not yet picked up
    expect(seen.find((s) => s.turn === pickTurn + 1)!.tagLocation).toBe('held') // the turn after, it is
  })

  it('is called once per turn, and the after-action source is called once per turn too, each at its own moment', () => {
    const order: string[] = []
    const result = play({
      preActionInterventions: (ctx) => (order.push(`pre${ctx.turn}`), []),
      interventions: (ctx) => (order.push(`post${ctx.turn}`), []),
    })
    expect(order.slice(0, 6)).toEqual(['pre1', 'post1', 'pre2', 'post2', 'pre3', 'post3'])
    expect(order.length).toBe(result.turnsTaken * 2)
  })

  it('a run with no pre-action source is unchanged: the log is identical to before this phase existed', () => {
    const plain = play({})
    const withEmpty = play({ preActionInterventions: () => [] })
    expect(withEmpty.logHash).toBe(plain.logHash)
  })

  it('an after-action-only source is never called before the action', () => {
    const calledBefore: number[] = []
    play({ interventions: (ctx) => (calledBefore.push(ctx.events[ctx.events.length - 1]!.type === 'ActionChosen' ? 1 : 0), []) })
    expect(calledBefore.some((flag) => flag === 1)).toBe(false) // by then the action has been answered, so the newest event is never the bare choice
  })

  it('throws, as the after-action phase does, for a proposal that does not fit the world', () => {
    expect(() => play({ preActionInterventions: onPickTurn(() => ({ ...relabelTag('x'), deltas: [{ entityId: 'no-such-thing', field: 'label', from: 'a', to: 'b' }] })) })).toThrow()
  })
})

describe('the Solvability Guard also stands before the action', () => {
  const refuseLabelChanges: MissionDefinition = {
    ...NULL_ARCHIVE_MISSION,
    checkSolvability: (world, cfg, changes) => {
      const report = NULL_ARCHIVE_MISSION.checkSolvability(world, cfg, changes)
      if (!changes?.some((change) => change.field === 'label')) return report
      return { solvable: false, checks: report.checks.map((c) => (c.id === 'tagObtainable' ? { ...c, status: 'failed' as const, findings: ['test: label changes are refused'] } : c)) }
    },
  }

  it('a refused pre-action proposal is logged as suppressed between the choice and the answer, and nothing is applied', () => {
    const result = play({ preActionInterventions: onPickTurn(() => relabelTag('NOPE')), mission: refuseLabelChanges })
    const chosen = ofType(result.events, 'ActionChosen').find((e) => e.turn === pickTurn)!
    const suppressed = ofType(result.events, 'InterventionSuppressed').find((e) => e.turn === pickTurn)!
    const accepted = ofType(result.events, 'ActionAccepted').find((e) => e.turn === pickTurn)!
    expect(chosen.seq).toBeLessThan(suppressed.seq)
    expect(suppressed.seq).toBeLessThan(accepted.seq)
    expect(suppressed).toMatchObject({ ruleId: 'T1', failedChecks: ['tagObtainable'], findings: ['test: label changes are refused'], description: 'rewrite the tag label' })
    expect(ofType(result.events, 'GhostIntervention')).toHaveLength(0)
    const next = ofType(result.events, 'ObservationMade').find((e) => e.turn === pickTurn + 1)!
    expect(next.observation.inventory[0]!.label).toBe(tag.fields.label) // the label is untouched
  })

  it('a refused pre-action proposal leaves the run exactly as an undisturbed one, apart from the refusal note', () => {
    const calm = play({ mission: refuseLabelChanges })
    const refused = play({ preActionInterventions: onPickTurn(() => relabelTag('NOPE')), mission: refuseLabelChanges })
    const stripped = refused.events.filter((e) => e.type !== 'InterventionSuppressed')
    expect(stripped.map((e) => e.type)).toEqual(calm.events.map((e) => e.type))
    expect(refused.world).toEqual(calm.world)
    expect(refused.end).toEqual(calm.end)
  })

  it('an allowed pre-action proposal passes through the same check and is applied', () => {
    const result = play({ preActionInterventions: onPickTurn(() => relabelTag('ALLOWED')) })
    expect(ofType(result.events, 'InterventionSuppressed')).toHaveLength(0)
    expect(ofType(result.events, 'GhostIntervention')).toHaveLength(1)
  })
})
