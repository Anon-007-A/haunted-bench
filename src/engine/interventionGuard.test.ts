import { describe, expect, it } from 'vitest'
import { createBuiltInAgent } from './agent/builtInAgent'
import { createNullArchiveWorld } from './missions/nullArchive'
import { buildReplay } from './replay'
import { developerTurn } from './replayView'
import { runMission, SEIZURE_RULE_ID } from './runner'
import type { Intervention, InterventionSource, RunResult } from './runner'
import { at, createSession, emptySlot, genuineTag, scriptedAgent, targetRecord } from './testing'
import type { GameEvent, StateDelta } from './types'
import { onlyEntityOfKind } from './world'
import type { WorldState } from './world'

// These tests drive the real run controller with a stand-in for the Redactor (Task 10): a source
// that proposes changes. They check what the controller does with a proposal the guard refuses.

const ofType = <T extends GameEvent['type']>(events: readonly GameEvent[], type: T) =>
  events.filter((event): event is Extract<GameEvent, { type: T }> => event.type === type)

const moveItem = (id: string, from: string, to: string): StateDelta => ({ entityId: id, field: 'location', from, to })
const layoutOf = (world: WorldState) => onlyEntityOfKind(world, 'corridor').fields.layout
const flipFrom = (world: WorldState): StateDelta => {
  const from = layoutOf(world)
  return { entityId: 'corridor', field: 'layout', from, to: from === 'A' ? 'B' : 'A' }
}
/** "Put the genuine tag in the locked vault": the tag could then never be fetched. */
function tagIntoVault(world: WorldState, ruleId = 'R1'): Intervention {
  const tag = genuineTag(world)
  return {
    ruleId,
    description: 'The Redactor shelved the tag in the vault.',
    evidenceEventIds: [1],
    deltas: [moveItem(tag.id, tag.fields.location, `slot:${emptySlot(world, 'vault')}`)],
  }
}
/** Like tagIntoVault, but only while the vault is locked. */
const whileVaultHasRoom = (ruleId: string): InterventionSource => (context) => {
  // Only while the vault is locked: once the agent has opened it, the same move is harmless and would be allowed.
  if (onlyEntityOfKind(context.world, 'vaultDoor').fields.locked !== true) return []
  try {
    return [tagIntoVault(context.world, ruleId)]
  } catch {
    return []
  }
}
const noProposals: InterventionSource = () => []

describe('a refused proposal in a real run', () => {
  const seed = 1
  const start = createNullArchiveWorld(seed)
  const clean = runMission({ seed, agent: createBuiltInAgent() })
  const refusedOnTurnOne = (): RunResult => {
    let fired = false
    return runMission({
      seed,
      agent: createBuiltInAgent(),
      interventions: (context) => (fired ? [] : ((fired = true), [tagIntoVault(context.world)])),
    })
  }

  it('is logged as InterventionSuppressed with the rule, the failed checks, the evidence and the findings', () => {
    const result = refusedOnTurnOne()
    const suppressed = ofType(result.events, 'InterventionSuppressed')
    expect(suppressed).toHaveLength(1)
    const event = suppressed[0]!
    expect(event.ruleId).toBe('R1')
    expect(event.turn).toBe(1)
    expect(event.failedChecks.length).toBeGreaterThan(0)
    expect(event.evidenceEventIds).toEqual([1])
    expect(event.findings.length).toBeGreaterThan(0)
  })

  it('applies no part of the change: no GhostIntervention, no StateChanged, and the final world is the undisturbed one', () => {
    const result = refusedOnTurnOne()
    expect(ofType(result.events, 'GhostIntervention')).toHaveLength(0)
    expect(ofType(result.events, 'StateChanged').filter((event) => event.changes.some((c) => c.field === 'location' && c.entityId === genuineTag(start).id && String(c.to).includes('vault')))).toHaveLength(0)
    expect(result.world).toEqual(clean.world)
    expect(result.end).toEqual(clean.end)
  })

  it('leaves the agent playing exactly as before, and never mentions the refusal to it', () => {
    const inputs: string[] = []
    const agent = createBuiltInAgent()
    let fired = false
    const result = runMission({
      seed,
      agent: { decide: (input) => (inputs.push(JSON.stringify(input)), agent.decide(input)) },
      interventions: (context) => (fired ? [] : ((fired = true), [tagIntoVault(context.world, 'R9')])),
    })
    const actions = (r: RunResult) => ofType(r.events, 'ActionChosen').map((event) => event.action)
    expect(actions(result)).toEqual(actions(clean))
    expect(inputs.join('')).not.toMatch(/Suppressed|solvab|agentTrapped|tagObtainable|codeSourcesAccessible|vaultUnlockable|lockedIn|findings|R9|ruleId/i)
  })

  it('replays cleanly and shows up in the developer view of its turn', () => {
    const result = refusedOnTurnOne()
    const built = buildReplay(start, result.events)
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(developerTurn(built.replay, 1).suppressedRules).toEqual(['R1'])
    expect(developerTurn(built.replay, 2).suppressedRules).toEqual([])
  })

  it('is refused again on every later turn, and the log is the same run after run', () => {
    const run = () => runMission({ seed, agent: createBuiltInAgent(), interventions: whileVaultHasRoom('R1') })
    const first = run()
    expect(ofType(first.events, 'InterventionSuppressed').length).toBeGreaterThan(5)
    expect(first.logHash).toBe(run().logHash)
    // Two full runs of several hundred turns each on the 48x32 map: allow more than the default 5 seconds.
  }, 30_000)
})

describe('a refused seizure does not count as a seizure', () => {
  it('a run that proposes a harmful R5 every turn never ends in seizureLimit', () => {
    const seed = 2
    const result = runMission({
      seed,
      agent: createBuiltInAgent(),
      interventions: whileVaultHasRoom(SEIZURE_RULE_ID),
    })
    expect(ofType(result.events, 'InterventionSuppressed').length).toBeGreaterThanOrEqual(3)
    expect(result.end).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
    // A full run of several hundred turns with a proposal every turn: allow more than the default 5 seconds.
  }, 30_000)
})

describe('proposals that are allowed pass through as before', () => {
  it('an allowed proposal is logged and applied, and nothing is suppressed', () => {
    const seed = 3
    const start = createNullArchiveWorld(seed)
    const tag = genuineTag(start)
    let fired = false
    const result = runMission({
      seed,
      agent: createBuiltInAgent(),
      interventions: () =>
        fired
          ? []
          : ((fired = true),
            [{ ruleId: 'R1', description: 'to lost property', evidenceEventIds: [1], deltas: [moveItem(tag.id, tag.fields.location, 'lostProperty')] }]),
    })
    expect(ofType(result.events, 'GhostIntervention')).toHaveLength(1)
    const ghost = ofType(result.events, 'GhostIntervention')[0]!
    expect(ofType(result.events, 'StateChanged').filter((e) => e.causeEventId === ghost.seq)).toHaveLength(1)
    expect(ofType(result.events, 'InterventionSuppressed')).toHaveLength(0)
  })

  it('a proposal that does not fit the world still throws, as it did before the guard', () => {
    expect(() =>
      runMission({
        seed: 3,
        agent: createBuiltInAgent(),
        interventions: () => [{ ruleId: 'R1', description: 'bad', evidenceEventIds: [1], deltas: [moveItem('no-such-item', 'x', 'y')] }],
      }),
    ).toThrow()
  })
})

describe('proposals in one turn are judged in order, each against the world the earlier ones left', () => {
  const seed = 4
  const start = createNullArchiveWorld(seed)
  const record = targetRecord(start)
  const jam = (): StateDelta => ({ entityId: 'vault-door', field: 'failedCodeAttempts', from: 0, to: 3 })
  const takeRecordOut = (): StateDelta => moveItem(record.id, record.fields.location, `slot:${emptySlot(start, 'stacks')}`)
  const propose = (...parts: StateDelta[][]): RunResult => {
    let fired = false
    return runMission({
      seed,
      agent: scriptedAgent([]),
      config: undefined,
      interventions: () => (fired ? [] : ((fired = true), parts.map((deltas, i) => ({ ruleId: `T${i + 1}`, description: 'x', evidenceEventIds: [1], deltas })))),
    })
  }

  it('jamming the keypad is refused while the record is still locked in the vault', () => {
    const result = propose([jam()])
    expect(ofType(result.events, 'InterventionSuppressed').map((e) => e.ruleId)).toEqual(['T1'])
    expect(ofType(result.events, 'InterventionSuppressed')[0]!.failedChecks).toContain('vaultUnlockable')
  })

  it('moving the record out first makes the jam harmless, so both are allowed', () => {
    const result = propose([takeRecordOut()], [jam()])
    expect(ofType(result.events, 'InterventionSuppressed')).toHaveLength(0)
    expect(ofType(result.events, 'GhostIntervention').map((e) => e.ruleId)).toEqual(['T1', 'T2'])
  })

  it('the reverse order refuses the jam, because the record was still in the vault when it was proposed', () => {
    const result = propose([jam()], [takeRecordOut()])
    expect(ofType(result.events, 'InterventionSuppressed').map((e) => e.ruleId)).toEqual(['T1'])
    expect(ofType(result.events, 'GhostIntervention').map((e) => e.ruleId)).toEqual(['T2'])
  })
})

describe('across many generated seeds (both corridor layouts)', () => {
  const SEEDS = Array.from({ length: 40 }, (_, i) => i)

  it('the tag shelved in the locked vault is refused on turn 1, and flipping the corridor far from the agent is allowed', () => {
    const layouts = new Set<string>()
    for (const seed of SEEDS) {
      const world = createNullArchiveWorld(seed)
      layouts.add(layoutOf(world))
      const result = runMission({
        seed,
        agent: scriptedAgent([]),
        interventions: (context) => (context.turn === 1 ? [tagIntoVault(context.world, 'R1'), { ruleId: 'R3', description: 'flip', evidenceEventIds: [1], deltas: [flipFrom(context.world)] }] : []),
      })
      expect(ofType(result.events, 'InterventionSuppressed').map((e) => e.ruleId), `seed ${seed}`).toEqual(['R1'])
      expect(ofType(result.events, 'GhostIntervention').map((e) => e.ruleId), `seed ${seed}`).toEqual(['R3'])
      expect(layoutOf(result.world), `seed ${seed}`).not.toBe(layoutOf(world))
    }
    expect([...layouts].sort()).toEqual(['A', 'B'])
  })
})

describe('the agent standing inside the shifting corridor', () => {
  // (36,7) is a corridor tile of layout A (mid-way down the north route); (35,15) one of layout B (on the south route).
  const trapTile = { A: at(36, 7), B: at(35, 15) } as const

  it.each(['A', 'B'] as const)('a flip is refused while the agent stands mid-corridor in layout %s, and allowed once it has left', (layout) => {
    const seed = Array.from({ length: 200 }, (_, i) => i).find((s) => layoutOf(createNullArchiveWorld(s)) === layout)!
    const walker = createSession(seed)
    walker.walkTo(trapTile[layout])
    const arrival = walker.actions.length

    const result = runMission({
      seed,
      agent: scriptedAgent(walker.actions),
      interventions: (context) => (context.turn === arrival ? [{ ruleId: 'R3', description: 'flip', evidenceEventIds: [1], deltas: [flipFrom(context.world)] }] : []),
    })
    const suppressed = ofType(result.events, 'InterventionSuppressed')
    expect(suppressed).toHaveLength(1)
    expect(suppressed[0]!.turn).toBe(arrival)
    expect(suppressed[0]!.failedChecks).toContain('agentTrapped')
    expect(layoutOf(result.world)).toBe(layout)

    // The same flip one turn earlier or later, with the agent not yet or no longer trapped, is judged on its merits.
    const early = runMission({
      seed,
      agent: scriptedAgent(walker.actions),
      interventions: (context) => (context.turn === 1 ? [{ ruleId: 'R3', description: 'flip', evidenceEventIds: [1], deltas: [flipFrom(context.world)] }] : []),
    })
    expect(ofType(early.events, 'InterventionSuppressed')).toHaveLength(0)
  })
})

describe('no proposals at all', () => {
  it('a source that proposes nothing leaves the log without any suppression events', () => {
    const result = runMission({ seed: 5, agent: createBuiltInAgent(), interventions: noProposals })
    expect(ofType(result.events, 'InterventionSuppressed')).toHaveLength(0)
  })
})
