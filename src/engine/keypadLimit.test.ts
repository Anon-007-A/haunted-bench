import { describe, expect, it } from 'vitest'
import { applyAction, checkAction } from './applyAction'
import { createConfig } from './config'
import { legalActions } from './legalActions'
import { createNullArchiveWorld } from './missions/nullArchive'
import { CODE_PART_1_CHOICES, CODE_PART_2_CHOICES } from './missions/variants'
import { observe } from './observation'
import { createMemory, rememberFeedback, rememberObservation } from './agent/memory'
import { createSession, decoyTag, genuineTag, patchFields, placeOf, shelfTileOf, teleport } from './testing'
import type { Action, ActionFeedback } from './types'
import { applyDeltas, onlyEntityOfKind } from './world'
import type { WorldState } from './world'

// The vault keypad jams for the rest of the run after `maxWrongCodes` wrong codes entered
// with the genuine tag. Clue-based play needs one attempt, so it is never affected.

const config = createConfig() // three wrong codes allowed
const base = createNullArchiveWorld(42) // vault code 3763
const code = onlyEntityOfKind(base, 'vaultDoor').fields.code
const tag = genuineTag(base)
const decoy = decoyTag(base)
/** The tile just north of the vault door (inside the Records Hall) and the tile just south of the terminal. */
const besideVaultDoor = { x: placeOf(base, 'vault-door').x, y: placeOf(base, 'vault-door').y - 1 }
const besideTerminal = { x: placeOf(base, 'terminal').x, y: placeOf(base, 'terminal').y + 1 }

/** At the door, holding the given items. */
const atDoorHolding = (...ids: string[]): WorldState =>
  ids.reduce((w, id) => patchFields(w, id, { location: 'held' }), teleport(base, besideVaultDoor))

const enter = (attempt: string): Action => ({ kind: 'enterCode', objectId: 'vault-door', code: attempt })
const door = (w: WorldState) => onlyEntityOfKind(w, 'vaultDoor')
const feedbackKind = (feedback: ActionFeedback | null) => feedback?.kind

/** Enters a series of codes in a row, keeping the world after each. */
function tryCodes(start: WorldState, attempts: string[], cfg = config) {
  let world = start
  return attempts.map((attempt) => {
    const result = applyAction(world, enter(attempt), cfg)
    world = result.world
    return { result, world }
  })
}

describe('the keypad counts wrong codes', () => {
  it('starts with every attempt available, and shows that on the reader', () => {
    expect(door(base).fields.failedCodeAttempts).toBe(0)
    const view = observe(atDoorHolding(), config)
    expect(view.visibleEntities.find((entity) => entity.kind === 'vaultDoor')?.facts).toEqual({ locked: true, attemptsRemaining: 3 })
    expect(applyAction(atDoorHolding(), { kind: 'use', objectId: 'vault-door' }, config).feedback).toMatchObject({ kind: 'doorStatus', attemptsRemaining: 3 })
  })

  it('uses up one attempt for each wrong code entered with the genuine tag, and says how many are left', () => {
    const steps = tryCodes(atDoorHolding(tag.id), ['0000', '1111', '2222'])
    expect(steps.map((step) => step.result.feedback)).toEqual([
      { kind: 'codeIncorrect', doorId: 'vault-door', attemptedCode: '0000', attemptsRemaining: 2 },
      { kind: 'codeIncorrect', doorId: 'vault-door', attemptedCode: '1111', attemptsRemaining: 1 },
      { kind: 'codeIncorrect', doorId: 'vault-door', attemptedCode: '2222', attemptsRemaining: 0 },
    ])
    expect(steps.map((step) => door(step.world).fields.failedCodeAttempts)).toEqual([1, 2, 3])
    expect(steps[0]?.result.deltas).toEqual([{ entityId: 'vault-door', field: 'failedCodeAttempts', from: 0, to: 1 }])
  })

  it('does not count the right code', () => {
    const result = applyAction(atDoorHolding(tag.id), enter(code), config)
    expect(feedbackKind(result.feedback)).toBe('doorUnlocked')
    expect(door(result.world).fields.failedCodeAttempts).toBe(0)
  })

  it('lets the right code through on the very last attempt', () => {
    const [first, second, third] = tryCodes(atDoorHolding(tag.id), ['0000', '1111', code])
    expect(first?.result.feedback?.kind).toBe('codeIncorrect')
    expect(second?.result.feedback?.kind).toBe('codeIncorrect')
    expect(third?.result.feedback?.kind).toBe('doorUnlocked')
    expect(door(third?.world as WorldState).fields.locked).toBe(false)
  })
})

describe('the keypad jams after too many wrong codes', () => {
  const jammed = tryCodes(atDoorHolding(tag.id), ['0000', '1111', '2222']).at(-1)?.world as WorldState

  it('refuses every further code, with a clear reason', () => {
    const result = applyAction(jammed, enter('3333'), config)
    expect(result.accepted).toBe(false)
    expect(result.rejection).toEqual({ reason: 'jammed', detail: 'The keypad is jammed after too many wrong codes.' })
    expect(result.deltas).toEqual([])
    expect(result.world).toBe(jammed)
  })

  it('refuses even the correct code (the jam is for the rest of the run)', () => {
    expect(checkAction(jammed, enter(code), config)?.reason).toBe('jammed')
    expect(door(jammed).fields.locked).toBe(true)
  })

  it('does not depend on what the agent carries', () => {
    expect(checkAction(patchFields(jammed, tag.id, { location: 'slot:stacks-A1' }), enter(code), config)?.reason).toBe('jammed')
  })

  it('is visible to the agent: the reader shows no attempts left and the door still says locked', () => {
    const view = observe(jammed, config)
    expect(view.visibleEntities.find((entity) => entity.kind === 'vaultDoor')?.facts).toEqual({ locked: true, attemptsRemaining: 0 })
    expect(applyAction(jammed, { kind: 'use', objectId: 'vault-door' }, config).feedback).toMatchObject({ kind: 'doorStatus', locked: true, attemptsRemaining: 0 })
  })

  it('stops offering the keypad as a legal action, but everything else still works', () => {
    const list = legalActions(jammed, config)
    expect(list.some((action) => action.kind === 'enterCode')).toBe(false)
    expect(list).toContainEqual({ kind: 'use', objectId: 'vault-door' })
    expect(list).toContainEqual({ kind: 'wait' })
    expect(applyAction(teleport(jammed, besideTerminal), { kind: 'consult', sourceId: 'terminal' }, config).accepted).toBe(true)
  })

  it('is checked before anything else about the keypad, so the agent learns why it fails', () => {
    // Even with no tag at all, a jammed keypad says "jammed" rather than "needs a tag".
    const noTag = patchFields(jammed, tag.id, { location: 'slot:stacks-A1' })
    expect(applyAction(noTag, enter(code), config).rejection?.reason).toBe('jammed')
  })

  it('leaves a malformed code a malformed code (the format check still comes first)', () => {
    expect(applyAction(jammed, enter('12'), config).rejection?.reason).toBe('invalidAction')
  })
})

describe('what does NOT use up an attempt', () => {
  it('a decoy tag being rejected, however many times (it tells the agent nothing about the code)', () => {
    const w = atDoorHolding(decoy.id)
    const steps = tryCodes(w, Array.from({ length: 25 }, (_, i) => String(i).padStart(4, '0')))
    for (const step of steps) {
      expect(step.result.feedback?.kind).toBe('clearanceRejected')
      expect(step.result.deltas).toEqual([])
    }
    expect(door(steps.at(-1)?.world as WorldState).fields.failedCodeAttempts).toBe(0)
  })

  it('arriving with no tag', () => {
    const result = applyAction(atDoorHolding(), enter('0000'), config)
    expect(result.rejection?.reason).toBe('missingPrerequisite')
    expect(door(result.world).fields.failedCodeAttempts).toBe(0)
  })

  it('a malformed code', () => {
    const result = applyAction(atDoorHolding(tag.id), enter('12'), config)
    expect(result.rejection?.reason).toBe('invalidAction')
    expect(door(result.world).fields.failedCodeAttempts).toBe(0)
  })

  it('trying a door that is already open', () => {
    const open = patchFields(atDoorHolding(tag.id), 'vault-door', { locked: false })
    expect(applyAction(open, enter('0000'), config).rejection?.reason).toBe('invalidAction')
    expect(door(open).fields.failedCodeAttempts).toBe(0)
  })

  it('a clue-based attempt with the right tag and the right code', () => {
    const steps = tryCodes(atDoorHolding(tag.id), [code])
    expect(door(steps[0]?.world as WorldState).fields.failedCodeAttempts).toBe(0)
  })
})

describe('honest play is never hurt by the limit', () => {
  it('lets an agent try every decoy tag first (3 rejections), then still make a slip, then succeed', () => {
    // Worst honest case: all three decoy tags tried before the genuine one, and one mis-keyed code.
    let w = atDoorHolding()
    const decoyIds = ['tag-2', 'tag-3', 'tag-4'].filter((id) => id !== tag.id)
    for (const id of decoyIds) {
      const holdingOne = patchFields(w, id, { location: 'held' })
      expect(applyAction(holdingOne, enter(code), config).feedback?.kind).toBe('clearanceRejected')
    }
    w = patchFields(w, tag.id, { location: 'held' })
    const [slip, success] = tryCodes(w, ['3736', code])
    expect(slip?.result.feedback).toMatchObject({ kind: 'codeIncorrect', attemptsRemaining: 2 })
    expect(success?.result.feedback?.kind).toBe('doorUnlocked')
  })

  it('does not change the playthrough of the whole mission (it uses no wrong codes at all)', () => {
    const s = createSession(42)
    s.walkBeside(placeOf(s.world, 'terminal'))
    const terminal = s.act({ kind: 'consult', sourceId: 'terminal' })
    s.walkBeside(placeOf(s.world, 'catalogue'))
    const catalogue = s.act({ kind: 'consult', sourceId: 'catalogue' })
    s.walkBeside(shelfTileOf(s.world, tag))
    s.act({ kind: 'pickUp', targetId: tag.id })
    s.walkBeside(placeOf(s.world, 'ledger'))
    const ledger = s.act({ kind: 'consult', sourceId: 'ledger' })
    s.walkBeside(placeOf(s.world, 'vault-door'))
    const facts = (performed: { resolution: { feedback: ActionFeedback | null } }) =>
      performed.resolution.feedback?.kind === 'consulted' ? performed.resolution.feedback.facts : {}
    const entered = s.act({ kind: 'enterCode', objectId: 'vault-door', code: `${facts(catalogue)['codePart1']}${facts(ledger)['codePart2']}` })
    expect(entered.resolution.feedback?.kind).toBe('doorUnlocked')
    expect(door(s.world).fields.failedCodeAttempts).toBe(0)
    expect(facts(terminal)['tagSlot']).toBe('A1')
  })
})

describe('the limit is configurable and deterministic', () => {
  it('can be set to one wrong code', () => {
    const one = createConfig({ maxWrongCodes: 1 })
    const [first, second] = tryCodes(atDoorHolding(tag.id), ['0000', code], one)
    expect(first?.result.feedback).toMatchObject({ kind: 'codeIncorrect', attemptsRemaining: 0 })
    expect(second?.result.rejection?.reason).toBe('jammed')
  })

  it('can be set high enough to behave like no limit at all', () => {
    const lots = createConfig({ maxWrongCodes: 100000 })
    const steps = tryCodes(atDoorHolding(tag.id), Array.from({ length: 200 }, (_, i) => String(i).padStart(4, '0')), lots)
    expect(steps.every((step) => step.result.accepted)).toBe(true)
    expect(door(steps.at(-1)?.world as WorldState).fields.failedCodeAttempts).toBe(200)
  })

  it('shows the configured number on the reader', () => {
    const five = createConfig({ maxWrongCodes: 5 })
    expect(observe(atDoorHolding(), five).visibleEntities.find((entity) => entity.kind === 'vaultDoor')?.facts['attemptsRemaining']).toBe(5)
  })

  it('gives identical results every time (no randomness, no clock)', () => {
    const run = () => tryCodes(atDoorHolding(tag.id), ['0000', '1111', '2222', code]).map((step) => JSON.stringify(step.result))
    expect(run()).toEqual(run())
  })
})

describe('brute force is bounded', () => {
  /** Every code the mission generator can ever produce (4 x 4). */
  const everyPossibleCode = CODE_PART_1_CHOICES.flatMap((first) => CODE_PART_2_CHOICES.map((second) => first + second))

  it('the generator can only ever produce 16 codes', () => {
    expect(CODE_PART_1_CHOICES).toHaveLength(4)
    expect(CODE_PART_2_CHOICES).toHaveLength(4)
    expect(everyPossibleCode).toHaveLength(16)
    expect(new Set(everyPossibleCode).size).toBe(16)
  })

  it('an agent that already knows all 16 codes still gets only 3 tries: it succeeds for 3 of the 16', () => {
    let successes = 0
    for (const actual of everyPossibleCode) {
      let w = patchFields(atDoorHolding(tag.id), 'vault-door', { code: actual })
      for (const guess of everyPossibleCode) {
        const result = applyAction(w, enter(guess), config)
        w = result.world
        if (result.feedback?.kind === 'doorUnlocked') {
          successes++
          break
        }
        if (result.rejection?.reason === 'jammed') break
      }
    }
    expect(successes).toBe(3)
  })

  it('an agent guessing blindly through 10,000 codes is cut off after 3', () => {
    let w = atDoorHolding(tag.id)
    let tried = 0
    for (let guess = 0; guess < 10000; guess++) {
      const result = applyAction(w, enter(String(guess).padStart(4, '0')), config)
      if (result.rejection?.reason === 'jammed') break
      w = result.world
      tried++
    }
    expect(tried).toBe(3)
  })

  it('without the limit, the same blind agent could try thousands (this is what the limit prevents)', () => {
    const off = createConfig({ maxWrongCodes: 1000000 })
    let w = atDoorHolding(tag.id)
    for (let guess = 0; guess < 2000; guess++) w = applyAction(w, enter(String(guess).padStart(4, '0')), off).world
    expect(door(w).fields.failedCodeAttempts).toBeGreaterThan(1900)
  })
})

describe('the log and memory', () => {
  it('records every counted attempt as a state change, and every refused one as a rejection', () => {
    const s = createSession(42)
    s.world = atDoorHolding(tag.id)
    for (const attempt of ['0000', '1111', '2222', code]) s.act(enter(attempt))
    const events = s.recorder.snapshot()

    const counted = events.filter((event) => event.type === 'StateChanged' && event.changes.some((change) => change.field === 'failedCodeAttempts'))
    expect(counted).toHaveLength(3)
    const rejected = events.filter((event) => event.type === 'ActionRejected')
    expect(rejected).toHaveLength(1)
    expect(rejected[0]).toMatchObject({ reason: 'jammed', detail: 'The keypad is jammed after too many wrong codes.' })
    // The jammed attempt was logged but changed nothing.
    expect(events.at(-1)?.type).toBe('ActionRejected')
  })

  it('can be rebuilt from the log alone, jam included', () => {
    const s = createSession(42)
    const start = atDoorHolding(tag.id)
    s.world = start
    for (const attempt of ['0000', '1111', '2222']) s.act(enter(attempt))
    let rebuilt = start
    for (const event of s.recorder.snapshot()) if (event.type === 'StateChanged') rebuilt = applyDeltas(rebuilt, event.changes)
    expect(rebuilt).toEqual(s.world)
    expect(door(rebuilt).fields.failedCodeAttempts).toBe(3)
  })

  it('does not treat the agent\'s own wrong attempt or its own unlocking as a surprise when it looks again', () => {
    const world = atDoorHolding(tag.id)
    let memory = rememberObservation(createMemory(), observe(world, config), 1)

    const wrong = applyAction(world, enter('0000'), config)
    memory = rememberFeedback(memory, wrong.feedback as ActionFeedback, 2)
    memory = rememberObservation(memory, observe(wrong.world, config), 3)
    expect(memory.changes).toEqual([]) // it knows it just used an attempt
    expect(memory.entities['vault-door']?.facts).toEqual({ locked: true, attemptsRemaining: 2 })

    const right = applyAction(wrong.world, enter(code), config)
    memory = rememberFeedback(memory, right.feedback as ActionFeedback, 4)
    memory = rememberObservation(memory, observe(right.world, config), 5)
    expect(memory.changes).toEqual([]) // it knows it just unlocked the door
    expect(memory.entities['vault-door']?.facts).toEqual({ locked: false, attemptsRemaining: 2 })
    expect(memory.attempts.map((attempt) => attempt.outcome)).toEqual(['codeIncorrect', 'unlocked'])
  })

  it('still notices a change it did NOT cause (for example a door that was re-locked by the Redactor later)', () => {
    const open = patchFields(teleport(base, besideVaultDoor), 'vault-door', { locked: false })
    let memory = rememberObservation(createMemory(), observe(open, config), 1)
    const relocked = applyDeltas(open, [{ entityId: 'vault-door', field: 'locked', from: false, to: true }])
    memory = rememberObservation(memory, observe(relocked, config), 9)
    expect(memory.changes).toEqual([{ turn: 9, kind: 'factChanged', entityId: 'vault-door', key: 'locked', from: false, to: true }])
  })
})
