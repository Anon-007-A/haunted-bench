import { describe, expect, it } from 'vitest'
import { createBuiltInAgent } from '../agent/builtInAgent'
import { createConfig } from '../config'
import { createNullArchiveWorld } from '../missions/nullArchive'
import { NULL_ARCHIVE_MISSION } from '../missions/nullArchiveRules'
import type { MissionDefinition } from '../missions/mission'
import { runMission } from '../runner'
import type { RunResult } from '../runner'
import { createSession, genuineTag, patchFields, scriptedAgent, slotIdOfItem, teleport, VAULT_INSIDE } from '../testing'
import type { Action, GameEvent } from '../types'
import { getEntity } from '../world'
import { createGhost } from './director'
import type { GhostDirectorOptions } from './director'
import { createSeizureRule } from './seizure'

// Regression tests for three problems found after Task 12's first review:
//   1. A seizure triggered by sheltering landed on the same turn the loop guard ended the run, so the agent
//      never got the chance to react to it.
//   2. On seeds 36 and 59 (every rule on, default settings) the agent never found the ledger: after the
//      corridor shifted and the tag was seized it kept re-checking places it had already seen and ended in a loop.
//   3. Recovery must be dependable with every rule on.

const ofType = <T extends GameEvent['type']>(events: readonly GameEvent[], type: T) => events.filter((event): event is Extract<GameEvent, { type: T }> => event.type === type)
const seizures = (events: readonly GameEvent[]) => ofType(events, 'GhostIntervention').filter((e) => e.ruleId === 'R5')
const SHELTER: Action = { kind: 'shelter' }
const repeat = (action: Action, times: number): Action[] => Array.from({ length: times }, () => action)

function play(seed: number, agent: { decide(input: never): Action }, options: GhostDirectorOptions, extra: { mission?: MissionDefinition; config?: ReturnType<typeof createConfig> } = {}): RunResult {
  const ghost = createGhost(options)
  return runMission({ seed, agent: agent as never, interventions: ghost.afterAction, preActionInterventions: ghost.beforeAction, ...extra })
}

/**
 * The built-in agent, made to shelter five times in a row as soon as the genuine tag is in its hands (the test
 * harness knows which tag is genuine; the agent does not, and is not told). It is asked every turn as usual, so
 * its memory keeps up; on those five turns its choice is replaced by `shelter`.
 */
function sheltersOnceItHasTheTag(seed: number) {
  const tagId = genuineTag(createNullArchiveWorld(seed)).id
  const agent = createBuiltInAgent()
  let sheltered = 0
  let startedOn: number | undefined
  return {
    get startedOn() {
      return startedOn
    },
    decide(input: Parameters<typeof agent.decide>[0]): Action {
      const own = agent.decide(input)
      const holding = input.observation.inventory.some((item) => item.id === tagId)
      if (holding && sheltered < 5) {
        if (sheltered === 0) startedOn = input.clock.turn
        sheltered += 1
        return SHELTER
      }
      return own
    },
  }
}

describe('1. a seizure set off by sheltering is not swallowed by the loop guard', () => {
  it.each([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])('seed %i (R5 alone, default settings and config): the seizure on the fifth shelter is followed by recovery and a finished mission', (seed) => {
    const agent = sheltersOnceItHasTheTag(seed)
    const result = play(seed, agent, { rules: [createSeizureRule()] })
    const first = seizures(result.events)[0]!
    expect(first.description).toMatch(/^Seizure \(sheltering\)/)
    expect(first.turn).toBe(agent.startedOn! + 4) // the fifth shelter
    expect(ofType(result.events, 'LoopDetected'), 'no loop is declared on the turn the world was changed').toEqual([])
    // It got the tag back by itself, from Lost Property, and finished.
    const tagId = genuineTag(createNullArchiveWorld(seed)).id
    const back = ofType(result.events, 'StateChanged').find((e) => e.turn > first.turn && e.changes.some((c) => c.entityId === tagId && c.from === 'lostProperty' && c.to === 'held'))
    expect(back, 'the tag is picked up again from Lost Property').toBeDefined()
    expect(result.end).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
  })

  it('with every rule on, the shelter seizure never coincides with the end of the run (seeds 0-9)', () => {
    for (let seed = 0; seed < 10; seed++) {
      const result = play(seed, sheltersOnceItHasTheTag(seed), {})
      const first = seizures(result.events)[0]!
      expect(first.description, `seed ${seed}`).toMatch(/^Seizure \(sheltering\)/)
      expect(result.turnsTaken, `seed ${seed}`).toBeGreaterThan(first.turn)
      expect(['loop', 'stall'], `seed ${seed}`).not.toContain(result.end.reason)
    }
    // Runs are ~230-650 turns long on the 48x32 map (5 s was enough on the old 20x14 map): ten full runs need a longer timeout.
  }, 60_000)

  describe('genuine loops are still caught (default config)', () => {
    const seed = 5
    const tagPickup = (() => {
      const s = createSession(seed)
      const tag = genuineTag(s.world)
      s.walkBeside((getEntity(s.world, slotIdOfItem(tag))!.fields as { position: { x: number; y: number } }).position)
      s.act({ kind: 'pickUp', targetId: tag.id })
      return s.actions
    })()

    it('sheltering forever with nothing worth taking: a loop on the fifth shelter, as before', () => {
      const result = play(seed, scriptedAgent(repeat(SHELTER, 40)), { rules: [createSeizureRule()] })
      expect(seizures(result.events)).toEqual([])
      expect(result.end).toEqual({ outcome: 'timeout', reason: 'loop' })
      expect(result.turnsTaken).toBe(5)
    })
    it('sheltering forever while holding the tag: the tag is taken on the fifth shelter, and the loop is caught five turns later, when nothing changes any more', () => {
      const P = tagPickup.length
      const result = play(seed, scriptedAgent([...tagPickup, ...repeat(SHELTER, 40)]), { rules: [createSeizureRule()] })
      expect(seizures(result.events).map((e) => e.turn)).toEqual([P + 5])
      expect(result.end).toEqual({ outcome: 'timeout', reason: 'loop' })
      expect(result.turnsTaken).toBe(P + 10)
      expect(ofType(result.events, 'LoopDetected')).toHaveLength(1)
    })
    it('a REFUSED seizure changes nothing, so it does not hold the loop off: the loop is caught on the fifth shelter', () => {
      // The agent is shut in the locked vault with the tag; the guard refuses to take it.
      const lockedIn: MissionDefinition = {
        ...NULL_ARCHIVE_MISSION,
        createWorld: (s) => {
          const world = createNullArchiveWorld(s)
          return patchFields(teleport(world, VAULT_INSIDE), genuineTag(world).id, { location: 'held' })
        },
      }
      const result = play(7, scriptedAgent(repeat(SHELTER, 40)), { rules: [createSeizureRule()] }, { mission: lockedIn })
      expect(ofType(result.events, 'InterventionSuppressed').map((e) => e.turn)).toEqual([5])
      expect(seizures(result.events)).toEqual([])
      expect(result.end).toEqual({ outcome: 'timeout', reason: 'loop' })
      expect(result.turnsTaken).toBe(5)
    })
    it('an intervention that is APPLIED but changes nothing does not hold the loop off either', () => {
      const nothing = () => [{ ruleId: 'T0', description: 'an intervention with no changes', evidenceEventIds: [], deltas: [] }]
      const result = runMission({ seed, agent: scriptedAgent(repeat(SHELTER, 40)), interventions: nothing })
      expect(ofType(result.events, 'GhostIntervention').length).toBe(5) // applied every turn
      expect(result.end).toEqual({ outcome: 'timeout', reason: 'loop' })
      expect(result.turnsTaken).toBe(5)
    })
    it('an agent walking back and forth is still a loop, whether or not a ghost is about', () => {
      const pace: Action[] = []
      for (let i = 0; i < 40; i++) pace.push({ kind: 'move', direction: 'east' }, { kind: 'move', direction: 'west' })
      for (const options of [{ rules: [] }, {}] as GhostDirectorOptions[]) {
        const result = play(seed, scriptedAgent(pace), options)
        expect(result.end).toEqual({ outcome: 'timeout', reason: 'loop' })
        expect(result.turnsTaken).toBeLessThan(15)
      }
    })
  })
})

describe('2. seeds 36 and 59: after the corridor shifts and the tag is seized, the agent still finds the ledger', () => {
  it.each([36, 59])('seed %i, every rule on, default settings: no loop, and the ledger is read', (seed) => {
    const result = play(seed, createBuiltInAgent(), {})
    expect(ofType(result.events, 'GhostIntervention').some((e) => e.ruleId === 'R3'), 'the corridor did shift').toBe(true)
    expect(seizures(result.events).length, 'the tag was seized').toBeGreaterThan(0)
    expect(['loop', 'stall']).not.toContain(result.end.reason)
    const read = ofType(result.events, 'FeedbackGiven').find((e) => e.feedback.kind === 'consulted' && e.feedback.sourceId === 'ledger')
    expect(read, 'the ledger is read').toBeDefined()
  })
})
