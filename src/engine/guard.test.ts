import { describe, expect, it } from 'vitest'
import { actionShape, createGuard, createKnowledgeTracker } from './guard'
import type { Action, ActionFeedback, Observation } from './types'

const limits = { loopRepeatLimit: 4, maxConsecutiveRejections: 5 }
const wait: Action = { kind: 'wait' }
const north: Action = { kind: 'move', direction: 'north' }

function view(partial: Partial<Observation> = {}): Observation {
  return { agentPosition: { x: 3, y: 10 }, visibleTiles: [], visibleEntities: [], inventory: [], ...partial }
}

describe('actionShape', () => {
  it('keeps every part of an ordinary action', () => {
    expect(actionShape(north)).toEqual(north)
    expect(actionShape({ kind: 'pickUp', targetId: 'tag-1' })).toEqual({ kind: 'pickUp', targetId: 'tag-1' })
    expect(actionShape({ kind: 'drop', itemId: 'tag-1', slotId: 'stacks-A1' })).toEqual({ kind: 'drop', itemId: 'tag-1', slotId: 'stacks-A1' })
  })

  it('drops the digits of a keypad code, and nothing else', () => {
    expect(actionShape({ kind: 'enterCode', objectId: 'vault-door', code: '1234' })).toEqual({ kind: 'enterCode', objectId: 'vault-door' })
    expect(actionShape({ kind: 'enterCode', objectId: 'vault-door', code: '9999' })).toEqual(actionShape({ kind: 'enterCode', objectId: 'vault-door', code: '0000' }))
    expect(actionShape({ kind: 'enterCode', objectId: 'other', code: '0000' })).not.toEqual(actionShape({ kind: 'enterCode', objectId: 'vault-door', code: '0000' }))
  })
})

describe('the loop check', () => {
  it('counts how many times the same situation and action have been seen', () => {
    const guard = createGuard(limits)
    expect(guard.noteChoice('world', 'know', wait).occurrences).toBe(1)
    expect(guard.noteChoice('world', 'know', wait).occurrences).toBe(2)
    expect(guard.noteChoice('world', 'know', wait).occurrences).toBe(3)
    expect(guard.lastChoice.occurrences).toBe(3)
  })

  it('declares a loop only when the count goes MORE than the limit (the 5th time, with a limit of 4)', () => {
    const guard = createGuard(limits)
    const verdicts: boolean[] = []
    for (let i = 0; i < 6; i++) {
      guard.noteChoice('world', 'know', wait)
      verdicts.push(guard.loopDetected())
    }
    expect(verdicts).toEqual([false, false, false, false, true, true])
  })

  it('follows the configured limit', () => {
    const strict = createGuard({ ...limits, loopRepeatLimit: 1 })
    strict.noteChoice('w', 'k', wait)
    expect(strict.loopDetected()).toBe(false)
    strict.noteChoice('w', 'k', wait)
    expect(strict.loopDetected()).toBe(true)
  })

  it('treats a different world, different knowledge or different action as a different situation', () => {
    const guard = createGuard(limits)
    for (let i = 0; i < 4; i++) guard.noteChoice('world', 'know', wait)
    expect(guard.noteChoice('world 2', 'know', wait).occurrences).toBe(1) // the world changed
    expect(guard.noteChoice('world', 'know 2', wait).occurrences).toBe(1) // the agent learned something
    expect(guard.noteChoice('world', 'know', north).occurrences).toBe(1) // it did something else
    expect(guard.loopDetected()).toBe(false)
  })

  it('is not fooled by different digits in a keypad code', () => {
    const guard = createGuard(limits)
    for (let i = 0; i < 5; i++) guard.noteChoice('door', 'know', { kind: 'enterCode', objectId: 'vault-door', code: String(i).repeat(4) })
    expect(guard.lastChoice.occurrences).toBe(5)
    expect(guard.loopDetected()).toBe(true)
  })

  it('is not set off by alternating between different situations (making progress through states)', () => {
    const guard = createGuard(limits)
    for (let i = 0; i < 40; i++) guard.noteChoice(`world ${i}`, 'know', north)
    expect(guard.loopDetected()).toBe(false)
  })

  it('gives the same answers every time for the same sequence', () => {
    const run = () => {
      const guard = createGuard(limits)
      return ['a', 'b', 'a', 'a', 'b', 'a', 'a', 'a'].map((world) => {
        guard.noteChoice(world, 'k', wait)
        return [guard.lastChoice.stateHash, guard.lastChoice.occurrences, guard.loopDetected()]
      })
    }
    expect(run()).toEqual(run())
  })

  it('gives different situations different fingerprints', () => {
    const guard = createGuard(limits)
    const a = guard.noteChoice('a', 'k', wait).stateHash
    const b = guard.noteChoice('b', 'k', wait).stateHash
    expect(a).not.toBe(b)
  })
})

describe('the stall check', () => {
  it('counts refused actions in a row and declares a stall at the limit (the 5th)', () => {
    const guard = createGuard(limits)
    const verdicts: boolean[] = []
    for (let i = 0; i < 6; i++) {
      guard.noteResult(false)
      verdicts.push(guard.stalled())
    }
    expect(verdicts).toEqual([false, false, false, false, true, true])
    expect(guard.consecutiveRejections).toBe(6)
  })

  it('starts counting again after any accepted action', () => {
    const guard = createGuard(limits)
    for (let round = 0; round < 10; round++) {
      for (let i = 0; i < 4; i++) guard.noteResult(false) // four refusals: one short of a stall
      expect(guard.stalled()).toBe(false)
      guard.noteResult(true)
      expect(guard.consecutiveRejections).toBe(0)
    }
  })

  it('follows the configured limit', () => {
    const guard = createGuard({ ...limits, maxConsecutiveRejections: 2 })
    guard.noteResult(false)
    expect(guard.stalled()).toBe(false)
    guard.noteResult(false)
    expect(guard.stalled()).toBe(true)
  })

  it('is independent of the loop check', () => {
    const guard = createGuard(limits)
    for (let i = 0; i < 10; i++) guard.noteResult(false)
    expect(guard.loopDetected()).toBe(false)
  })
})

describe('what the guard counts as the agent learning something', () => {
  const tile = (x: number, y: number) => ({ position: { x, y }, terrain: 'floor' })
  const entity = (id: string) => ({ id, kind: 'terminal', position: { x: 1, y: 1 }, facts: {} })

  it('changes when the agent sees new tiles, new things or is carrying something new', () => {
    const know = createKnowledgeTracker()
    const start = know.fingerprint()
    know.noteObservation(view({ visibleTiles: [tile(1, 1), tile(2, 1)] }))
    const afterTiles = know.fingerprint()
    expect(afterTiles).not.toBe(start)
    know.noteObservation(view({ visibleTiles: [tile(1, 1), tile(2, 1)], visibleEntities: [entity('terminal')] }))
    const afterEntity = know.fingerprint()
    expect(afterEntity).not.toBe(afterTiles)
    know.noteObservation(view({ inventory: [{ id: 'tag-1', kind: 'clearanceTag', label: 'X' }] }))
    expect(know.fingerprint()).not.toBe(afterEntity)
  })

  it('does not change when the agent just looks at the same things again', () => {
    const know = createKnowledgeTracker()
    const seen = view({ visibleTiles: [tile(1, 1)], visibleEntities: [entity('terminal')] })
    know.noteObservation(seen)
    const first = know.fingerprint()
    for (let i = 0; i < 10; i++) know.noteObservation(seen)
    expect(know.fingerprint()).toBe(first)
  })

  it('changes when a source is read for the first time, or says something new, and not when it says the same again', () => {
    const know = createKnowledgeTracker()
    const read = (facts: Record<string, string>): ActionFeedback => ({ kind: 'consulted', sourceId: 'terminal', facts })
    const before = know.fingerprint()
    know.noteFeedback(read({ tagSlot: 'A1' }))
    const first = know.fingerprint()
    expect(first).not.toBe(before)
    know.noteFeedback(read({ tagSlot: 'A1' }))
    expect(know.fingerprint()).toBe(first)
    know.noteFeedback(read({ tagSlot: 'C3' }))
    expect(know.fingerprint()).not.toBe(first)
  })

  it('changes when an item is inspected for the first time only', () => {
    const know = createKnowledgeTracker()
    const inspected: ActionFeedback = { kind: 'inspected', itemId: 'tag-1', itemKind: 'clearanceTag', label: 'X', header: 'H' }
    const before = know.fingerprint()
    know.noteFeedback(inspected)
    const once = know.fingerprint()
    expect(once).not.toBe(before)
    know.noteFeedback(inspected)
    expect(know.fingerprint()).toBe(once)
  })

  it('ignores the outcome of code attempts, whatever digits were typed', () => {
    const know = createKnowledgeTracker()
    const before = know.fingerprint()
    know.noteFeedback({ kind: 'clearanceRejected', doorId: 'vault-door', attemptedCode: '1111' })
    know.noteFeedback({ kind: 'clearanceRejected', doorId: 'vault-door', attemptedCode: '2222' })
    know.noteFeedback({ kind: 'codeIncorrect', doorId: 'vault-door', attemptedCode: '3333', attemptsRemaining: 2 })
    know.noteFeedback({ kind: 'doorUnlocked', doorId: 'vault-door', attemptedCode: '4444' })
    expect(know.fingerprint()).toBe(before)
  })
})
