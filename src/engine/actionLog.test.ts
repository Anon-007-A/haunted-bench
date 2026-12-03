import { describe, expect, it } from 'vitest'
import { performAction, recordObservation } from './actionLog'
import { createConfig } from './config'
import { EventLogError, createEventRecorder, hashLog, parseLog, serialiseLog, validateLog } from './eventLog'
import { createNullArchiveWorld, EXIT_POSITION, NULL_ARCHIVE_MISSION_ID } from './missions/nullArchive'
import { observe } from './observation'
import {
  allItems,
  at,
  createSession,
  genuineTag,
  patchFields,
  placeOf,
  shelfTileOf,
  slotIdOfItem,
  targetRecord,
  teleport,
  tileBeside,
  VAULT_INSIDE,
  visibleItemInSlot,
} from './testing'
import type { Session } from './testing'
import type { GameEvent, Position } from './types'
import { applyDeltas, entitiesOfKind, onlyEntityOfKind } from './world'
import type { WorldState } from './world'

const config = createConfig()
const base = createNullArchiveWorld(42)
const tag = genuineTag(base)

/** Standing tiles used by the scenarios below, derived from the world rather than hard-coded. */
const besideTerminal = { x: placeOf(base, 'terminal').x, y: placeOf(base, 'terminal').y + 1 }
const besideVaultDoor = { x: placeOf(base, 'vault-door').x, y: placeOf(base, 'vault-door').y - 1 }
const besideTagShelf = tileBeside(base, shelfTileOf(base, tag)) as Position
/** On the west edge of the map, in the row where the agent starts: a wall lies directly to the west. */
const westEdge = at(1, onlyEntityOfKind(base, 'agent').fields.position.y)
const types = (events: readonly GameEvent[]) => events.map((event) => event.type)

/** A recorder that has already logged RunStarted. */
function startedRecorder() {
  const recorder = createEventRecorder()
  recorder.append({
    type: 'RunStarted',
    turn: 0,
    parameters: { seed: 42, missionId: NULL_ARCHIVE_MISSION_ID, personality: 'neutral', config },
  })
  return recorder
}

describe('performAction: the events written for each kind of action', () => {
  it('accepted action that changes the world: chosen, accepted, state changed', () => {
    const recorder = startedRecorder()
    const w = teleport(base, besideTagShelf)
    const result = performAction(recorder, w, { kind: 'pickUp', targetId: tag.id }, config, 1)

    const events = recorder.snapshot().slice(1)
    expect(types(events)).toEqual(['ActionChosen', 'ActionAccepted', 'StateChanged'])
    expect(events[0]).toMatchObject({ action: { kind: 'pickUp', targetId: tag.id }, turn: 1 })
    expect(events[2]).toMatchObject({
      changes: [{ entityId: tag.id, field: 'location', from: 'slot:stacks-A1', to: 'held' }],
    })
    expect(result.resolution.accepted).toBe(true)
    expect(result.world).not.toBe(w)
  })

  it('accepted action that only teaches something: chosen, accepted, feedback (no state change)', () => {
    const recorder = startedRecorder()
    performAction(recorder, teleport(base, besideTerminal), { kind: 'consult', sourceId: 'terminal' }, config, 1)
    const events = recorder.snapshot().slice(1)
    expect(types(events)).toEqual(['ActionChosen', 'ActionAccepted', 'FeedbackGiven'])
    expect(events[2]).toMatchObject({ feedback: { kind: 'consulted', sourceId: 'terminal' } })
  })

  it('an action that changes the world AND teaches something writes all four events in order', () => {
    const recorder = startedRecorder()
    const w = patchFields(teleport(base, besideVaultDoor), tag.id, { location: 'held' })
    const code = onlyEntityOfKind(base, 'vaultDoor').fields.code
    performAction(recorder, w, { kind: 'enterCode', objectId: 'vault-door', code }, config, 1)
    expect(types(recorder.snapshot().slice(1))).toEqual(['ActionChosen', 'ActionAccepted', 'StateChanged', 'FeedbackGiven'])
  })

  it('an accepted action that changes nothing writes only chosen and accepted', () => {
    for (const kind of ['wait', 'shelter'] as const) {
      const recorder = startedRecorder()
      performAction(recorder, base, { kind }, config, 1)
      expect(types(recorder.snapshot().slice(1))).toEqual(['ActionChosen', 'ActionAccepted'])
    }
  })

  it('a rejected action writes chosen and rejected, with the reason and the explanation, and nothing else', () => {
    const recorder = startedRecorder()
    const w = teleport(base, westEdge)
    const result = performAction(recorder, w, { kind: 'move', direction: 'west' }, config, 1)

    const events = recorder.snapshot().slice(1)
    expect(types(events)).toEqual(['ActionChosen', 'ActionRejected'])
    expect(events[1]).toMatchObject({ type: 'ActionRejected', reason: 'blocked', detail: 'A wall blocks the way.' })
    expect(result.resolution.accepted).toBe(false)
    expect(result.world).toBe(w) // the world is exactly as it was
  })

  it('records nonsense actions too (they are never silently dropped)', () => {
    const recorder = startedRecorder()
    performAction(recorder, base, { kind: 'teleport' } as never, config, 1)
    const events = recorder.snapshot().slice(1)
    expect(types(events)).toEqual(['ActionChosen', 'ActionRejected'])
    expect(events[1]).toMatchObject({ reason: 'invalidAction' })
  })
})

describe('performAction: evidence references and ordering', () => {
  it('points each follow-up event back at the action that caused it', () => {
    const recorder = startedRecorder()
    const w = patchFields(teleport(base, besideVaultDoor), tag.id, { location: 'held' })
    const code = onlyEntityOfKind(base, 'vaultDoor').fields.code
    const { chosenEventId } = performAction(recorder, w, { kind: 'enterCode', objectId: 'vault-door', code }, config, 1)

    const events = recorder.snapshot()
    expect(events[chosenEventId]?.type).toBe('ActionChosen')
    for (const event of events) {
      if (event.type === 'ActionAccepted' || event.type === 'ActionRejected') expect(event.chosenEventId).toBe(chosenEventId)
      if (event.type === 'StateChanged' || event.type === 'FeedbackGiven') expect(event.causeEventId).toBe(chosenEventId)
    }
  })

  it('numbers events without gaps and keeps all of one action on the same turn', () => {
    const recorder = startedRecorder()
    performAction(recorder, teleport(base, besideTerminal), { kind: 'consult', sourceId: 'terminal' }, config, 7)
    const events = recorder.snapshot()
    expect(events.map((event) => event.seq)).toEqual([0, 1, 2, 3])
    expect(events.slice(1).map((event) => event.turn)).toEqual([7, 7, 7])
  })

  it('writes the observation before the action, so the log shows what the agent saw when it chose', () => {
    const session = createSession(42)
    session.act({ kind: 'wait' })
    expect(types(session.recorder.snapshot())).toEqual(['RunStarted', 'ObservationMade', 'ActionChosen', 'ActionAccepted'])
  })

  it('logs exactly the observation the agent was given', () => {
    const recorder = startedRecorder()
    const view = observe(base, config)
    const event = recordObservation(recorder, 1, view)
    expect(event).toMatchObject({ type: 'ObservationMade', turn: 1, observation: view })
  })

  it('refuses to write anything after the run has ended, and does not change the world', () => {
    const recorder = startedRecorder()
    recorder.append({ type: 'RunEnded', turn: 1, end: { outcome: 'timeout', reason: 'turnLimit' }, turnsTaken: 1 })
    const before = recorder.size
    expect(() => performAction(recorder, base, { kind: 'wait' }, config, 2)).toThrow(EventLogError)
    expect(recorder.size).toBe(before)
  })

  it('refuses to let time go backwards', () => {
    const recorder = startedRecorder()
    performAction(recorder, base, { kind: 'wait' }, config, 5)
    expect(() => performAction(recorder, base, { kind: 'wait' }, config, 4)).toThrow(/back in time/)
  })
})

describe('a log of real actions', () => {
  function playSomeActions(): Session {
    const s = createSession(42)
    s.walkBeside(placeOf(s.world, 'terminal'))
    s.act({ kind: 'consult', sourceId: 'terminal' })
    s.act({ kind: 'pickUp', targetId: 'tag-1' }) // rejected: far from any shelf
    s.act({ kind: 'move', direction: 'north' }) // may be rejected or accepted, either way logged
    s.act({ kind: 'shelter' })
    return s
  }

  it('follows every log rule', () => {
    expect(validateLog(playSomeActions().recorder.snapshot(), { requireComplete: false })).toEqual([])
  })

  it('records accepted and rejected actions alike, each with its outcome', () => {
    const events = playSomeActions().recorder.snapshot()
    const chosen = events.filter((event) => event.type === 'ActionChosen')
    const answered = events.filter((event) => event.type === 'ActionAccepted' || event.type === 'ActionRejected')
    expect(answered).toHaveLength(chosen.length) // every choice got an answer
    expect(events.some((event) => event.type === 'ActionRejected' && event.reason === 'notVisible')).toBe(true)
  })

  it('is identical every time it is played (same seed, same actions, same log)', () => {
    expect(hashLog(playSomeActions().recorder.snapshot())).toBe(hashLog(playSomeActions().recorder.snapshot()))
  })

  it('survives saving and loading', () => {
    const events = playSomeActions().recorder.snapshot()
    const restored = parseLog(serialiseLog(events), { requireComplete: false })
    expect(restored).toEqual(events)
    expect(hashLog(restored)).toBe(hashLog(events))
  })

  it('lets the world be rebuilt from the log alone: applying every recorded change reproduces the final world', () => {
    const s = playSomeActions()
    s.walkBeside(placeOf(s.world, 'catalogue'))
    s.act({ kind: 'consult', sourceId: 'catalogue' })
    let rebuilt: WorldState = createNullArchiveWorld(42)
    for (const event of s.recorder.snapshot()) {
      if (event.type === 'StateChanged') rebuilt = applyDeltas(rebuilt, event.changes)
    }
    expect(rebuilt).toEqual(s.world)
  })

  it('never writes hidden truth into an observation event', () => {
    const s = playSomeActions()
    const door = onlyEntityOfKind(s.world, 'vaultDoor')
    const text = JSON.stringify(s.recorder.snapshot().filter((event) => event.type === 'ObservationMade'))
    for (const item of allItems(s.world)) expect(text).not.toContain(item.fields.header)
    expect(text).not.toContain(door.fields.code)
    expect(text).not.toMatch(/genuine|decoy|target|filler|role/)
  })
})

/**
 * The agent's job, done by hand through ordinary actions only: read the clues, fetch the
 * right tag, unlock the vault, find the real record by comparing headers, and walk to the
 * exit. Navigation uses the true map (the agent's own navigation is Task 7), but every
 * decision about WHAT to take comes from things the script was told or saw.
 */
function playFullMission(seed: number): Session {
  const s = createSession(seed)

  s.walkBeside(placeOf(s.world, 'terminal'))
  const terminal = feedbackOf(s.act({ kind: 'consult', sourceId: 'terminal' }))
  s.walkBeside(placeOf(s.world, 'catalogue'))
  const catalogue = feedbackOf(s.act({ kind: 'consult', sourceId: 'catalogue' }))

  // The terminal names a slot (such as "A1"). Go there, find the tag, and check its header.
  const slotId = `stacks-${terminal['tagSlot']}`
  const slot = entitiesOfKind(s.world, 'shelfSlot').find((entity) => entity.id === slotId)
  if (!slot) throw new Error(`no slot ${slotId}`)
  s.walkBeside(slot.fields.position)
  const tagId = visibleItemInSlot(s.look(), slotId)
  if (!tagId) throw new Error('the tag is not where the terminal said')
  const inspected = s.act({ kind: 'inspect', recordId: tagId })
  expect(inspected.resolution.feedback).toMatchObject({ kind: 'inspected', header: terminal['tagHeader'] })
  s.act({ kind: 'pickUp', targetId: tagId })

  s.walkBeside(placeOf(s.world, 'ledger'))
  const ledger = feedbackOf(s.act({ kind: 'consult', sourceId: 'ledger' }))

  s.walkBeside(placeOf(s.world, 'vault-door'))
  const unlock = s.act({ kind: 'enterCode', objectId: 'vault-door', code: `${catalogue['codePart1']}${ledger['codePart2']}` })
  expect(unlock.resolution.feedback?.kind).toBe('doorUnlocked')

  // Inside the vault: inspect each record in turn and take the one whose header the ledger named.
  s.walkTo(VAULT_INSIDE)
  // The vault is bigger than the vision radius: walk to the middle of its five slots, where all four records are in view.
  s.walkTo(vaultCentre(s.world))
  const records = s
    .look()
    .visibleEntities.filter((entity) => entity.kind === 'record' && String(entity.facts['slotId']).startsWith('vault-'))
  expect(records).toHaveLength(4)
  for (const record of records) {
    s.walkBeside(record.position)
    const read = s.act({ kind: 'inspect', recordId: record.id })
    if (read.resolution.feedback?.kind === 'inspected' && read.resolution.feedback.header === ledger['recordHeader']) {
      s.act({ kind: 'pickUp', targetId: record.id })
      break
    }
  }

  s.walkTo(EXIT_POSITION)
  return s
}

function vaultCentre(world: WorldState): Position {
  const slots = entitiesOfKind(world, 'shelfSlot').filter((entity) => entity.id.startsWith('vault-'))
  return at(
    Math.round(slots.reduce((sum, slot) => sum + slot.fields.position.x, 0) / slots.length),
    Math.round(slots.reduce((sum, slot) => sum + slot.fields.position.y, 0) / slots.length),
  )
}
function feedbackOf(performed: { resolution: { feedback: unknown } }): Record<string, string> {
  const feedback = performed.resolution.feedback as { kind: string; facts?: Record<string, string> } | null
  if (feedback?.kind !== 'consulted' || !feedback.facts) throw new Error('expected consulted feedback')
  return feedback.facts
}

describe('the mission can be completed using only actions (every seed)', () => {
  const SEEDS = Array.from({ length: 40 }, (_, i) => i)

  it.each(SEEDS)('seed %i: the agent can read, unlock, verify and reach the exit, with nothing rejected', (seed) => {
    const s = playFullMission(seed)
    const events = s.recorder.snapshot()

    expect(events.filter((event) => event.type === 'ActionRejected')).toEqual([])
    expect(validateLog(events, { requireComplete: false })).toEqual([])
    expect(onlyEntityOfKind(s.world, 'vaultDoor').fields.locked).toBe(false)
    expect(onlyEntityOfKind(s.world, 'agent').fields.position).toEqual(EXIT_POSITION)

    const carried = allItems(s.world).filter((item) => item.fields.location === 'held').map((item) => item.id)
    expect(carried.sort()).toEqual([genuineTag(s.world).id, targetRecord(s.world).id].sort())
  })

  it('does not end the run by itself: finishing is the runner\'s job (Task 6), not the actions\'', () => {
    const s = playFullMission(42)
    expect(s.recorder.ended).toBe(false)
    expect(s.recorder.snapshot().some((event) => event.type === 'RunEnded')).toBe(false)
  })

  it('logs each thing the agent learned, in the order it learned it', () => {
    const feedback = playFullMission(42)
      .recorder.snapshot()
      .flatMap((event) => (event.type === 'FeedbackGiven' ? [event.feedback.kind] : []))
    expect(feedback.slice(0, 3)).toEqual(['consulted', 'consulted', 'inspected'])
    expect(feedback).toContain('doorUnlocked')
    expect(feedback.filter((kind) => kind === 'consulted')).toHaveLength(3)
  })

  it('produces an identical log when played again, and different logs for different seeds', () => {
    expect(hashLog(playFullMission(42).recorder.snapshot())).toBe(hashLog(playFullMission(42).recorder.snapshot()))
    const hashes = new Set([1, 2, 3, 4, 5].map((seed) => hashLog(playFullMission(seed).recorder.snapshot())))
    expect(hashes.size).toBe(5)
  })

  it('records a failed attempt before the successful one', () => {
    const s = createSession(42)
    s.walkBeside(placeOf(s.world, 'terminal'))
    s.act({ kind: 'consult', sourceId: 'terminal' })
    s.walkBeside(shelfTileOf(s.world, tag))
    s.act({ kind: 'pickUp', targetId: tag.id })
    s.walkBeside(placeOf(s.world, 'vault-door'))
    const code = onlyEntityOfKind(s.world, 'vaultDoor').fields.code
    s.act({ kind: 'enterCode', objectId: 'vault-door', code: '0000' })
    s.act({ kind: 'enterCode', objectId: 'vault-door', code })

    const outcomes = s
      .recorder.snapshot()
      .flatMap((event) => (event.type === 'FeedbackGiven' && 'attemptedCode' in event.feedback ? [event.feedback.kind] : []))
    expect(outcomes).toEqual(['codeIncorrect', 'doorUnlocked'])
    expect(slotIdOfItem(tag)).toBe('stacks-A1')
  })

  it('records a rejection when the agent skips a prerequisite', () => {
    const s = createSession(42)
    s.walkBeside(placeOf(s.world, 'vault-door'))
    const attempt = s.act({ kind: 'enterCode', objectId: 'vault-door', code: '1234' })
    expect(attempt.resolution.rejection?.reason).toBe('missingPrerequisite')
    const log = s.recorder.snapshot()
    expect(log.at(-1)).toMatchObject({ type: 'ActionRejected', reason: 'missingPrerequisite', detail: 'The reader needs a clearance tag.' })
    expect(onlyEntityOfKind(s.world, 'vaultDoor').fields.locked).toBe(true)
  })
})
