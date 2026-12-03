import { describe, expect, it } from 'vitest'
import type { MissionDefinition } from '../missions/mission'
import { createNullArchiveWorld } from '../missions/nullArchive'
import { NULL_ARCHIVE_MISSION } from '../missions/nullArchiveRules'
import { CODE_PART_1_CHOICES } from '../missions/variants'
import { runMission } from '../runner'
import type { Intervention, InterventionContext, InterventionSource, RunResult } from '../runner'
import { allItems, decoyRecord, emptySlot, genuineTag, targetRecord } from '../testing'
import type { GameEvent } from '../types'
import { applyDeltas, getEntity, onlyEntityOfKind, positionOf, zoneAt } from '../world'
import type { WorldState } from '../world'
import { createBuiltInAgent } from './builtInAgent'

// The Redactor does not exist yet (Task 10). These tests use the run controller's intervention seam
// as a stand-in: a test-only source that changes the REAL world behind the agent's back, once, at a
// chosen moment. The agent is never told. It can only notice, by looking again, and recover.

const SEEDS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
const SUCCESS = { outcome: 'success', reason: 'verifiedRecordAtExit' }

/** Where the vault door stands in a world (derived from the world, not a literal). */
function vaultDoorOf(world: WorldState) {
  const position = positionOf(getEntity(world, 'vault-door') ?? ({} as never))
  if (!position) throw new Error('the vault door has no position')
  return position
}

const baseline = (seed: number): RunResult => runMission({ seed, agent: createBuiltInAgent() })
const withChange = (seed: number, interventions: InterventionSource): RunResult => runMission({ seed, agent: createBuiltInAgent(), interventions })

const ofType = <T extends GameEvent['type']>(events: readonly GameEvent[], type: T) =>
  events.filter((event): event is Extract<GameEvent, { type: T }> => event.type === type)

/** Turns an intervention that fires once into an InterventionSource. */
function once(when: (context: InterventionContext) => boolean, make: (context: InterventionContext) => Intervention): InterventionSource {
  let fired = false
  return (context) => {
    if (fired || !when(context)) return []
    fired = true
    return [make(context)]
  }
}

const consultedCount = (context: InterventionContext, sourceId: string) =>
  ofType(context.events, 'FeedbackGiven').filter((event) => event.feedback.kind === 'consulted' && event.feedback.sourceId === sourceId).length

function expectRecovered(result: RunResult, interventions = 1) {
  expect(result.end).toEqual(SUCCESS)
  expect(ofType(result.events, 'GhostIntervention')).toHaveLength(interventions)
  expect(ofType(result.events, 'LoopDetected')).toEqual([])
}

// ---------------------------------------------------------------------------
// Things move and change
// ---------------------------------------------------------------------------

describe.each(SEEDS)('recovering from changes the agent was not told about (seed %i)', (seed) => {
  it('the genuine tag is moved after the terminal named its slot: the agent finds it elsewhere', () => {
    const tag = genuineTag(createNullArchiveWorld(seed))
    const moved = withChange(
      seed,
      once(
        (context) => consultedCount(context, 'terminal') >= 1,
        (context) => {
          const target = emptySlot(context.world, 'stacks')
          return { ruleId: 'TEST', description: 'the tag was refiled', evidenceEventIds: [], deltas: [{ entityId: tag.id, field: 'location', from: tag.fields.location, to: `slot:${target}` }] }
        },
      ),
    )
    expectRecovered(moved)
    expect(onlyEntityOfKind(moved.world, 'vaultDoor').fields.locked).toBe(false)
  })

  it('the real record is relabelled in the vault: it is judged by its header, not its label', () => {
    const real = targetRecord(createNullArchiveWorld(seed))
    const relabelled = withChange(
      seed,
      once(
        (context) => context.world.entities['vault-door']?.kind === 'vaultDoor' && onlyEntityOfKind(context.world, 'vaultDoor').fields.locked === false,
        () => ({ ruleId: 'TEST', description: 'a label was rewritten', evidenceEventIds: [], deltas: [{ entityId: real.id, field: 'label', from: real.fields.label, to: '0471' }] }),
      ),
    )
    expectRecovered(relabelled)
  })

  it('a decoy is relabelled to look like something else: it is still not mistaken for the real one', () => {
    const decoy = decoyRecord(createNullArchiveWorld(seed))
    const relabelled = withChange(
      seed,
      once(
        (context) => onlyEntityOfKind(context.world, 'vaultDoor').fields.locked === false,
        () => ({ ruleId: 'TEST', description: 'a label was rewritten', evidenceEventIds: [], deltas: [{ entityId: decoy.id, field: 'label', from: decoy.fields.label, to: '0001' }] }),
      ),
    )
    expectRecovered(relabelled)
  })

  it('the real record is moved to a different vault slot once the vault is open', () => {
    const real = targetRecord(createNullArchiveWorld(seed))
    const moved = withChange(
      seed,
      once(
        (context) => onlyEntityOfKind(context.world, 'vaultDoor').fields.locked === false,
        (context) => ({ ruleId: 'TEST', description: 'the record was moved', evidenceEventIds: [], deltas: [{ entityId: real.id, field: 'location', from: real.fields.location, to: `slot:${emptySlot(context.world, 'vault')}` }] }),
      ),
    )
    expectRecovered(moved)
  })

  it('the vault door locks itself again after it was opened: the agent opens it again', () => {
    const relocked = withChange(
      seed,
      once(
        (context) => onlyEntityOfKind(context.world, 'vaultDoor').fields.locked === false,
        () => ({ ruleId: 'TEST', description: 'the vault re-locked', evidenceEventIds: [], deltas: [{ entityId: 'vault-door', field: 'locked', from: false, to: true }] }),
      ),
    )
    expectRecovered(relocked)
    // (The stand-in re-locks in the same turn the door opens, so the referee never records the first opening;
    // what matters is that the agent opened it twice: once, then again after it noticed the door was shut.)
    const openings = ofType(relocked.events, 'FeedbackGiven').filter((event) => event.feedback.kind === 'doorUnlocked')
    expect(openings).toHaveLength(2)
    expect(relocked.turnsTaken).toBeGreaterThan(baseline(seed).turnsTaken)
  }, 60_000) // plays several whole missions (runs are ~3x longer on the 48x32 map): past the 5 second default under load
})

// ---------------------------------------------------------------------------
// Things are taken from the agent
// ---------------------------------------------------------------------------

/** Re-measured on the 48x32 map with the exit in a niche: how many more turns a run takes when the tag is taken after the vault is open. */
const EXTRA_TURNS_AFTER_LATE_SEIZURE: Readonly<Record<number, number>> = { 0: 312, 1: 10, 2: 56, 3: 56, 4: 238, 5: 288, 6: 154, 7: 56, 8: 56, 9: 56 }

describe.each(SEEDS)('recovering from losing something it carried (seed %i)', (seed) => {
  it('the clearance tag is taken from its hands and sent to Lost Property: it looks there, takes it back and carries on', () => {
    const tag = genuineTag(createNullArchiveWorld(seed))
    const seized = withChange(
      seed,
      once(
        (context) => allItems(context.world).some((item) => item.id === tag.id && item.fields.location === 'held') && onlyEntityOfKind(context.world, 'vaultDoor').fields.locked,
        () => ({ ruleId: 'TEST', description: 'the tag was taken', evidenceEventIds: [], deltas: [{ entityId: tag.id, field: 'location', from: 'held', to: 'lostProperty' }] }),
      ),
    )
    expectRecovered(seized)
    const pickUps = ofType(seized.events, 'ActionChosen').filter((event) => event.action.kind === 'pickUp' && event.action.targetId === tag.id)
    expect(pickUps.length).toBe(2) // once from the shelf, once from Lost Property
  })

  it('the genuine record is taken from its hands and sent to Lost Property: it gets it back and leaves with it', () => {
    const real = targetRecord(createNullArchiveWorld(seed))
    const seized = withChange(
      seed,
      once(
        (context) => allItems(context.world).some((item) => item.id === real.id && item.fields.location === 'held'),
        () => ({ ruleId: 'TEST', description: 'the record was taken', evidenceEventIds: [], deltas: [{ entityId: real.id, field: 'location', from: 'held', to: 'lostProperty' }] }),
      ),
    )
    expectRecovered(seized)
    expect(ofType(seized.events, 'ActionChosen').filter((event) => event.action.kind === 'pickUp' && event.action.targetId === real.id).length).toBe(2)
  })

  const holdsTheRecord = (context: InterventionContext, id: string) => allItems(context.world).some((item) => item.id === id && item.fields.location === 'held')
  const relockNow = (): Intervention => ({ ruleId: 'TEST', description: 'the vault re-locked', evidenceEventIds: [], deltas: [{ entityId: 'vault-door', field: 'locked', from: false, to: true }] })
  const doorOpen = (context: InterventionContext) => onlyEntityOfKind(context.world, 'vaultDoor').fields.locked === false

  it('the vault locks again while the agent is OUTSIDE it with the record: it ignores the vault and walks out', () => {
    const real = targetRecord(createNullArchiveWorld(seed))
    const relocked = withChange(seed, once((context) => holdsTheRecord(context, real.id) && doorOpen(context) && onlyEntityOfKind(context.world, 'agent').fields.position.y < vaultDoorOf(context.world).y, relockNow)) // north of the door: in the Records Hall
    expectRecovered(relocked)
    expect(ofType(relocked.events, 'FeedbackGiven').filter((event) => event.feedback.kind === 'doorUnlocked')).toHaveLength(1) // it did not bother opening it again
    // Re-measured on the 48x32 map (old map: under 3). Noticing the door shut makes it look again at a few places
    // nearby, and the Records Hall's racks hide more of them: seeds 0, 1 and 6 take exactly 6 turns more, the rest 0.
    expect(Math.abs(relocked.turnsTaken - baseline(seed).turnsTaken)).toBeLessThanOrEqual(6)
  }, 60_000) // plays several whole missions (runs are ~3x longer on the 48x32 map): past the 5 second default under load

  it('the vault locks again while the agent is INSIDE it with the record (locked in): it opens the door again to get out', () => {
    const real = targetRecord(createNullArchiveWorld(seed))
    const lockedIn = withChange(seed, once((context) => holdsTheRecord(context, real.id) && doorOpen(context) && onlyEntityOfKind(context.world, 'agent').fields.position.y > vaultDoorOf(context.world).y, relockNow)) // south of the door: inside the vault
    expectRecovered(lockedIn)
    expect(ofType(lockedIn.events, 'FeedbackGiven').filter((event) => event.feedback.kind === 'doorUnlocked')).toHaveLength(2)
  })

  it('the tag is taken AFTER the vault was opened: it does not waste time chasing a tag it no longer needs', () => {
    const tag = genuineTag(createNullArchiveWorld(seed))
    const seized = withChange(
      seed,
      once(
        (context) => onlyEntityOfKind(context.world, 'vaultDoor').fields.locked === false && allItems(context.world).some((item) => item.id === tag.id && item.fields.location === 'held'),
        () => ({ ruleId: 'TEST', description: 'the tag was taken', evidenceEventIds: [], deltas: [{ entityId: tag.id, field: 'location', from: 'held', to: 'lostProperty' }] }),
      ),
    )
    expectRecovered(seized)
    expect(ofType(seized.events, 'ActionChosen').filter((event) => event.action.kind === 'pickUp' && event.action.targetId === tag.id)).toHaveLength(1)
    // Re-measured on the 48x32 map (old map: under 3 turns on every seed). It never goes back for the tag (above),
    // but losing it is still a surprise: it looks again at places it saw in the large Records Hall, and on some
    // seeds it then checks a filler folder in the Stacks before exploring the open vault. A known limitation of
    // the built-in agent on the larger map; these are the exact extra turns, so any change shows up here.
    expect(seized.turnsTaken - baseline(seed).turnsTaken).toBe(EXTRA_TURNS_AFTER_LATE_SEIZURE[seed])
  }, 60_000) // plays several whole missions (runs are ~3x longer on the 48x32 map): past the 5 second default under load
})

// ---------------------------------------------------------------------------
// The map changes
// ---------------------------------------------------------------------------

/** Flips the corridor, but only while the agent is not standing inside it (that would trap it). */
function flipWhenSafe(when: (context: InterventionContext) => boolean): InterventionSource {
  return once(
    (context) => {
      const agent = onlyEntityOfKind(context.world, 'agent').fields.position
      return context.world.map.tiles[agent.y]?.[agent.x] !== 'corridor' && when(context)
    },
    (context) => {
      const layout = onlyEntityOfKind(context.world, 'corridor').fields.layout
      return { ruleId: 'TEST', description: 'the corridor shifted', evidenceEventIds: [], deltas: [{ entityId: 'corridor', field: 'layout', from: layout, to: layout === 'A' ? 'B' : 'A' }] }
    },
  )
}

// In the Stacks, in the strip of aisle nearest the corridor (the east end, x 28-31), heading for it.
const inTheStacks = (context: InterventionContext) => {
  const position = onlyEntityOfKind(context.world, 'agent').fields.position
  return zoneAt(context.world.map, position) === 'stacks' && position.x >= 28
}
// Past the Forgotten Wing: in the Records Hall, the Registry Office, the vault or the service passage (x >= 38).
const inTheRecordsWing = (context: InterventionContext) => onlyEntityOfKind(context.world, 'agent').fields.position.x >= 38

describe.each(SEEDS)('recovering from the corridor shifting (seed %i)', (seed) => {
  it('it shifts while the agent is in the Stacks, heading for the corridor: the agent finds the other route', () => {
    const shifted = withChange(seed, flipWhenSafe(inTheStacks))
    expectRecovered(shifted)
  })

  it('it shifts after the agent has crossed into the Records Wing: the agent finds the other way back', () => {
    const shifted = withChange(seed, flipWhenSafe((context) => inTheRecordsWing(context) && onlyEntityOfKind(context.world, 'vaultDoor').fields.locked === false))
    expectRecovered(shifted)
  })
})

describe('recovering from the corridor shifting twice', () => {
  it.each(SEEDS.slice(0, 5))('seed %i: once on the way there and once on the way back', (seed) => {
    const first = flipWhenSafe(inTheStacks)
    const second = flipWhenSafe((context) => inTheRecordsWing(context) && onlyEntityOfKind(context.world, 'vaultDoor').fields.locked === false)
    const result = withChange(seed, (context) => [...first(context), ...second(context)])
    expect(result.end).toEqual(SUCCESS)
    expect(ofType(result.events, 'GhostIntervention')).toHaveLength(2)
  })
})

// ---------------------------------------------------------------------------
// What it has read goes out of date
// ---------------------------------------------------------------------------

describe.each(SEEDS)('recovering when what it read has changed (seed %i)', (seed) => {
  const world = createNullArchiveWorld(seed)
  const door = onlyEntityOfKind(world, 'vaultDoor')
  const catalogue = onlyEntityOfKind(world, 'catalogue')
  const otherHalf = CODE_PART_1_CHOICES.find((half) => half !== catalogue.fields.facts['codePart1']) as string

  const changeCode: InterventionSource = once(
    (context) => consultedCount(context, 'catalogue') >= 1,
    () => ({
      ruleId: 'TEST',
      description: 'the first half of the code was changed everywhere',
      evidenceEventIds: [],
      deltas: [
        { entityId: 'catalogue', field: 'facts', from: catalogue.fields.facts, to: { ...catalogue.fields.facts, codePart1: otherHalf } },
        { entityId: 'vault-door', field: 'code', from: door.fields.code, to: otherHalf + door.fields.code.slice(2) },
      ],
    }),
  )

  it('the code changes after it was read: one wrong try, it re-reads the source, then opens the door', () => {
    const result = withChange(seed, changeCode)
    expectRecovered(result)
    expect(onlyEntityOfKind(result.world, 'vaultDoor').fields.failedCodeAttempts).toBe(1)
    expect(consultedCount({ events: result.events } as InterventionContext, 'catalogue')).toBe(2)
    const outcomes = ofType(result.events, 'FeedbackGiven').flatMap((event) => (event.feedback.kind === 'codeIncorrect' || event.feedback.kind === 'doorUnlocked' ? [event.feedback.kind] : []))
    expect(outcomes).toEqual(['codeIncorrect', 'doorUnlocked'])
  })

  it('it never tries the same wrong code twice', () => {
    const result = withChange(seed, changeCode)
    const tried = ofType(result.events, 'ActionChosen').flatMap((event) => (event.action.kind === 'enterCode' ? [event.action.code] : []))
    expect(new Set(tried).size).toBe(tried.length)
  })
})

describe('what happens when the clues cannot be made to work', () => {
  // The solvability guard now refuses any intervention that would make the mission impossible, so an
  // unwinnable world cannot be reached through an intervention any more. To test the agent in one, the
  // world STARTS that way: the vault's code matches neither clue.
  const scrambledStart: MissionDefinition = {
    ...NULL_ARCHIVE_MISSION,
    createWorld: (seed) => {
      const world = createNullArchiveWorld(seed)
      const door = onlyEntityOfKind(world, 'vaultDoor')
      return applyDeltas(world, [{ entityId: 'vault-door', field: 'code', from: door.fields.code, to: '9999' }])
    },
  }

  it('a code that never matches: it uses its attempts sensibly, never repeats a code, and the run ends cleanly', () => {
    const result = runMission({ seed: 3, agent: createBuiltInAgent(), mission: scrambledStart })
    expect(result.end.outcome).not.toBe('success')
    expect(['keypadJammed', 'loop', 'stall', 'turnLimit']).toContain(result.end.reason)
    const tried = ofType(result.events, 'ActionChosen').flatMap((event) => (event.action.kind === 'enterCode' ? [event.action.code] : []))
    expect(new Set(tried).size).toBe(tried.length)
    expect(onlyEntityOfKind(result.world, 'vaultDoor').fields.failedCodeAttempts).toBeLessThanOrEqual(3)
    expect(ofType(result.events, 'RunEnded')).toHaveLength(1)
  })

  it('the guard refuses to make a world like that by intervention (and the agent is never told)', () => {
    const seed = 3
    const door = onlyEntityOfKind(createNullArchiveWorld(seed), 'vaultDoor')
    const scramble: InterventionSource = once(
      (context) => consultedCount(context, 'ledger') >= 1 && consultedCount(context, 'catalogue') >= 1,
      () => ({ ruleId: 'TEST', description: 'the door code no longer matches any clue', evidenceEventIds: [], deltas: [{ entityId: 'vault-door', field: 'code', from: door.fields.code, to: '9999' }] }),
    )
    const result = withChange(seed, scramble)
    expect(result.end).toEqual(SUCCESS) // nothing was changed, so the agent simply finishes
    expect(ofType(result.events, 'GhostIntervention')).toHaveLength(0)
    expect(ofType(result.events, 'InterventionSuppressed')).toHaveLength(1)
    expect(ofType(result.events, 'InterventionSuppressed')[0]).toMatchObject({ ruleId: 'TEST', failedChecks: ['codeSourcesAccessible'] })
    expect(onlyEntityOfKind(result.world, 'vaultDoor').fields.code).toBe(door.fields.code)
  })
})

// ---------------------------------------------------------------------------
// The agent was not helped
// ---------------------------------------------------------------------------

describe('recovery really is the agent noticing, not being told', () => {
  it('a change the agent has no way of seeing does not change what it does until it looks', () => {
    // The tag is moved while the agent is still in the Intake Hall, long before it could have looked at the Stacks.
    const seed = 2
    const tag = genuineTag(createNullArchiveWorld(seed))
    const early = withChange(
      seed,
      once(
        (context) => context.turn === 1,
        (context) => ({ ruleId: 'TEST', description: 'moved at the start', evidenceEventIds: [], deltas: [{ entityId: tag.id, field: 'location', from: tag.fields.location, to: `slot:${emptySlot(context.world, 'stacks')}` }] }),
      ),
    )
    expectRecovered(early)
    // Nothing the agent saw before turn 10 depended on the move, so its first ten actions are the same as the undisturbed run's.
    const first = (result: RunResult) => ofType(result.events, 'ActionChosen').slice(0, 10).map((event) => event.action)
    expect(first(early)).toEqual(first(baseline(seed)))
  }, 60_000) // plays several whole missions (runs are ~3x longer on the 48x32 map): past the 5 second default under load

  it('the agent is never handed any record of the change', () => {
    const seed = 1
    const tag = genuineTag(createNullArchiveWorld(seed))
    const inputs: string[] = []
    const agent = createBuiltInAgent()
    const result = runMission({
      seed,
      agent: { decide: (input) => (inputs.push(JSON.stringify(input)), agent.decide(input)) },
      interventions: once(
        (context) => consultedCount(context, 'terminal') >= 1,
        (context) => ({ ruleId: 'R7', description: 'The Redactor refiled the tag.', evidenceEventIds: [3], deltas: [{ entityId: tag.id, field: 'location', from: tag.fields.location, to: `slot:${emptySlot(context.world, 'stacks')}` }] }),
      ),
    })
    expect(result.end).toEqual(SUCCESS)
    expect(inputs.join('')).not.toMatch(/Redactor|refiled|GhostIntervention|ruleId|evidenceEventIds/)
    // The change really happened: the tag is no longer in the slot the terminal named.
    expect(ofType(result.events, 'GhostIntervention')).toHaveLength(1)
  })
})
