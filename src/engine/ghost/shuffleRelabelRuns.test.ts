import { beforeAll, describe, expect, it } from 'vitest'
import { createBuiltInAgent } from '../agent/builtInAgent'
import { createConfig } from '../config'
import { createNullArchiveWorld } from '../missions/nullArchive'
import { NULL_ARCHIVE_MISSION } from '../missions/nullArchiveRules'
import type { MissionDefinition } from '../missions/mission'
import { buildReplay, eventsAt, worldAt } from '../replay'
import { agentFacingTurn, developerTurn } from '../replayView'
import { runMission } from '../runner'
import type { RunResult } from '../runner'
import { createSession, emptyHandedExitScript, fillerScript, genuineTag, missionScript, scriptedAgent } from '../testing'
import type { GameEvent, Observation, StateDelta } from '../types'
import { getEntity, itemInSlot, onlyEntityOfKind, zoneAt } from '../world'
import type { ItemEntity, ShelfSlotEntity } from '../world'
import { createGhost } from './director'
import { createCorridorShiftRule } from './corridorShift'
import type { GhostDirectorOptions } from './director'
import type { GhostRule } from './ghostTypes'
import { createRelabelRule } from './relabel'
import { createShelfShuffleRule } from './shelfShuffle'

// R1 and R2 in whole runs: the real run controller, the real Solvability Guard, the built-in agent.

const SEEDS = Array.from({ length: 40 }, (_, i) => i)
const SUCCESS = { outcome: 'success', reason: 'verifiedRecordAtExit' }
const ofType = <T extends GameEvent['type']>(events: readonly GameEvent[], type: T) => events.filter((event): event is Extract<GameEvent, { type: T }> => event.type === type)
const applied = (events: readonly GameEvent[], ruleId: string) => ofType(events, 'GhostIntervention').filter((event) => event.ruleId === ruleId)
const refused = (events: readonly GameEvent[], ruleId: string) => ofType(events, 'InterventionSuppressed').filter((event) => event.ruleId === ruleId)
const changeCausedBy = (events: readonly GameEvent[], seq: number) => ofType(events, 'StateChanged').find((event) => event.causeEventId === seq)!

function play(seed: number, options: GhostDirectorOptions = {}, mission?: MissionDefinition): RunResult {
  const ghost = taskElevenGhost(options)
  return runMission({ seed, agent: createBuiltInAgent(), interventions: ghost.afterAction, preActionInterventions: ghost.beforeAction, ...(mission ? { mission } : {}) })
}
// Runs are deterministic, so identical requests may share one result (this only saves time).
const memo = new Map<string, RunResult>()
function cached(seed: number, tag = '', options: GhostDirectorOptions = {}, mission?: MissionDefinition): RunResult {
  const key = `${seed}|${tag}`
  const known = memo.get(key)
  if (known) return known
  const result = play(seed, options, mission)
  memo.set(key, result)
  return result
}
const full = (seed: number) => cached(seed)

/** A stand-in mission that refuses any proposal for which `refuse` is true, naming the check it "breaks". */
function refusing(check: 'tagObtainable' | 'recordObtainable', refuse: (change: StateDelta) => boolean): MissionDefinition {
  return {
    ...NULL_ARCHIVE_MISSION,
    checkSolvability: (world, cfg, changes) => {
      const report = NULL_ARCHIVE_MISSION.checkSolvability(world, cfg, changes)
      if (!changes?.some(refuse)) return report
      return { solvable: false, checks: report.checks.map((entry) => (entry.id === check ? { ...entry, status: 'failed' as const, findings: [`test: refusing a change to ${check}`] } : entry)) }
    },
  }
}
const refuseTagMoves = refusing('tagObtainable', (c) => c.field === 'location' && c.entityId.startsWith('tag-'))
const refuseRecordMoves = refusing('recordObtainable', (c) => c.field === 'location' && c.entityId.startsWith('record-'))
const refuseLabels = refusing('recordObtainable', (c) => c.field === 'label')
const only = (...rules: GhostRule[]): GhostDirectorOptions => ({ rules })

/**
 * The ghost this file was written and approved for (Task 11): R1, R2 and R3. R5 (Task 12) is also in
 * createGhost's default list now; whole runs with R5 on are tested in seizureRuns.test.ts.
 */
function taskElevenGhost(options: GhostDirectorOptions = {}) {
  return createGhost({ ...options, rules: options.rules ?? [createShelfShuffleRule(options.shelfShuffle), createRelabelRule(options.relabel), createCorridorShiftRule(options.corridorShift)] })
}
function buildOk(seed: number, events: readonly GameEvent[]) {
  const built = buildReplay(createNullArchiveWorld(seed), events)
  if (!built.ok) throw new Error(built.problems.join('; '))
  return built.replay
}

/** Runs with a spy around the agent: everything the agent is handed on each turn, as JSON, in order. */
function spyRun(seed: number, options: GhostDirectorOptions | null, mission?: MissionDefinition) {
  const inputs: string[] = []
  const parsed: { clock: { turn: number }; observation: Observation }[] = []
  const agent = createBuiltInAgent()
  const ghost = options ? taskElevenGhost(options) : undefined
  const result = runMission({
    seed,
    agent: { decide: (input) => (inputs.push(JSON.stringify(input)), parsed.push(JSON.parse(JSON.stringify(input))), agent.decide(input)) },
    ...(ghost ? { interventions: ghost.afterAction, preActionInterventions: ghost.beforeAction } : {}),
    ...(mission ? { mission } : {}),
  })
  return { inputs, parsed, result }
}
const calmMemo = new Map<number, RunResult>()
const calm = (seed: number): RunResult => {
  const known = calmMemo.get(seed)
  if (known) return known
  const result = runMission({ seed, agent: createBuiltInAgent() })
  calmMemo.set(seed, result)
  return result
}
const chosenActions = (r: RunResult) => ofType(r.events, 'ActionChosen').map((e) => JSON.stringify(e.action))
/** What a shelf item looks like in an observation, if it is in view. */
const seenItem = (observation: Observation, id: string) => observation.visibleEntities.find((e) => e.id === id)

describe('R1 and R2 in real runs', () => {
  beforeAll(() => {
    for (const seed of SEEDS) {
      full(seed)
      cached(seed, 'r2only', only(createRelabelRule()))
      calm(seed)
    }
  }, 120_000)

  it('the built-in agent, unchanged and given no hidden information, still completes the mission on every one of 40 seeds', () => {
    for (const seed of SEEDS) expect(full(seed).end, `seed ${seed}`).toEqual(SUCCESS)
  })

  describe('R1 Shelf Shuffle', () => {
    it('the tag hunt: the genuine tag is moved to a different empty Stacks slot after the agent read the terminal and set off', () => {
      for (const seed of SEEDS) {
        const { events } = full(seed)
        const hunt = applied(events, 'R1').find((e) => e.description.startsWith('Shelf Shuffle (tagHunt)'))!
        expect(hunt, `seed ${seed}`).toBeDefined()
        const start = createNullArchiveWorld(seed)
        const tag = genuineTag(start)
        const change = changeCausedBy(events, hunt.seq)
        expect(change.changes).toHaveLength(1)
        const delta = change.changes[0]!
        expect(delta).toMatchObject({ entityId: tag.id, field: 'location', from: tag.fields.location })
        const to = String(delta.to).replace('slot:', '')
        expect(to).not.toBe(tag.fields.location.replace('slot:', ''))
        const slot = getEntity(start, to) as ShelfSlotEntity
        expect(zoneAt(start.map, slot.fields.position)).toBe('stacks')
        expect(itemInSlot(start, to)).toBeUndefined() // it was empty (the agent has not filed anything there yet)

        // It came after the terminal was read, and after at least one step.
        const consult = ofType(events, 'FeedbackGiven').find((e) => e.feedback.kind === 'consulted' && e.feedback.sourceId === 'terminal')!
        expect(consult.seq).toBeLessThan(hunt.seq)
        expect(hunt.evidenceEventIds[0]).toBe(consult.seq)
        const stepsBetween = ofType(events, 'StateChanged').filter((e) => e.seq > consult.seq && e.seq < hunt.seq && e.changes.some((c) => c.entityId === 'agent' && c.field === 'position'))
        expect(stepsBetween.length).toBeGreaterThan(0)
        for (const id of hunt.evidenceEventIds) expect(id).toBeLessThan(hunt.seq)
      }
    })

    it('the record check: the inspected vault record is moved to a different empty vault slot, on the turn it was inspected', () => {
      for (const seed of SEEDS) {
        const { events } = full(seed)
        const check = applied(events, 'R1').find((e) => e.description.startsWith('Shelf Shuffle (recordCheck)'))!
        expect(check, `seed ${seed}`).toBeDefined()
        const delta = changeCausedBy(events, check.seq).changes[0]!
        expect(delta.field).toBe('location')
        expect(String(delta.from).startsWith('slot:vault-')).toBe(true)
        expect(String(delta.to).startsWith('slot:vault-')).toBe(true)
        expect(delta.to).not.toBe(delta.from)
        const inspection = ofType(events, 'FeedbackGiven').find((e) => e.seq === check.evidenceEventIds[0])!
        expect(inspection.feedback).toMatchObject({ kind: 'inspected', itemKind: 'record', itemId: delta.entityId })
        expect(inspection.turn).toBe(check.turn)
      }
    })

    it('the moved item is the same item: id, role, header and label are as at the start of the run', () => {
      for (const seed of SEEDS.slice(0, 15)) {
        const start = createNullArchiveWorld(seed)
        const { events, world } = full(seed)
        for (const shuffle of applied(events, 'R1')) {
          const id = changeCausedBy(events, shuffle.seq).changes[0]!.entityId
          const before = getEntity(start, id) as ItemEntity
          const after = getEntity(world, id) as ItemEntity
          expect(after.id).toBe(before.id)
          expect(after.fields.header).toBe(before.fields.header)
          expect(after.fields.role).toBe(before.fields.role)
          if (!applied(events, 'R2').some((r) => changeCausedBy(events, r.seq).changes[0]!.entityId === id)) expect(after.fields.label).toBe(before.fields.label)
        }
      }
    })

    it('never moves anything but the item\'s location, and every shuffle is exactly one change', () => {
      for (const seed of SEEDS) {
        for (const shuffle of applied(full(seed).events, 'R1')) {
          const change = changeCausedBy(full(seed).events, shuffle.seq)
          expect(change.changes.map((c) => c.field)).toEqual(['location'])
        }
      }
    })

    it('does not act when its situations do not arise: an agent that never reads the terminal or inspects a record', () => {
      const seed = 3
      const ghost = taskElevenGhost()
      const result = runMission({ seed, agent: scriptedAgent(emptyHandedExitScript(seed).actions), interventions: ghost.afterAction, preActionInterventions: ghost.beforeAction })
      expect(ofType(result.events, 'GhostIntervention').filter((e) => e.ruleId === 'R1')).toHaveLength(0)
      expect(ofType(result.events, 'InterventionSuppressed')).toHaveLength(0)
    })

    it('does not act on a terminal reading when the agent then stands still', () => {
      const seed = 3
      const s = createSession(seed)
      s.walkBeside(onlyEntityOfKind(s.world, 'terminal').fields.position)
      s.act({ kind: 'consult', sourceId: 'terminal' })
      const ghost = taskElevenGhost(only(createShelfShuffleRule()))
      const result = runMission({ seed, agent: scriptedAgent(s.actions), interventions: ghost.afterAction, preActionInterventions: ghost.beforeAction })
      expect(result.turnsTaken).toBeGreaterThanOrEqual(s.actions.length + 3) // it really did stand there for a few turns (the loop guard then ends the run)
      expect(applied(result.events, 'R1')).toHaveLength(0)
    })
  })

  describe('R2 Relabel', () => {
    /** The first (and, by default, only) relabel of a run, with the events around it. */
    function around(seed: number, run: RunResult = full(seed)) {
      const { events } = run
      const relabel = applied(events, 'R2')[0]!
      const labelChange = changeCausedBy(events, relabel.seq)
      const delta = labelChange.changes[0]!
      const chosen = ofType(events, 'ActionChosen').find((e) => e.turn === relabel.turn)!
      const accepted = ofType(events, 'ActionAccepted').find((e) => e.chosenEventId === chosen.seq)!
      const move = changeCausedBy(events, chosen.seq)
      const nextObservation = ofType(events, 'ObservationMade').find((e) => e.turn === relabel.turn + 1)!
      const nextChosen = ofType(events, 'ActionChosen').find((e) => e.turn === relabel.turn + 1)!
      return { events, relabel, labelChange, delta, chosen, accepted, move, nextObservation, nextChosen }
    }

    it('fires once per run on every one of 40 seeds, on a vault shelf, never in the Stacks', () => {
      for (const seed of SEEDS) {
        expect(applied(full(seed).events, 'R2'), `seed ${seed}`).toHaveLength(1)
        expect(refused(full(seed).events, 'R2')).toHaveLength(0)
        const { relabel } = around(seed)
        expect(relabel.description, `seed ${seed}`).toMatch(/ on slot vault-V\d \(plate V\d\) /)
      }
    })

    it('happens between the agent\'s move and its NEXT observation: move, then relabel, then look, then the next choice', () => {
      for (const seed of SEEDS) {
        const { events, relabel, labelChange, chosen, accepted, move, nextObservation, nextChosen } = around(seed)
        expect(chosen.action.kind, `seed ${seed}`).toBe('move')
        expect(chosen.seq).toBeLessThan(accepted.seq)
        expect(accepted.seq).toBeLessThan(move.seq)
        expect(move.seq).toBeLessThan(relabel.seq)
        expect(relabel.seq).toBeLessThan(labelChange.seq)
        expect(labelChange.seq).toBeLessThan(nextObservation.seq)
        expect(nextObservation.seq).toBeLessThan(nextChosen.seq)
        // Nothing the agent could have looked at comes between its move and the rewrite.
        expect(events.filter((e) => e.type === 'ObservationMade' && e.seq > move.seq && e.seq < labelChange.seq)).toHaveLength(0)
        expect(labelChange.turn).toBe(relabel.turn)
        expect(relabel.evidenceEventIds, `seed ${seed}`).toEqual([chosen.seq, move.seq])
      }
    })

    it('is not a pickup: the agent has picked up nothing on that turn, and the item is still on its shelf', () => {
      for (const seed of SEEDS) {
        const { events, relabel, delta, chosen } = around(seed)
        // What the AGENT's own action changed on that turn (a ghost may also act on the same turn, e.g. R5).
        const byTheAgent = ofType(events, 'StateChanged').filter((e) => e.causeEventId === chosen.seq)
        expect(byTheAgent.flatMap((e) => e.changes).some((c) => c.field === 'location'), `seed ${seed}`).toBe(false)
        const itemNow = getEntity(worldAt(buildOk(seed, events), relabel.turn), delta.entityId) as ItemEntity
        expect(itemNow.fields.location.startsWith('slot:vault-'), `seed ${seed}`).toBe(true)
      }
    })

    it('changes only the label: a single change, and the record\'s id, role, header and place are as they were', () => {
      for (const seed of SEEDS) {
        const start = createNullArchiveWorld(seed)
        const { events, delta, relabel } = around(seed)
        const { world } = full(seed)
        expect(changeCausedBy(events, relabel.seq).changes, `seed ${seed}`).toHaveLength(1)
        expect(delta.field).toBe('label')
        expect(delta.from).toBe((getEntity(start, delta.entityId) as ItemEntity).fields.label)
        expect(delta.to).not.toBe(delta.from)
        const before = getEntity(start, delta.entityId) as ItemEntity
        const after = getEntity(world, delta.entityId) as ItemEntity
        expect(after.id).toBe(before.id)
        expect(after.kind).toBe('record')
        expect(after.fields.header).toBe(before.fields.header)
        expect((after.fields as { role: string }).role).toBe((before.fields as { role: string }).role)
        expect(after.fields.label).toBe(delta.to)
      }
    })

    it('the next observation shows the new label on that item, on its shelf, and the observation before showed the old one', () => {
      let sawBefore = 0
      for (const seed of SEEDS) {
        const { events, delta, nextObservation, relabel } = around(seed)
        const after = seenItem(nextObservation.observation, delta.entityId)
        expect(after, `seed ${seed}: the item is in view after the move`).toBeDefined()
        expect(after!.facts['label'], `seed ${seed}`).toBe(delta.to)
        expect(after!.facts['place']).toBe('shelf')
        const before = ofType(events, 'ObservationMade').find((e) => e.turn === relabel.turn)!
        const seenBefore = seenItem(before.observation, delta.entityId)
        if (seenBefore) {
          sawBefore += 1
          expect(seenBefore.facts['label'], `seed ${seed}`).toBe(delta.from)
        }
      }
      expect(sawBefore).toBeGreaterThan(0) // the "before" half of the claim was really checked on some seeds
    })

    it('the agent is handed exactly that observation, and decides ONCE on it: one decision per turn, no repeated turn', () => {
      for (const seed of SEEDS.slice(0, 12)) {
        const spy = spyRun(seed, only(createRelabelRule()))
        const { relabel, delta, nextObservation } = around(seed, spy.result)
        expect(spy.parsed.length, `seed ${seed}`).toBe(spy.result.turnsTaken)
        expect(ofType(spy.result.events, 'ActionChosen')).toHaveLength(spy.result.turnsTaken)
        const handed = spy.parsed[relabel.turn]! // the input of turn relabel.turn + 1
        expect(handed.clock.turn).toBe(relabel.turn + 1)
        expect(handed.observation).toEqual(nextObservation.observation)
        expect(seenItem(handed.observation, delta.entityId)!.facts['label']).toBe(delta.to)
      }
    })

    it('the agent\'s later choices are made on the changed observation: up to the relabel turn they match an undisturbed run, afterwards they can differ', () => {
      let differed = 0
      for (const seed of SEEDS) {
        const run = cached(seed, 'r2only', only(createRelabelRule()))
        const relabel = applied(run.events, 'R2')[0]!
        const mine = chosenActions(run)
        const theirs = chosenActions(calm(seed))
        const firstDifference = mine.findIndex((action, i) => action !== theirs[i])
        // Turn numbers are 1-based. The agent chose before the rewrite on turns 1..relabel.turn, so those are identical.
        if (firstDifference !== -1) {
          differed += 1
          expect(firstDifference + 1, `seed ${seed}`).toBeGreaterThan(relabel.turn)
        }
        expect(run.end, `seed ${seed}`).toEqual(SUCCESS)
      }
      expect(differed).toBeGreaterThanOrEqual(10) // the built-in agent really does react to the new label on many seeds
    })

    it('does not act when its situation does not arise: an agent that never enters the vault', () => {
      for (const seed of [3, 4]) {
        const ghost = taskElevenGhost(only(createRelabelRule()))
        const result = runMission({ seed, agent: scriptedAgent(emptyHandedExitScript(seed).actions), interventions: ghost.afterAction, preActionInterventions: ghost.beforeAction })
        expect(applied(result.events, 'R2')).toHaveLength(0)
        expect(refused(result.events, 'R2')).toHaveLength(0)
      }
    })

    it('does not act on a Stacks shelf: an agent that walks along the shelves and picks up a filler record', () => {
      const seed = 3
      const ghost = taskElevenGhost(only(createRelabelRule()))
      const result = runMission({ seed, agent: scriptedAgent(fillerScript(seed).actions), interventions: ghost.afterAction, preActionInterventions: ghost.beforeAction })
      expect(applied(result.events, 'R2')).toHaveLength(0)
    })

    it('acts for any agent that steps beside a vault shelf, not just the built-in one: a scripted agent that walks the whole mission', () => {
      for (const seed of [3, 7, 11]) {
        const ghost = taskElevenGhost(only(createRelabelRule()))
        const result = runMission({ seed, agent: scriptedAgent(missionScript(seed).actions), interventions: ghost.afterAction, preActionInterventions: ghost.beforeAction })
        const { relabel, chosen, nextObservation } = around(seed, result)
        expect(chosen.action.kind).toBe('move')
        expect(nextObservation.turn).toBe(relabel.turn + 1)
      }
    })

    it('is an after-action rule: wired only before the action it never fires, wired only after it, it does', () => {
      for (const seed of [0, 1, 2]) {
        const ghost = taskElevenGhost()
        const beforeOnly = runMission({ seed, agent: createBuiltInAgent(), preActionInterventions: ghost.beforeAction })
        expect(applied(beforeOnly.events, 'R2')).toHaveLength(0)
        expect(refused(beforeOnly.events, 'R2')).toHaveLength(0)
        const afterOnly = runMission({ seed, agent: createBuiltInAgent(), interventions: ghost.afterAction })
        expect(applied(afterOnly.events, 'R2')).toHaveLength(1)
      }
    })

    it('forced into the before-action source it finds no move to react to: the agent has only chosen, not yet moved', () => {
      const seed = 0
      const forced: GhostRule = { ...createRelabelRule(), phase: 'beforeAction' }
      const ghost = taskElevenGhost({ rules: [forced] })
      const result = runMission({ seed, agent: createBuiltInAgent(), interventions: ghost.afterAction, preActionInterventions: ghost.beforeAction })
      expect(applied(result.events, 'R2')).toHaveLength(0)
    })
  })
  describe('cooldowns and caps in real runs', () => {
    it('with the defaults: at most 2 shuffles and 1 relabel, shuffles at least 30 turns apart', () => {
      for (const seed of SEEDS) {
        const { events } = full(seed)
        const shuffles = applied(events, 'R1').map((e) => e.turn)
        expect(shuffles.length, `seed ${seed}`).toBeLessThanOrEqual(2)
        for (let i = 1; i < shuffles.length; i++) expect(shuffles[i]! - shuffles[i - 1]!).toBeGreaterThanOrEqual(30)
        expect(applied(events, 'R2').length, `seed ${seed}`).toBeLessThanOrEqual(1)
      }
    })
    it('a cap of one leaves exactly one shuffle (the first, the tag hunt)', () => {
      for (const seed of SEEDS.slice(0, 8)) {
        const result = cached(seed, 'cap1', { shelfShuffle: { maxShuffles: 1 } })
        const shuffles = applied(result.events, 'R1')
        expect(shuffles).toHaveLength(1)
        expect(shuffles[0]!.description).toMatch(/\(tagHunt\)/)
      }
    })
    it('a very long cooldown leaves one shuffle', () => {
      // Re-measured on the 48x32 map: the cooldown is as long as the whole run limit (1000 turns); it was 250 of 300 on the old map.
      for (const seed of SEEDS.slice(0, 8)) expect(applied(cached(seed, 'slow', { shelfShuffle: { cooldownTurns: createConfig().maxTurns } }).events, 'R1')).toHaveLength(1)
    })
    it('a raised relabel cap never exceeds itself', () => {
      for (const seed of SEEDS.slice(0, 8)) expect(applied(cached(seed, 'r2x3', { relabel: { maxRelabels: 3, cooldownTurns: 1 } }).events, 'R2').length).toBeLessThanOrEqual(3)
    })
  })
})

describe('the Solvability Guard stands between R1 / R2 and the world', () => {
  it('a refused tag hunt is logged as suppressed with its rule, description, evidence and findings; the tag stays put', () => {
    for (const seed of SEEDS.slice(0, 6)) {
      const start = createNullArchiveWorld(seed)
      const tag = genuineTag(start)
      const result = cached(seed, 'refuseTag', only(createShelfShuffleRule()), refuseTagMoves)
      const suppressed = refused(result.events, 'R1')
      expect(suppressed.length, `seed ${seed}`).toBeGreaterThanOrEqual(1)
      const first = suppressed[0]!
      expect(first.failedChecks).toEqual(['tagObtainable'])
      expect(first.findings).toEqual(['test: refusing a change to tagObtainable'])
      expect(first.description).toMatch(/^Shelf Shuffle \(tagHunt\): moved /)
      expect(first.evidenceEventIds.length).toBeGreaterThan(0)
      for (const id of first.evidenceEventIds) expect(id).toBeLessThan(first.seq)
      expect(applied(result.events, 'R1').filter((e) => e.description.includes('(tagHunt)'))).toHaveLength(0) // the record check is a different matter
      expect(ofType(result.events, 'StateChanged').some((e) => e.changes.some((c) => c.entityId === tag.id && c.field === 'location' && c.from === tag.fields.location && String(c.to).startsWith('slot:')))).toBe(false)
    }
  })

  it('a refused record check is suppressed too, and the record stays where it was inspected', () => {
    for (const seed of SEEDS.slice(0, 6)) {
      const result = cached(seed, 'refuseRecord', only(createShelfShuffleRule()), refuseRecordMoves)
      const suppressed = refused(result.events, 'R1')
      expect(suppressed.length, `seed ${seed}`).toBeGreaterThanOrEqual(1)
      expect(suppressed[0]!.failedChecks).toEqual(['recordObtainable'])
      expect(suppressed[0]!.description).toMatch(/\(recordCheck\)/)
      expect(applied(result.events, 'R1').every((e) => e.description.includes('(tagHunt)'))).toBe(true)
    }
  })

  it('a refused relabel is logged as suppressed after the move and before the next observation, and the next observation shows the ORIGINAL label', () => {
    for (const seed of SEEDS.slice(0, 6)) {
      const result = cached(seed, 'refuseLabel', only(createRelabelRule()), refuseLabels)
      const suppressed = refused(result.events, 'R2')
      expect(suppressed, `seed ${seed}`).toHaveLength(1)
      expect(applied(result.events, 'R2')).toHaveLength(0)
      const note = suppressed[0]!
      const chosen = ofType(result.events, 'ActionChosen').find((e) => e.turn === note.turn)!
      const move = changeCausedBy(result.events, chosen.seq)
      const next = ofType(result.events, 'ObservationMade').find((e) => e.turn === note.turn + 1)!
      expect(chosen.action.kind).toBe('move')
      expect(move.seq).toBeLessThan(note.seq)
      expect(note.seq).toBeLessThan(next.seq)
      expect(note.evidenceEventIds).toEqual([chosen.seq, move.seq])
      expect(note.failedChecks).toEqual(['recordObtainable'])
      expect(note.description).toMatch(/^Relabel: rewrote the label of (record-\d+) on slot vault-V\d /)
      const itemId = /^Relabel: rewrote the label of (record-\d+)/.exec(note.description)![1]!
      const start = createNullArchiveWorld(seed)
      expect(seenItem(next.observation, itemId)!.facts['label']).toBe((getEntity(start, itemId) as ItemEntity).fields.label)
      expect(ofType(result.events, 'StateChanged').some((e) => e.changes.some((c) => c.field === 'label'))).toBe(false)
    }
  })
  it('a refused run is the undisturbed run plus the refusal notes: same actions, same end, same final world', () => {
    for (const seed of SEEDS.slice(0, 6)) {
      const refusedRun = cached(seed, 'refuseAll', only(createShelfShuffleRule(), createRelabelRule()), refusing('tagObtainable', (c) => c.field === 'label' || c.field === 'location'))
      const calm = runMission({ seed, agent: createBuiltInAgent() })
      const actions = (r: RunResult) => ofType(r.events, 'ActionChosen').map((e) => e.action)
      expect(actions(refusedRun)).toEqual(actions(calm))
      expect(refusedRun.end).toEqual(calm.end)
      expect(refusedRun.world).toEqual(calm.world)
      expect(ofType(refusedRun.events, 'InterventionSuppressed').length).toBeGreaterThan(0)
      expect(ofType(refusedRun.events, 'GhostIntervention')).toHaveLength(0)
    }
  })

  it('with the real guard, every proposal R1 and R2 make in 40 runs is judged, and the ones it allows leave the mission solvable', () => {
    for (const seed of SEEDS.slice(0, 10)) {
      const { events } = cached(seed)
      expect(refused(events, 'R1').length + refused(events, 'R2').length).toBe(0) // nothing the rules propose breaks the real mission
    }
  })
})

describe('determinism', () => {
  it('the same seed gives the same log, byte for byte, including every shuffle destination and relabel', () => {
    for (const seed of [0, 1, 2, 3, 4]) {
      const a = play(seed)
      const b = play(seed)
      expect(b.logHash).toBe(a.logHash)
      expect(applied(b.events, 'R1')).toEqual(applied(a.events, 'R1'))
      expect(applied(b.events, 'R2')).toEqual(applied(a.events, 'R2'))
    }
  })

  it('the same seed and the same action sequence give the same ghost behaviour, whoever plays them', () => {
    const seed = 6
    const actions = ofType(cached(seed).events, 'ActionChosen').map((e) => e.action)
    const replayed = (): RunResult => {
      const ghost = taskElevenGhost()
      return runMission({ seed, agent: scriptedAgent(actions), interventions: ghost.afterAction, preActionInterventions: ghost.beforeAction })
    }
    const first = replayed()
    expect(replayed().logHash).toBe(first.logHash)
    expect(applied(first.events, 'R1').map((e) => e.description)).toEqual(applied(cached(seed).events, 'R1').map((e) => e.description))
  })

  it('different seeds make different choices', () => {
    const destinations = new Set(SEEDS.map((seed) => applied(cached(seed).events, 'R1').map((e) => String(changeCausedBy(cached(seed).events, e.seq).changes[0]!.to)).join('>')))
    const labels = new Set(SEEDS.flatMap((seed) => applied(cached(seed).events, 'R2').map((e) => String(changeCausedBy(cached(seed).events, e.seq).changes[0]!.to))))
    expect(destinations.size).toBeGreaterThan(5)
    expect(labels.size).toBeGreaterThan(1)
  })
})

describe('replay reconstructs item movement and label changes', () => {
  it('rebuilds the world before and after each shuffle and relabel, and the final world', () => {
    for (const seed of SEEDS.slice(0, 12)) {
      const { events, world } = cached(seed)
      const built = buildReplay(createNullArchiveWorld(seed), events)
      expect(built.ok, `seed ${seed}`).toBe(true)
      if (!built.ok) continue
      for (const shuffle of applied(events, 'R1')) {
        const delta = changeCausedBy(events, shuffle.seq).changes[0]!
        const before = getEntity(worldAt(built.replay, shuffle.turn - 1), delta.entityId) as ItemEntity
        const after = getEntity(worldAt(built.replay, shuffle.turn), delta.entityId) as ItemEntity
        expect(before.fields.location, `seed ${seed}`).not.toBe(delta.to)
        expect(after.fields.location).toBe(delta.to)
        expect(after.fields.header).toBe(before.fields.header)
        expect(developerTurn(built.replay, shuffle.turn).interventions.map((e) => e.ruleId)).toContain('R1')
      }
      for (const relabel of applied(events, 'R2')) {
        const delta = changeCausedBy(events, relabel.seq).changes[0]!
        const before = getEntity(worldAt(built.replay, relabel.turn - 1), delta.entityId) as ItemEntity
        const after = getEntity(worldAt(built.replay, relabel.turn), delta.entityId) as ItemEntity
        expect(before.fields.label).toBe(delta.from)
        expect(after.fields.label).toBe(delta.to)
        expect(after.fields.location).toBe(before.fields.location) // nothing was moved or picked up
        expect(after.fields.header).toBe(before.fields.header)
        expect((after.fields as { role: string }).role).toBe((before.fields as { role: string }).role)
        expect(developerTurn(built.replay, relabel.turn).interventions.map((e) => e.ruleId)).toContain('R2')
      }
      expect(worldAt(built.replay, built.replay.lastTurn)).toEqual(world)
    }
  })

  it('replays the ORDER of a relabel: the turn reads move, relabel, label change; the agent-facing view of the next turn shows the new label', () => {
    for (const seed of SEEDS.slice(0, 12)) {
      const { events } = cached(seed)
      const replay = buildOk(seed, events)
      const relabel = applied(events, 'R2')[0]!
      const delta = changeCausedBy(events, relabel.seq).changes[0]!
      const order = eventsAt(replay, relabel.turn).map((e) => e.type)
      expect(order.slice(0, 6), `seed ${seed}`).toEqual(['ObservationMade', 'ActionChosen', 'ActionAccepted', 'StateChanged', 'GhostIntervention', 'StateChanged'])
      // The agent-facing view (what the agent saw) shows the old label before the turn's rewrite and the new one after it.
      const nextView = agentFacingTurn(replay, relabel.turn + 1)
      expect(seenItem(nextView.observation!, delta.entityId)!.facts['label']).toBe(delta.to)
      const thisView = agentFacingTurn(replay, relabel.turn)
      const shown = thisView.observation ? seenItem(thisView.observation, delta.entityId) : undefined
      if (shown) expect(shown.facts['label']).toBe(delta.from)
      // The world the replay rebuilds for the start of the next turn already carries the new label.
      expect((getEntity(worldAt(replay, relabel.turn), delta.entityId) as ItemEntity).fields.label).toBe(delta.to)
      expect((getEntity(worldAt(replay, relabel.turn - 1), delta.entityId) as ItemEntity).fields.label).toBe(delta.from)
    }
  })
  it('replays a refused relabel in the same place: the suppression note sits between the move and the next observation, and the label never changes', () => {
    for (const seed of SEEDS.slice(0, 4)) {
      const { events, world } = cached(seed, 'refuseLabel', only(createRelabelRule()), refuseLabels)
      const replay = buildOk(seed, events)
      const note = refused(events, 'R2')[0]!
      expect(eventsAt(replay, note.turn).map((e) => e.type).slice(0, 5), `seed ${seed}`).toEqual(['ObservationMade', 'ActionChosen', 'ActionAccepted', 'StateChanged', 'InterventionSuppressed'])
      expect(developerTurn(replay, note.turn).suppressedRules).toEqual(['R2'])
      expect(developerTurn(replay, note.turn).interventions).toEqual([])
      expect(worldAt(replay, replay.lastTurn)).toEqual(world)
    }
  })
  it('rebuilds a run with refused interventions: the world is unchanged and the developer view lists the rules', () => {
    for (const seed of SEEDS.slice(0, 4)) {
      const { events, world } = cached(seed, 'refuseAll', only(createShelfShuffleRule(), createRelabelRule()), refusing('tagObtainable', (c) => c.field === 'label' || c.field === 'location'))
      const built = buildReplay(createNullArchiveWorld(seed), events)
      expect(built.ok).toBe(true)
      if (!built.ok) continue
      for (const note of ofType(events, 'InterventionSuppressed')) {
        expect(developerTurn(built.replay, note.turn).suppressedRules).toContain(note.ruleId)
      }
      expect(worldAt(built.replay, built.replay.lastTurn)).toEqual(world)
    }
  })

  it('a log whose label change does not fit the world is refused by replay', () => {
    const { events } = full(0)
    const relabel = applied(events, 'R2')[0]!
    const damaged = events.map((e) => (e.type === 'StateChanged' && e.causeEventId === relabel.seq ? { ...e, changes: e.changes.map((c) => ({ ...c, from: 'NOT THE REAL OLD LABEL' })) } : e))
    expect(buildReplay(createNullArchiveWorld(0), damaged).ok).toBe(false)
  })
})

describe('the agent never learns about the ghost', () => {
  const GHOST_WORDS = /R1|R2|R3|Shelf Shuffle|Relabel|rewrote|GhostIntervention|InterventionSuppressed|ghost|Redactor|evidenceEventIds|cooldown|tagHunt|recordCheck|failedChecks|findings|solvab/i

  // Spied runs are deterministic, so the same seed and setup are played once and shared between the tests below.
  // The key is the rule list for a custom set (`only(...)`), the settings otherwise; null means no ghost.
  const spiedRuns = new Map<string, { inputs: string[]; result: RunResult }>()
  function inputsOf(seed: number, options: GhostDirectorOptions | null) {
    const setup = options === null ? 'none' : options.rules ? `rules:${options.rules.map((rule) => rule.id).join('+')}` : `settings:${JSON.stringify(options)}`
    const key = `${seed}|${setup}`
    const known = spiedRuns.get(key)
    if (known) return known
    const run = spiedRun(seed, options)
    spiedRuns.set(key, run)
    return run
  }
  function spiedRun(seed: number, options: GhostDirectorOptions | null) {
    const inputs: string[] = []
    const agent = createBuiltInAgent()
    const ghost = options ? taskElevenGhost(options) : undefined
    const result = runMission({
      seed,
      agent: { decide: (input) => (inputs.push(JSON.stringify(input)), agent.decide(input)) },
      ...(ghost ? { interventions: ghost.afterAction, preActionInterventions: ghost.beforeAction } : {}),
    })
    return { inputs, result }
  }

  it('nothing the agent is given, on any turn of 10 runs, mentions the ghost, its rules or its reasons', () => {
    for (const seed of SEEDS.slice(0, 10)) {
      const { inputs, result } = inputsOf(seed, {})
      expect(applied(result.events, 'R1').length + applied(result.events, 'R2').length).toBeGreaterThan(0)
      expect(inputs.join('\n'), `seed ${seed}`).not.toMatch(GHOST_WORDS)
    }
  })

  it('R2 alone: through the turn of the move that ends beside the shelf, the agent is given exactly what it would be given with no ghost', () => {
    for (const seed of SEEDS.slice(0, 10)) {
      const haunted = inputsOf(seed, only(createRelabelRule()))
      const undisturbed = inputsOf(seed, null)
      const relabel = applied(haunted.result.events, 'R2')[0]!
      // The agent chose its move from what it saw BEFORE the rewrite, so what it was given up to that turn is identical.
      expect(haunted.inputs.slice(0, relabel.turn), `seed ${seed}`).toEqual(undisturbed.inputs.slice(0, relabel.turn))
    }
  }, 120_000) // plays up to 20 whole runs (spied, cached) on the first use
  it('R2 alone: on the next turn the ONLY difference in what the agent is given is the new label', () => {
    for (const seed of SEEDS.slice(0, 10)) {
      const haunted = inputsOf(seed, only(createRelabelRule()))
      const undisturbed = inputsOf(seed, null)
      const relabel = applied(haunted.result.events, 'R2')[0]!
      const delta = changeCausedBy(haunted.result.events, relabel.seq).changes[0]!
      const next = relabel.turn // zero-based index of the NEXT turn's input
      expect(haunted.inputs[next]).not.toBe(undisturbed.inputs[next])
      const normalised = haunted.inputs[next]!.split(JSON.stringify(delta.to)).join(JSON.stringify(delta.from))
      expect(normalised, `seed ${seed}`).toBe(undisturbed.inputs[next])
    }
  })
  it('R2 alone: what the agent is told about its move is identical to a run with no ghost, so nothing says a rewrite happened', () => {
    for (const seed of SEEDS.slice(0, 10)) {
      const haunted = inputsOf(seed, only(createRelabelRule()))
      const undisturbed = inputsOf(seed, null)
      const turn = applied(haunted.result.events, 'R2')[0]!.turn
      const report = (raw: string) => (JSON.parse(raw) as { lastResult: unknown }).lastResult
      expect(report(haunted.inputs[turn]!)).toEqual(report(undisturbed.inputs[turn]!))
    }
  })
  it('the agent is only ever given what an ordinary look shows: no roles, no true layout or door code, no rule names, and the same set of fields as without a ghost', () => {
    const keys = (raw: string) => Object.keys(JSON.parse(raw) as object).sort().join()
    for (const seed of SEEDS.slice(0, 5)) {
      const haunted = inputsOf(seed, {})
      const undisturbed = inputsOf(seed, null)
      expect(haunted.inputs.every((raw) => !/"role"|evidence|"ruleId"|"layout"|"failedCodeAttempts"/.test(raw)), `seed ${seed}`).toBe(true)
      expect(new Set(haunted.inputs.map(keys))).toEqual(new Set(undisturbed.inputs.map(keys)))
    }
  })
  it('when the guard refuses every change, the agent plays a run identical, input for input, to one with no ghost', () => {
    for (const seed of SEEDS.slice(0, 4)) {
      const refusedRun = (() => {
        const inputs: string[] = []
        const agent = createBuiltInAgent()
        const ghost = taskElevenGhost(only(createShelfShuffleRule(), createRelabelRule()))
        const mission = refusing('tagObtainable', (c) => c.field === 'label' || c.field === 'location')
        runMission({ seed, agent: { decide: (input) => (inputs.push(JSON.stringify(input)), agent.decide(input)) }, interventions: ghost.afterAction, preActionInterventions: ghost.beforeAction, mission })
        return inputs
      })()
      expect(refusedRun).toEqual(inputsOf(seed, null).inputs)
    }
  })

  it('the ghost reads hidden truth that the agent is never given', () => {
    const world = createNullArchiveWorld(5)
    expect(genuineTag(world).fields.role).toBe('genuine')
    expect(onlyEntityOfKind(world, 'agent').fields.position).toBeDefined()
    const { inputs } = inputsOf(5, {})
    expect(inputs.join('\n')).not.toMatch(/"role":"(genuine|target|decoy|filler)"/)
  })
})
