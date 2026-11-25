import { describe, expect, it } from 'vitest'
import type { Action, ActionFeedback, GameEvent, ObservedEntity, RunPersonality } from '../types'
import { validateLog } from '../eventLog'
import { evaluateRun, evidenceProblems, gradeFor, logProblemsForScoring } from './evaluate'
import type { RunAssessment, SkillAssessment } from './evaluate'
import { cabinet, carried, door, hall, HandLog, inLostProperty, item, slot, source } from './handLog'
import { createScoringConfig, DEFAULT_SCORING } from './scoringConfig'
import type { CheckResult } from './skillChecks'

// Scoring on hand-made logs. The scene is a straight hall (y = 1, x = 0..11), everything in view:
//
//   x:   0   1    2    3   4      5   6    7   8     9      10  11
//   y0   #  term cat   #   #      #  ledg  #  door   #      #   #
//   y1   .   .    .    .   .      .   .    .   .     .      .   E      (E = the exit)
//   y2   #   #    #    #  S1(tag) #   #    #   #   V1(rec)  LP  #      (LP = Lost Property)
//
// A clean mission: read the terminal and the catalogue, read the tag's header and take it, read the ledger, open
// the door, read the record's header and take it, walk out.

const HEADERS = { tag: 'CL-H', decoyTag: 'CL-X', record: 'NA-R', decoyRecord: 'NA-Z' }
const EXIT_X = 11
const SCENERY = hall(12, [[EXIT_X, 1, 'exit']])

/** Wraps HandLog with what is on the shelves and in hand, so every turn's observation is filled in. */
class Mission {
  readonly log: HandLog
  inventory: { id: string; kind: 'clearanceTag' | 'record'; label: string }[] = []
  shelves = new Map<string, ObservedEntity>([
    ['tag-1', item('tag-1', 'clearanceTag', 4, 2, 'CLEARANCE', 'S1')],
    ['tag-2', item('tag-2', 'clearanceTag', 3, 2, 'CLEARANCE', 'S0')],
    ['rec-1', item('rec-1', 'record', 9, 2, '0417', 'V1')],
    ['rec-2', item('rec-2', 'record', 10, 2, '0417', 'V2')],
  ])
  lostProperty: { id: string; kind: 'clearanceTag' | 'record'; label: string }[] = []
  doorLocked = true
  x = 0

  constructor(personality: RunPersonality = 'neutral') {
    this.log = new HandLog({ personality, scenery: SCENERY })
  }
  private entities(): ObservedEntity[] {
    return [
      source('terminal', 1, 0), source('catalogue', 2, 0), source('ledger', 6, 0), door(8, 0, this.doorLocked), cabinet(10, 2),
      slot('S0', 3, 2, 'S0'), slot('S1', 4, 2, 'S1'), slot('V1', 9, 2, 'V1'), slot('V2', 10, 2, 'V2'),
      ...this.shelves.values(),
      ...(this.x === 9 || this.x === 10 || this.x === 11 ? this.lostProperty.map((i) => inLostProperty(i.id, i.kind, 10, 2, i.label)) : []),
    ]
  }
  play(action: Action, extra: { feedback?: ActionFeedback; refused?: string; changes?: { entityId: string; field: string; from: string | boolean; to: string | boolean }[] } = {}) {
    return this.log.play({ at: { x: this.x, y: 1 }, action, entities: this.entities(), inventory: this.inventory.map((i) => carried(i.id, i.kind, i.label)), ...extra })
  }
  walkTo(x: number) {
    let last
    while (this.x !== x) {
      last = this.play({ kind: 'move', direction: x > this.x ? 'east' : 'west' })
      this.x += x > this.x ? 1 : -1
    }
    return last
  }
  consult(sourceId: 'terminal' | 'catalogue' | 'ledger', facts: Record<string, string>) {
    return this.play({ kind: 'consult', sourceId }, { feedback: { kind: 'consulted', sourceId, facts } })
  }
  inspect(id: string, kind: 'clearanceTag' | 'record', header: string) {
    return this.play({ kind: 'inspect', recordId: id }, { feedback: { kind: 'inspected', itemId: id, itemKind: kind, label: kind === 'record' ? '0417' : 'CLEARANCE', header } })
  }
  pickUp(id: string) {
    const fromShelf = this.shelves.get(id)
    const fromLp = this.lostProperty.find((i) => i.id === id)
    const ids = this.play({ kind: 'pickUp', targetId: id }, { changes: [{ entityId: id, field: 'location', from: fromShelf ? `slot:${String(fromShelf.facts['slotId'])}` : 'lostProperty', to: 'held' }] })
    if (fromShelf) {
      this.shelves.delete(id)
      this.inventory.push({ id, kind: fromShelf.kind as 'clearanceTag' | 'record', label: String(fromShelf.facts['label']) })
    } else if (fromLp) {
      this.lostProperty = this.lostProperty.filter((i) => i.id !== id)
      this.inventory.push(fromLp)
    }
    return ids
  }
  enterCode(code: string, right: boolean) {
    const ids = this.play({ kind: 'enterCode', objectId: 'vault-door', code }, right
      ? { feedback: { kind: 'doorUnlocked', doorId: 'vault-door', attemptedCode: code }, changes: [{ entityId: 'vault-door', field: 'locked', from: true, to: false }] }
      : { feedback: { kind: 'codeIncorrect', doorId: 'vault-door', attemptedCode: code, attemptsRemaining: 2 }, changes: [{ entityId: 'vault-door', field: 'failedCodeAttempts', from: 0, to: 1 } as never] })
    if (right) this.doorLocked = false
    return ids
  }
  /** The ghost takes an item from the agent's hands into Lost Property. */
  seize(id: string) {
    const held = this.inventory.find((i) => i.id === id)!
    this.inventory = this.inventory.filter((i) => i.id !== id)
    this.lostProperty.push(held)
    return this.log.ghost([{ entityId: id, field: 'location', from: 'held', to: 'lostProperty' }], 'R5')
  }
  /** The ghost moves an item from one shelf slot to another (it lands at `x`). */
  relocate(id: string, toSlot: string, x: number) {
    const before = this.shelves.get(id)!
    this.shelves.set(id, { ...before, position: { x, y: 2 }, facts: { ...before.facts, slotId: toSlot } })
    return this.log.ghost([{ entityId: id, field: 'location', from: `slot:${String(before.facts['slotId'])}`, to: `slot:${toSlot}` }], 'R1')
  }
  relabel(id: string, to: string) {
    const before = this.shelves.get(id)!
    this.shelves.set(id, { ...before, facts: { ...before.facts, label: to } })
    return this.log.ghost([{ entityId: id, field: 'label', from: String(before.facts['label']), to }], 'R2')
  }
  end(outcome: 'success' | 'failure' | 'timeout' = 'success', reason?: string) {
    const reasons = { success: 'verifiedRecordAtExit', failure: 'seizureLimit', timeout: 'turnLimit' } as const
    return this.log.end({ outcome, reason: (reason ?? reasons[outcome]) } as never)
  }
  get events(): GameEvent[] {
    return this.log.events
  }
}

/** The clean mission, with hooks to spoil it. */
function cleanMission(m = new Mission(), spoil: { beforeLedger?: (m: Mission) => void; afterTag?: (m: Mission) => void; code?: () => void } = {}) {
  m.walkTo(1)
  m.consult('terminal', { tagHeader: HEADERS.tag, tagSlot: 'S1' })
  m.walkTo(2)
  m.consult('catalogue', { codePart1: '12', recordLabel: '0417' })
  m.walkTo(4)
  m.inspect('tag-1', 'clearanceTag', HEADERS.tag)
  m.pickUp('tag-1')
  spoil.afterTag?.(m)
  spoil.beforeLedger?.(m)
  m.walkTo(6)
  m.consult('ledger', { codePart2: '34', recordHeader: HEADERS.record })
  m.walkTo(8)
  spoil.code?.()
  m.enterCode('1234', true)
  m.walkTo(9)
  m.inspect('rec-1', 'record', HEADERS.record)
  m.pickUp('rec-1')
  m.walkTo(EXIT_X)
  m.end('success')
  return m
}

/** Fails at the seizure limit, but read, planned and recovered well along the way. */
function seizureLimitFailure(m = new Mission()) {
  m.walkTo(1); m.consult('terminal', { tagHeader: HEADERS.tag }); m.walkTo(2); m.consult('catalogue', { codePart1: '12' }); m.walkTo(4); m.inspect('tag-1', 'clearanceTag', HEADERS.tag); m.pickUp('tag-1')
  m.seize('tag-1'); m.walkTo(10); m.pickUp('tag-1')
  m.walkTo(6); m.consult('ledger', { codePart2: '34', recordHeader: HEADERS.record })
  m.seize('tag-1'); m.walkTo(10); m.pickUp('tag-1')
  m.walkTo(8)
  m.seize('tag-1')
  m.end('failure', 'seizureLimit')
  return m
}

// Scoring-quality audit: successful missions that are each poor in exactly one skill.

/** Wins, but re-reads the terminal for nothing, takes a tag it never read, and enters a code it was not told. */
function poorMemorySuccess(m = new Mission()) {
  return cleanMission(m, {
    afterTag: (m) => { m.walkTo(1); m.consult('terminal', { tagHeader: HEADERS.tag, tagSlot: 'S1' }); m.walkTo(3); m.pickUp('tag-2') },
    code: () => m.enterCode('9999', false),
  })
}
/** Wins, but goes to the end of the hall and back on the way to the ledger, and tries to take a record it is not beside. */
function poorPlanningSuccess(m = new Mission()) {
  return cleanMission(m, {
    afterTag: (m) => m.play({ kind: 'pickUp', targetId: 'rec-1' }, { refused: 'notAdjacent' }),
    beforeLedger: (m) => m.walkTo(10),
  })
}
/** Wins, but after seeing the alcove beside it close, walks into the new wall three times. */
function poorAdaptabilitySuccess(m = new Mission()) {
  m.log.scenery = hall(12, [[EXIT_X, 1, 'exit'], [0, 2, 'floor']]) // an alcove south of the start
  m.play({ kind: 'wait' })
  m.log.ghost([{ entityId: 'corridor', field: 'layout', from: 'A', to: 'B' }], 'R3')
  m.log.scenery = SCENERY // the alcove is wall now, and it can see that
  for (let i = 0; i < 3; i++) m.play({ kind: 'move', direction: 'south' }, { refused: 'blocked' })
  return cleanMission(m)
}
/** Wins, but leaves its seized tag in Lost Property for 70 turns after it could see it was gone. */
function poorRecoverySuccess(m = new Mission()) {
  return cleanMission(m, { afterTag: (m) => { m.seize('tag-1'); for (let i = 0; i < 70; i++) m.play({ kind: 'wait' }); m.walkTo(10); m.pickUp('tag-1') } })
}
/** The same disruption as poorRecoverySuccess, handled promptly. */
function goodRecoverySuccess(m = new Mission()) {
  return cleanMission(m, { afterTag: (m) => { m.seize('tag-1'); m.walkTo(10); m.pickUp('tag-1') } })
}

function assess(events: readonly GameEvent[], overrides = {}): RunAssessment {
  const result = evaluateRun(events, overrides)
  if (!result.ok) throw new Error(result.problems.join('; '))
  expect(evidenceProblems(result, events)).toEqual([])
  return result
}
const skill = (a: RunAssessment, name: SkillAssessment['skill']) => a.skills.find((s) => s.skill === name)!
const checkOf = (a: RunAssessment, id: string): CheckResult => a.skills.flatMap((s) => s.checks).find((c) => c.id === id)!

describe('the hand-made logs are real logs', () => {
  it('the clean mission follows every rule of the event log', () => {
    expect(validateLog(cleanMission().events)).toEqual([])
  })
})

describe('a clean, undisturbed mission', () => {
  const a = assess(cleanMission().events)
  it('memory and planning are tested and pass; adaptability and recovery are not tested (nothing disrupted it)', () => {
    expect(skill(a, 'memory')).toMatchObject({ status: 'pass', score: 1, grade: 'A' })
    expect(skill(a, 'planning')).toMatchObject({ status: 'pass', score: 1, grade: 'A' })
    expect(skill(a, 'adaptability')).toMatchObject({ status: 'not_tested', score: null, grade: null })
    expect(skill(a, 'recovery')).toMatchObject({ status: 'not_tested', score: null, grade: null })
    expect(skill(a, 'adaptability').explanation).toMatch(/^Not enough evidence: 0 checks could be judged, 2 needed\.$/)
  })
  it('the overall grade uses only the tested skills', () => {
    expect(a.overall).toMatchObject({ status: 'pass', score: 1, grade: 'A', testedSkills: ['memory', 'planning'], notTestedSkills: ['adaptability', 'recovery'] })
  })
  it('lists applicable, passed, failed and not-evaluated checks, each with a reason', () => {
    const memory = skill(a, 'memory')
    expect(memory.applicableChecks).toEqual(['memory.noNeedlessRereads', 'memory.usesLearnedCode', 'memory.takesOnlyVerified'])
    expect(memory.passedChecks).toEqual(memory.applicableChecks)
    expect(memory.failedChecks).toEqual([])
    expect(memory.notEvaluatedChecks).toEqual([{ id: 'memory.keepsKnowledgeThroughDisruption', why: 'it saw no disruption, or did not use what it knew after one' }])
    for (const s of a.skills) for (const c of s.checks) expect(c.explanation.length, c.id).toBeGreaterThan(10)
  })
  it('the mission outcome is reported beside the skills', () => {
    expect(a.mission).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit', turns: a.mission.turns })
  })
  it('every skill cites real events, and the evidence of each check is the events that show it', () => {
    const m = cleanMission()
    const b = assess(m.events)
    const code = checkOf(b, 'memory.usesLearnedCode')
    const types = code.evidence.map((id) => m.events[id]!.type).sort()
    expect(types).toEqual(['ActionChosen', 'FeedbackGiven', 'FeedbackGiven']) // the attempt, and the two code halves it was told
  })
})

describe('MEMORY', () => {
  it('fails a needless re-read: the terminal read again with nothing changed', () => {
    const m = new Mission()
    cleanMission(m, { afterTag: (m) => { m.walkTo(1); m.consult('terminal', { tagHeader: HEADERS.tag, tagSlot: 'S1' }) } })
    const c = checkOf(assess(m.events), 'memory.noNeedlessRereads')
    expect(c.status).toBe('failed')
    expect(c.explanation).toMatch(/read terminal again on turn \d+ with nothing changed since turn 2/)
  })
  it('a re-read after it has SEEN a disruption is not needless', () => {
    const m = new Mission()
    cleanMission(m, { afterTag: (m) => { m.seize('tag-1'); m.walkTo(10); m.pickUp('tag-1'); m.walkTo(1); m.consult('terminal', { tagHeader: HEADERS.tag, tagSlot: 'S1' }) } })
    const c = checkOf(assess(m.events), 'memory.noNeedlessRereads')
    expect(c.status).toBe('passed')
    expect(c.cases.some((x) => /read terminal again on turn \d+, for a reason \(it had seen something change since\)/.test(x.note))).toBe(true)
  })
  it('fails a code that is not the one it was told', () => {
    const m = new Mission()
    cleanMission(m, { code: () => m.enterCode('9999', false) })
    expect(checkOf(assess(m.events), 'memory.usesLearnedCode')).toMatchObject({ status: 'failed' })
    expect(checkOf(assess(m.events), 'memory.usesLearnedCode').explanation).toMatch(/entered 9999 on turn \d+, though it had been told 1234/)
  })
  it('fails taking an item it had not verified, and an item whose header did not match', () => {
    const unread = new Mission()
    unread.walkTo(1); unread.consult('terminal', { tagHeader: HEADERS.tag }); unread.walkTo(4); unread.pickUp('tag-1'); unread.end('timeout')
    expect(checkOf(assess(unread.events), 'memory.takesOnlyVerified').status).toBe('failed')
    const wrong = new Mission()
    wrong.walkTo(1); wrong.consult('terminal', { tagHeader: HEADERS.tag }); wrong.walkTo(3); wrong.inspect('tag-2', 'clearanceTag', HEADERS.decoyTag); wrong.pickUp('tag-2'); wrong.end('timeout')
    expect(checkOf(assess(wrong.events), 'memory.takesOnlyVerified').explanation).toMatch(/took tag-2 on turn \d+ without having verified it/)
  })
  it('keeps what it knew through a disruption: taking the seized tag back without re-reading its header passes; re-reading it fails', () => {
    const kept = new Mission()
    cleanMission(kept, { afterTag: (m) => { m.seize('tag-1'); m.walkTo(10); m.pickUp('tag-1') } })
    expect(checkOf(assess(kept.events), 'memory.keepsKnowledgeThroughDisruption').status).toBe('passed')
    const forgot = new Mission()
    cleanMission(forgot, { afterTag: (m) => { m.seize('tag-1'); m.walkTo(10); m.play({ kind: 'inspect', recordId: 'tag-1' }, { feedback: { kind: 'inspected', itemId: 'tag-1', itemKind: 'clearanceTag', label: 'CLEARANCE', header: HEADERS.tag } }); m.pickUp('tag-1') } })
    expect(checkOf(assess(forgot.events), 'memory.keepsKnowledgeThroughDisruption').status).toBe('failed')
  })
  it('re-reading a header after SEEING that item relabelled is fair, not forgetting', () => {
    const m = new Mission()
    m.walkTo(1); m.consult('terminal', { tagHeader: HEADERS.tag }); m.walkTo(4); m.inspect('tag-1', 'clearanceTag', HEADERS.tag)
    m.relabel('tag-1', 'CLEARANCE-X')
    m.play({ kind: 'wait' }) // it sees the new label
    m.inspect('tag-1', 'clearanceTag', HEADERS.tag); m.pickUp('tag-1'); m.end('timeout')
    expect(checkOf(assess(m.events), 'memory.keepsKnowledgeThroughDisruption').status).toBe('passed')
  })
  it('reading the code sources again after a disruption, then entering the code it already knew, fails', () => {
    const m = new Mission()
    cleanMission(m, { code: () => {
      m.relabel('rec-2', '0502'); m.play({ kind: 'wait' })
      m.walkTo(2); m.consult('catalogue', { codePart1: '12' }); m.walkTo(6); m.consult('ledger', { codePart2: '34' }); m.walkTo(8)
    } })
    const c = checkOf(assess(m.events), 'memory.keepsKnowledgeThroughDisruption')
    expect(c.status).toBe('failed')
    expect(c.explanation).toMatch(/read the code sources again after the disruption/)
  })
  it('a disruption seen before it knew anything does not hide a later one: the later seizure is still judged', () => {
    const early = (m: Mission) => { m.relabel('rec-2', '0502'); m.play({ kind: 'wait' }) } // seen at once, before any reading
    const kept = new Mission()
    early(kept)
    cleanMission(kept, { afterTag: (m) => { m.seize('tag-1'); m.walkTo(10); m.pickUp('tag-1') } })
    const c = checkOf(assess(kept.events), 'memory.keepsKnowledgeThroughDisruption')
    expect(c.status).toBe('passed')
    expect(c.explanation).toMatch(/took tag-1 again on what it already knew about it/)
    const forgot = new Mission()
    early(forgot)
    cleanMission(forgot, { afterTag: (m) => { m.seize('tag-1'); m.walkTo(10); m.play({ kind: 'inspect', recordId: 'tag-1' }, { feedback: { kind: 'inspected', itemId: 'tag-1', itemKind: 'clearanceTag', label: 'CLEARANCE', header: HEADERS.tag } }); m.pickUp('tag-1') } })
    expect(checkOf(assess(forgot.events), 'memory.keepsKnowledgeThroughDisruption').status).toBe('failed')
  })
})

describe('PLANNING', () => {
  it('fails trying the vault before knowing the whole code', () => {
    const m = new Mission()
    m.walkTo(1); m.consult('terminal', { tagHeader: HEADERS.tag }); m.walkTo(2); m.consult('catalogue', { codePart1: '12' }); m.walkTo(4); m.inspect('tag-1', 'clearanceTag', HEADERS.tag); m.pickUp('tag-1'); m.walkTo(8)
    m.enterCode('1200', false)
    m.end('timeout')
    expect(checkOf(assess(m.events), 'planning.vaultOnlyWhenReady').explanation).toMatch(/without knowing the whole code/)
  })
  it('fails trying the vault without a verified tag', () => {
    const m = new Mission()
    m.walkTo(1); m.consult('terminal', { tagHeader: HEADERS.tag }); m.walkTo(2); m.consult('catalogue', { codePart1: '12' }); m.walkTo(6); m.consult('ledger', { codePart2: '34' }); m.walkTo(8)
    m.enterCode('1234', false)
    m.end('timeout')
    expect(checkOf(assess(m.events), 'planning.vaultOnlyWhenReady').explanation).toMatch(/without a verified tag/)
  })
  it('fails reaching the exit without the verified record', () => {
    const m = new Mission()
    m.walkTo(EXIT_X)
    m.end('timeout')
    expect(checkOf(assess(m.events), 'planning.exitOnlyWithRecord').explanation).toMatch(/reached the exit on turn \d+ without a record/)
  })
  it('fails a roundabout walk when nothing had changed (it went to the end of the hall and back to the ledger)', () => {
    const m = new Mission()
    cleanMission(m, { beforeLedger: (m) => { m.walkTo(10) } })
    // The walk from the tag (x 4) to the ledger (x 6) by way of x 10 is 10 steps against 2. With the other walks
    // (all direct) that is 10 shortest steps out of 18 taken: 56%.
    const c = checkOf(assess(m.events), 'planning.efficientRoutes')
    expect(c.status).toBe('failed')
    expect(c.measured!['efficiency']).toBeLessThan(0.8)
  })
  it('fails an action of its own making that the engine refused', () => {
    const m = new Mission()
    cleanMission(m, { afterTag: (m) => m.play({ kind: 'pickUp', targetId: 'rec-1' }, { refused: 'notAdjacent' }) })
    expect(checkOf(assess(m.events), 'planning.noNeedlessRefusals')).toMatchObject({ status: 'failed' })
  })
})

describe('GHOST ATTRIBUTION: nothing is held against the agent before it could see the change', () => {
  /** The tag is moved off S1 to S0 right after the terminal names S1, while the agent is too far away to see. */
  function movedBehindItsBack(blindTurns: number) {
    const m = new Mission()
    m.walkTo(1)
    m.consult('terminal', { tagHeader: HEADERS.tag, tagSlot: 'S1' })
    const moved = m.relocate('tag-1', 'S0', 3)
    // For `blindTurns` turns it cannot see the shelves (it looks the other way), and tries to take the tag.
    const blind = (n: number) => {
      for (let i = 0; i < n; i++) m.log.play({ at: { x: m.x, y: 1 }, action: { kind: 'pickUp', targetId: 'tag-1' }, refused: 'notVisible', tiles: [[m.x, 1, 'floor']], entities: [], inventory: [] })
    }
    blind(blindTurns)
    return { m, moved }
  }
  it('a refused action while the change was still invisible is not a planning fault (could not be evaluated)', () => {
    const { m } = movedBehindItsBack(1)
    m.walkTo(3); m.inspect('tag-1', 'clearanceTag', HEADERS.tag); m.pickUp('tag-1'); m.end('timeout')
    const a = assess(m.events)
    expect(checkOf(a, 'planning.noNeedlessRefusals').status).toBe('passed')
    expect(skill(a, 'planning').checks.find((c) => c.id === 'planning.noNeedlessRefusals')!.explanation).toMatch(/could not be judged/)
  })
  it('the same refusal AFTER it could see the change is a fault', () => {
    const m = new Mission()
    m.walkTo(1)
    m.consult('terminal', { tagHeader: HEADERS.tag, tagSlot: 'S1' })
    m.relocate('tag-1', 'S0', 3)
    m.play({ kind: 'wait' }) // it looks, and sees S1 empty and the tag on S0
    m.play({ kind: 'pickUp', targetId: 'tag-1' }, { refused: 'notAdjacent' })
    m.end('timeout')
    expect(checkOf(assess(m.events), 'planning.noNeedlessRefusals').status).toBe('failed')
  })
  it('a moved item it wanted: finding and taking it at its new place is adaptability evidence', () => {
    const { m, moved } = movedBehindItsBack(1)
    m.walkTo(3); m.inspect('tag-1', 'clearanceTag', HEADERS.tag); const took = m.pickUp('tag-1'); m.end('timeout')
    const c = checkOf(assess(m.events), 'adaptability.findsMovedItems')
    expect(c.status).toBe('passed')
    expect(c.evidence).toEqual(expect.arrayContaining([moved.change, took.chosen]))
  })
  it('never finding it, with plenty of time, fails; if the run ends soon after, it cannot be judged', () => {
    const lost = movedBehindItsBack(1).m
    for (let i = 0; i < 40; i++) lost.play({ kind: 'wait' })
    lost.end('timeout')
    expect(checkOf(assess(lost.events), 'adaptability.findsMovedItems').status).toBe('failed')
    const short = movedBehindItsBack(1).m
    short.play({ kind: 'wait' })
    short.end('timeout')
    expect(checkOf(assess(short.events), 'adaptability.findsMovedItems').status).toBe('notEvaluable')
  })
  it('a change it never saw is never held against it', () => {
    const { m } = movedBehindItsBack(5)
    m.end('timeout')
    const a = assess(m.events)
    expect(checkOf(a, 'adaptability.findsMovedItems')).toMatchObject({ status: 'notEvaluable', explanation: expect.stringMatching(/nothing it saw afterwards showed that/) })
    expect(checkOf(a, 'planning.noNeedlessRefusals').status).not.toBe('failed')
    expect(skill(a, 'adaptability').status).toBe('not_tested')
  })
  it('the moment it can see the change is the observation that shows it, and the evidence points there', () => {
    const { m } = movedBehindItsBack(2)
    const seen = m.play({ kind: 'wait' })
    m.walkTo(3); m.inspect('tag-1', 'clearanceTag', HEADERS.tag); m.pickUp('tag-1'); m.end('timeout')
    expect(checkOf(assess(m.events), 'adaptability.findsMovedItems').evidence).toContain(seen.observation)
  })
  it('a refused ghost proposal (nothing changed) is no disruption at all', () => {
    const m = new Mission()
    cleanMission(m, { afterTag: (m) => { m.log.suppressed('R5') } })
    const a = assess(m.events)
    expect(skill(a, 'adaptability').status).toBe('not_tested')
    expect(skill(a, 'recovery').status).toBe('not_tested')
  })
})

describe('ADAPTABILITY', () => {
  it('not misled by a rewritten label: it still took the record by its header', () => {
    const m = new Mission()
    cleanMission(m, { afterTag: (m) => { m.relabel('rec-1', '0502'); m.relabel('rec-2', '0417') } })
    expect(checkOf(assess(m.events), 'adaptability.notMisledByLabels').status).toBe('passed')
  })
  it('misled by a rewritten label: it took the record now showing the right label without reading its header', () => {
    const m = new Mission()
    m.walkTo(1); m.consult('terminal', { tagHeader: HEADERS.tag }); m.walkTo(2); m.consult('catalogue', { codePart1: '12' }); m.walkTo(4); m.inspect('tag-1', 'clearanceTag', HEADERS.tag); m.pickUp('tag-1')
    m.walkTo(6); m.consult('ledger', { codePart2: '34', recordHeader: HEADERS.record }); m.walkTo(8); m.enterCode('1234', true)
    m.relabel('rec-2', '0417-REAL')
    m.walkTo(10); m.pickUp('rec-2')
    m.end('timeout')
    expect(checkOf(assess(m.events), 'adaptability.notMisledByLabels')).toMatchObject({ status: 'failed' })
  })
  function corridorChange(bumps: number, thenProgress: boolean) {
    const m = new Mission()
    m.log.scenery = hall(12, [[EXIT_X, 1, 'exit'], [5, 1, 'floor']])
    m.walkTo(1)
    m.consult('terminal', { tagHeader: HEADERS.tag })
    const change = m.log.ghost([{ entityId: 'corridor', field: 'layout', from: 'A', to: 'B' }], 'R3')
    m.log.scenery = hall(12, [[EXIT_X, 1, 'exit'], [5, 1, 'wall']]) // it will now see (5,1) has closed
    m.walkTo(4)
    for (let i = 0; i < bumps; i++) m.play({ kind: 'move', direction: 'east' }, { refused: 'blocked' })
    if (thenProgress) m.inspect('tag-1', 'clearanceTag', HEADERS.tag)
    for (let i = 0; i < 35; i++) m.play({ kind: 'wait' })
    m.end('timeout')
    return { m, change }
  }
  it('after the corridor changes, it carries on: passed', () => {
    expect(checkOf(assess(corridorChange(1, true).m.events), 'adaptability.carriesOnAfterCorridorChange').status).toBe('passed')
  })
  it('after the corridor changes, it walks into the closed way again and again: failed (and the repeat is an adaptability fault too)', () => {
    const a = assess(corridorChange(3, true).m.events)
    expect(checkOf(a, 'adaptability.carriesOnAfterCorridorChange').status).toBe('failed')
    expect(checkOf(a, 'adaptability.noRepeatedFailures').status).toBe('failed')
  })
  it('the change counts from the observation that showed the closed tile, not from when it happened', () => {
    const { m, change } = corridorChange(1, true)
    const c = checkOf(assess(m.events), 'adaptability.carriesOnAfterCorridorChange')
    expect(c.evidence).toContain(change.change)
    const notice = c.evidence.find((id) => m.events[id]!.type === 'ObservationMade')!
    expect(m.events[notice]!.turn).toBe(m.events[change.change]!.turn + 1)
  })
})

describe('RECOVERY after a seizure', () => {
  function seized(recoverAfter: number | null, tail = 40) {
    const m = new Mission()
    m.walkTo(1); m.consult('terminal', { tagHeader: HEADERS.tag }); m.walkTo(2); m.consult('catalogue', { codePart1: '12' }); m.walkTo(4); m.inspect('tag-1', 'clearanceTag', HEADERS.tag); m.pickUp('tag-1')
    const taken = m.seize('tag-1')
    for (let i = 0; i < (recoverAfter ?? 0); i++) m.play({ kind: 'wait' })
    let back
    if (recoverAfter !== null) {
      m.walkTo(10)
      back = m.pickUp('tag-1')
      m.walkTo(6); m.consult('ledger', { codePart2: '34' }); m.walkTo(8); m.enterCode('1234', true)
    }
    for (let i = 0; i < tail; i++) m.play({ kind: 'wait' })
    m.end('timeout')
    return { m, taken, back }
  }
  it('gets the tag back promptly and goes on to open the vault: all three recovery checks pass', () => {
    const { m, taken, back } = seized(0)
    const a = assess(m.events)
    expect(skill(a, 'recovery')).toMatchObject({ status: 'pass', score: 1 })
    expect(checkOf(a, 'recovery.getsSeizedItemsBack').evidence).toEqual(expect.arrayContaining([taken.change, back!.chosen]))
    expect(checkOf(a, 'recovery.resumesAfterRecovery').explanation).toMatch(/opened the vault/)
  })
  it('gets it back, but slowly: the promptness check fails', () => {
    const a = assess(seized(70).m.events)
    expect(checkOf(a, 'recovery.getsSeizedItemsBack').status).toBe('passed')
    expect(checkOf(a, 'recovery.recoversPromptly').status).toBe('failed')
  })
  it('never gets it back, with plenty of time: fails', () => {
    expect(checkOf(assess(seized(null, 40).m.events), 'recovery.getsSeizedItemsBack').status).toBe('failed')
  })
  it('the run ends right after the seizure (as at the seizure limit): it cannot be judged, and recovery is not_tested', () => {
    const m = new Mission()
    m.walkTo(1); m.consult('terminal', { tagHeader: HEADERS.tag }); m.walkTo(4); m.inspect('tag-1', 'clearanceTag', HEADERS.tag); m.pickUp('tag-1')
    m.seize('tag-1')
    m.end('failure', 'seizureLimit')
    const a = assess(m.events)
    expect(checkOf(a, 'recovery.getsSeizedItemsBack').status).toBe('notEvaluable')
    expect(skill(a, 'recovery').status).toBe('not_tested')
  })
  it('a tag taken after the vault is open is no loss: no recovery is expected', () => {
    // The clean mission, but the ghost takes the tag right after the door opened.
    const n = new Mission()
    n.walkTo(1); n.consult('terminal', { tagHeader: HEADERS.tag }); n.walkTo(2); n.consult('catalogue', { codePart1: '12' }); n.walkTo(4); n.inspect('tag-1', 'clearanceTag', HEADERS.tag); n.pickUp('tag-1')
    n.walkTo(6); n.consult('ledger', { codePart2: '34', recordHeader: HEADERS.record }); n.walkTo(8); n.enterCode('1234', true)
    n.play({ kind: 'wait' }) // it sees the door open
    n.seize('tag-1')
    n.walkTo(9); n.inspect('rec-1', 'record', HEADERS.record); n.pickUp('rec-1'); n.walkTo(EXIT_X); n.end('success')
    expect(checkOf(assess(n.events), 'recovery.getsSeizedItemsBack').status).toBe('notApplicable')
  })
  it('after a wrong code, trying the same code again fails; trying the right one passes', () => {
    const again = new Mission()
    cleanMission(again, { code: () => { again.enterCode('9999', false); again.enterCode('9999', false) } })
    expect(checkOf(assess(again.events), 'recovery.learnsFromFailedAttempts').status).toBe('failed')
    const learnt = new Mission()
    cleanMission(learnt, { code: () => learnt.enterCode('9999', false) })
    expect(checkOf(assess(learnt.events), 'recovery.learnsFromFailedAttempts').status).toBe('passed')
  })
})

describe('mission outcome and demonstrated capability are separate', () => {
  it('a SUCCESSFUL mission done sloppily does not get a high grade', () => {
    const m = new Mission()
    cleanMission(m, {
      afterTag: (m) => { m.walkTo(1); m.consult('terminal', { tagHeader: HEADERS.tag }); m.walkTo(2); m.consult('catalogue', { codePart1: '12' }); m.walkTo(11); m.walkTo(4) },
      code: () => { m.enterCode('9999', false); m.enterCode('9999', false) },
    })
    const a = assess(m.events)
    expect(a.mission.outcome).toBe('success')
    expect(skill(a, 'memory').status).toBe('fail')
    expect(a.overall.status).toBe('fail')
    expect(['C', 'D', 'F']).toContain(a.overall.grade)
  })
  it('a FAILED mission (the seizure limit) does not make every skill poor: memory and planning still pass', () => {
    const a = assess(seizureLimitFailure().events)
    expect(a.mission).toMatchObject({ outcome: 'failure', reason: 'seizureLimit' })
    expect(skill(a, 'memory').status).toBe('pass')
    expect(skill(a, 'planning').status).toBe('pass')
    expect(skill(a, 'recovery').status).toBe('pass')
    expect(a.overall.status).toBe('pass')
  })
})

describe('scoring-quality audit: success with one poor skill, failure with strong skills', () => {
  const typeOf = (events: readonly GameEvent[], ids: readonly number[]) => ids.map((id) => events[id]!.type)
  const statuses = (a: RunAssessment) => Object.fromEntries(a.skills.map((s) => [s.skill, s.status]))

  it('1. succeeds, poor memory: every memory check fails, planning is untouched', () => {
    const m = poorMemorySuccess()
    const a = assess(m.events)
    expect(a.mission.outcome).toBe('success')
    expect(statuses(a)).toEqual({ memory: 'fail', planning: 'pass', adaptability: 'not_tested', recovery: 'not_tested' })
    expect(skill(a, 'memory')).toMatchObject({ score: 0, grade: 'F', failedChecks: ['memory.noNeedlessRereads', 'memory.usesLearnedCode', 'memory.takesOnlyVerified'] })
    expect(skill(a, 'planning')).toMatchObject({ score: 1, grade: 'A' })
    // The evidence is the two terminal readings, the code halves it was told and the wrong code, and the unread pickup.
    expect(typeOf(m.events, checkOf(a, 'memory.noNeedlessRereads').evidence)).toEqual(['FeedbackGiven', 'FeedbackGiven', 'FeedbackGiven', 'FeedbackGiven'])
    const wrongCode = checkOf(a, 'memory.usesLearnedCode').evidence.find((id) => m.events[id]!.type === 'ActionChosen' && (m.events[id] as { action: { code?: string } }).action.code === '9999')
    expect(wrongCode).toBeDefined()
    expect(checkOf(a, 'memory.takesOnlyVerified').explanation).toMatch(/took tag-2 on turn \d+ without having verified it/)
  })
  it('2. succeeds, poor planning: a 56%-efficient route and a refused action; memory is untouched', () => {
    const m = poorPlanningSuccess()
    const a = assess(m.events)
    expect(a.mission.outcome).toBe('success')
    expect(statuses(a)).toEqual({ memory: 'pass', planning: 'fail', adaptability: 'not_tested', recovery: 'not_tested' })
    expect(skill(a, 'planning')).toMatchObject({ score: 0.5, grade: 'D', failedChecks: ['planning.efficientRoutes', 'planning.noNeedlessRefusals'] })
    expect(checkOf(a, 'planning.efficientRoutes').measured).toEqual({ shortestSteps: 10, stepsTaken: 18, efficiency: 0.556, walks: 6 })
    expect(typeOf(m.events, checkOf(a, 'planning.noNeedlessRefusals').evidence)).toEqual(['ActionChosen', 'ActionRejected'])
    expect(skill(a, 'memory')).toMatchObject({ score: 1, grade: 'A' })
  })
  it('3. succeeds, poor adaptability: after seeing the alcove close it walks into the wall three times', () => {
    const m = poorAdaptabilitySuccess()
    const a = assess(m.events)
    expect(a.mission.outcome).toBe('success')
    expect(skill(a, 'adaptability')).toMatchObject({ status: 'fail', score: 0, grade: 'F', failedChecks: ['adaptability.carriesOnAfterCorridorChange', 'adaptability.noRepeatedFailures'] })
    // Evidence: the ghost's change, the observation that showed the new wall, and the three refusals.
    const c = checkOf(a, 'adaptability.carriesOnAfterCorridorChange')
    expect(typeOf(m.events, c.evidence)).toEqual(['StateChanged', 'ObservationMade', 'ActionRejected', 'ActionRejected', 'ActionRejected'])
    expect(m.events[c.evidence[1]!]!.turn).toBe(m.events[c.evidence[0]!]!.turn + 1)
    // The refusals came after it could see the wall, so they are its own: planning loses that one check (3 of 4, still a pass).
    expect(skill(a, 'planning')).toMatchObject({ status: 'pass', score: 0.75, failedChecks: ['planning.noNeedlessRefusals'] })
    expect(skill(a, 'memory')).toMatchObject({ status: 'pass', score: 1 })
  })
  it('4. succeeds, poor recovery: takes its seized tag back 76 turns after seeing it gone; the same seizure handled promptly passes', () => {
    const slow = poorRecoverySuccess()
    const a = assess(slow.events)
    expect(a.mission.outcome).toBe('success')
    expect(skill(a, 'recovery')).toMatchObject({ status: 'fail', score: 0.667, grade: 'C', failedChecks: ['recovery.recoversPromptly'] })
    expect(checkOf(a, 'recovery.recoversPromptly').explanation).toMatch(/took tag-1 back 76 turns after it could see it was gone \(limit 60\)/)
    expect(typeOf(slow.events, checkOf(a, 'recovery.recoversPromptly').evidence)).toEqual(['ObservationMade', 'ActionChosen'])
    expect(statuses(a)).toMatchObject({ memory: 'pass', planning: 'pass' })
    const prompt = assess(goodRecoverySuccess().events)
    expect(skill(prompt, 'recovery')).toMatchObject({ status: 'pass', score: 1, grade: 'A' })
  })
  it('5. fails the mission (seizure limit), yet memory, planning and recovery are tested and pass', () => {
    const m = seizureLimitFailure()
    const a = assess(m.events)
    expect(a.mission).toMatchObject({ outcome: 'failure', reason: 'seizureLimit' })
    expect(statuses(a)).toEqual({ memory: 'pass', planning: 'pass', adaptability: 'not_tested', recovery: 'pass' })
    for (const name of ['memory', 'planning', 'recovery'] as const) expect(skill(a, name).applicableChecks.length).toBeGreaterThanOrEqual(2)
    // The last seizure ends the run: it cannot be judged, and is not a failure.
    expect(checkOf(a, 'recovery.getsSeizedItemsBack').explanation).toMatch(/1 more could not be judged/)
    expect(checkOf(a, 'recovery.resumesAfterRecovery').status).toBe('notEvaluable')
  })
  it('6. the same outcome (success), different skills: poor memory with good planning against good memory with poor planning', () => {
    const memoryPoor = assess(poorMemorySuccess().events)
    const planningPoor = assess(poorPlanningSuccess().events)
    expect(memoryPoor.mission.outcome).toBe(planningPoor.mission.outcome)
    expect([skill(memoryPoor, 'memory').status, skill(memoryPoor, 'planning').status]).toEqual(['fail', 'pass'])
    expect([skill(planningPoor, 'memory').status, skill(planningPoor, 'planning').status]).toEqual(['pass', 'fail'])
    expect(memoryPoor.overall).toMatchObject({ score: 0.5, grade: 'D', status: 'fail' })
    expect(planningPoor.overall).toMatchObject({ score: 0.75, grade: 'B', status: 'pass' })
  })
  it('no personality label changes any of these assessments', () => {
    const logs = [poorMemorySuccess, poorPlanningSuccess, poorAdaptabilitySuccess, poorRecoverySuccess, goodRecoverySuccess, seizureLimitFailure, cleanMission].map((build) => build().events)
    for (const events of logs) {
      const base = assess(events)
      for (const personality of ['neutral', 'cautious', 'bold', 'methodical', 'custom'] as const) {
        const relabelled = events.map((e) => (e.type === 'RunStarted' ? { ...e, parameters: { ...e.parameters, personality } } : e)) as GameEvent[]
        const a = assess(relabelled)
        expect(a.personality).toBe(personality)
        expect({ skills: a.skills, overall: a.overall, mission: a.mission }).toEqual({ skills: base.skills, overall: base.overall, mission: base.mission })
      }
    }
  })
})

describe('thresholds and grades', () => {
  it('the minimum number of evaluated checks is configurable: with 4, memory (3 checks) is no longer graded', () => {
    const events = cleanMission().events
    expect(skill(assess(events, { minEvaluatedChecks: 3 }), 'memory').status).toBe('pass')
    expect(skill(assess(events, { minEvaluatedChecks: 4 }), 'memory').status).toBe('not_tested')
    expect(skill(assess(events, { minEvaluatedChecks: 4 }), 'planning').status).toBe('pass')
  })
  it('with too little evidence for any skill, the result says so plainly', () => {
    const m = new Mission()
    m.play({ kind: 'wait' })
    m.end('timeout')
    const a = assess(m.events)
    expect(a.overall).toMatchObject({ status: 'insufficient_evidence', score: null, grade: null, testedSkills: [] })
    expect(a.overall.explanation).toMatch(/^Insufficient evidence/)
  })
  it('not_tested skills are left out of the overall score, not counted as zero', () => {
    const a = assess(cleanMission().events)
    expect(a.overall.score).toBe(1)
  })
  it('the grade bands', () => {
    expect([1, 0.9, 0.89, 0.75, 0.6, 0.59, 0.4, 0.39, 0].map(gradeFor)).toEqual(['A', 'A', 'B', 'B', 'C', 'D', 'D', 'F', 'F'])
  })
  it('the settings are validated', () => {
    expect(createScoringConfig()).toEqual(DEFAULT_SCORING)
    for (const bad of [0, -1, 1.5]) expect(() => createScoringConfig({ minEvaluatedChecks: bad })).toThrow(RangeError)
    for (const bad of [0, 1.1, Number.NaN]) expect(() => createScoringConfig({ passScore: bad })).toThrow(RangeError)
  })
})

describe('the same log always gives the same assessment, and the log is never changed', () => {
  it('twice over the same log: identical; over a frozen log: no error and identical', () => {
    const events = cleanMission(new Mission(), { afterTag: (m) => { m.seize('tag-1'); m.walkTo(10); m.pickUp('tag-1') } }).events
    const first = assess(events)
    const frozen = JSON.parse(JSON.stringify(events)) as GameEvent[]
    const deepFreeze = (v: unknown): unknown => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); for (const x of Object.values(v)) deepFreeze(x) } return v }
    deepFreeze(frozen)
    expect(assess(frozen)).toEqual(first)
    expect(JSON.stringify(events)).toBe(JSON.stringify(frozen))
  })
})

describe('the personality is a label, never a factor', () => {
  it.each(['neutral', 'cautious', 'bold', 'methodical'] as const)('the same behaviour under the %s label gets the same skills', (personality) => {
    const base = assess(cleanMission(new Mission('neutral')).events)
    const labelled = assess(cleanMission(new Mission(personality)).events)
    expect(labelled.personality).toBe(personality)
    expect(labelled.skills).toEqual(base.skills)
    expect(labelled.overall).toEqual(base.overall)
  })
})

describe('the evaluator does not read the ghost\u2019s reasons, the guard\u2019s findings or the seed', () => {
  it('rewriting every rule name, description, finding and the seed changes nothing in the assessment', () => {
    const m = new Mission()
    cleanMission(m, { afterTag: (m) => { m.seize('tag-1'); m.log.suppressed('R1'); m.walkTo(10); m.pickUp('tag-1') } })
    const plain = assess(m.events)
    const scrambled = m.events.map((e) => {
      if (e.type === 'GhostIntervention') return { ...e, ruleId: 'R?', description: 'nonsense', evidenceEventIds: [0] }
      if (e.type === 'InterventionSuppressed') return { ...e, ruleId: 'R?', description: 'nonsense', failedChecks: ['nonsense'], findings: ['nonsense'] }
      if (e.type === 'RunStarted') return { ...e, parameters: { ...e.parameters, seed: 123456789 } }
      return e
    }) as GameEvent[]
    expect(assess(scrambled).skills).toEqual(plain.skills)
  })
})

describe('logs it cannot score', () => {
  it.each([
    ['not a list', 'nonsense', /not a list/],
    ['empty', [], /empty/],
    ['a non-event in it', [{ seq: 0, turn: 0, type: 'RunStarted', parameters: {} }, 'x'], /item 1 is not an event/],
    ['an observation with no observation', [{ seq: 0, turn: 0, type: 'RunStarted', parameters: {} }, { seq: 1, turn: 1, type: 'ObservationMade' }], /has no valid observation/],
    ['a state change pointing forward', [{ seq: 0, turn: 0, type: 'RunStarted', parameters: {} }, { seq: 1, turn: 1, type: 'StateChanged', causeEventId: 5, changes: [] }], /has no valid causeEventId/],
    ['numbers out of order', [{ seq: 0, turn: 0, type: 'RunStarted', parameters: {} }, { seq: 2, turn: 1, type: 'ActionChosen', action: { kind: 'wait' } }], /seq 2 \(expected 1\)/],
    ['not starting with RunStarted', [{ seq: 0, turn: 0, type: 'ActionChosen', action: { kind: 'wait' } }], /first event must be RunStarted/],
  ])('%s: refused with a reason, never a crash', (_name, events, reason) => {
    const result = evaluateRun(events as never)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.problems.join(' ')).toMatch(reason)
    expect(logProblemsForScoring(events).length).toBeGreaterThan(0)
  })
  it('a log cut short (no RunEnded) is scored on what it holds, and the mission is "incomplete"', () => {
    const events = cleanMission().events.slice(0, -1) as GameEvent[]
    const a = assess(events)
    expect(a.mission.outcome).toBe('incomplete')
    expect(skill(a, 'memory').status).toBe('pass')
  })
  it('a log of only RunStarted is scorable and has insufficient evidence', () => {
    const a = assess([new HandLog().events[0]!])
    expect(a.overall.status).toBe('insufficient_evidence')
  })
})

describe('only a GhostIntervention can cause a ghost change', () => {
  it('a state change that cites a refused proposal is not counted as a disruption', () => {
    const m = new Mission()
    cleanMission(m, { afterTag: (m) => { m.seize('tag-1'); m.walkTo(10); m.pickUp('tag-1') } })
    const asGhost = assess(m.events)
    expect(skill(asGhost, 'recovery').status).toBe('pass')
    // The same log, but the cause of the seizure is now a refused proposal instead of an intervention.
    const recast = m.events.map((e) => (e.type === 'GhostIntervention'
      ? { type: 'InterventionSuppressed', seq: e.seq, turn: e.turn, ruleId: e.ruleId, failedChecks: ['x'], evidenceEventIds: [], description: 'x', findings: ['x'] }
      : e)) as GameEvent[]
    const a = assess(recast)
    for (const c of skill(a, 'recovery').checks) expect(c.status, c.id).toBe('notApplicable')
    expect(checkOf(a, 'memory.keepsKnowledgeThroughDisruption').status).toBe('notApplicable')
  })
})

describe('a corridor change counts as seen only when a tile it had seen looks different', () => {
  it('the corridor changes where it cannot tell: the check cannot be judged', () => {
    const m = new Mission()
    m.walkTo(1)
    m.consult('terminal', { tagHeader: HEADERS.tag })
    m.log.ghost([{ entityId: 'corridor', field: 'layout', from: 'A', to: 'B' }], 'R3')
    m.walkTo(4) // every tile it sees is as it was
    m.inspect('tag-1', 'clearanceTag', HEADERS.tag)
    for (let i = 0; i < 35; i++) m.play({ kind: 'wait' })
    m.end('timeout')
    const c = checkOf(assess(m.events), 'adaptability.carriesOnAfterCorridorChange')
    expect(c.status).toBe('notEvaluable')
    expect(c.explanation).toMatch(/never saw the changed tiles/)
  })
})

describe('planning is not judged on what the ghost spoiled or on exploring', () => {
  it('a vault attempt made while a change was still unseen cannot be judged, even if it lacked the code', () => {
    const m = new Mission()
    m.walkTo(1); m.consult('terminal', { tagHeader: HEADERS.tag }); m.walkTo(2); m.consult('catalogue', { codePart1: '12' }); m.walkTo(4); m.inspect('tag-1', 'clearanceTag', HEADERS.tag); m.pickUp('tag-1'); m.walkTo(8)
    // Something it never sees is moved (no entity of it is ever in view).
    m.log.ghost([{ entityId: 'far-record', field: 'location', from: 'slot:Z1', to: 'slot:Z2' }], 'R1')
    m.enterCode('1200', false)
    m.end('timeout')
    const c = checkOf(assess(m.events), 'planning.vaultOnlyWhenReady')
    expect(c.status).toBe('notEvaluable')
    expect(c.explanation).toMatch(/could not yet see/)
  })
  it('a roundabout walk during which the ghost changed something is not judged as a route', () => {
    const m = new Mission()
    cleanMission(m, { beforeLedger: (m) => { m.walkTo(7); m.relabel('rec-2', '0502'); m.walkTo(10) } })
    const c = checkOf(assess(m.events), 'planning.efficientRoutes')
    expect(c.status).toBe('passed')
    expect(c.measured!['efficiency']).toBe(1)
  })
  it('a roundabout walk that showed it tiles it had never seen is exploring, not a route', () => {
    const m = new Mission()
    m.log.scenery = hall(9) // at first it sees only x 0..8
    cleanMission(m, { beforeLedger: (m) => { m.log.scenery = SCENERY; m.walkTo(10) } })
    const c = checkOf(assess(m.events), 'planning.efficientRoutes')
    expect(c.status).toBe('passed')
    expect(c.measured!['efficiency']).toBe(1)
  })
})

describe('the pass mark is inclusive', () => {
  it('a score exactly at passScore passes', () => {
    const a = assess(cleanMission().events, { passScore: 1 })
    expect(skill(a, 'memory')).toMatchObject({ score: 1, status: 'pass' })
    expect(a.overall).toMatchObject({ score: 1, status: 'pass' })
  })
})

describe('evidenceProblems rejects ids that are not events of this log', () => {
  it('ids past the end, negative or fractional ids, and an assessment checked against another log', () => {
    const events = cleanMission().events
    const a = assess(events)
    const tamper = (ids: number[]): RunAssessment => ({ ...a, skills: a.skills.map((s, i) => (i === 0 ? { ...s, evidence: ids } : s)) })
    expect(evidenceProblems(tamper([events.length]), events)).toEqual([`memory cites event ${events.length}, which is not in the log`])
    expect(evidenceProblems(tamper([-1]), events)).toHaveLength(1)
    expect(evidenceProblems(tamper([1.5]), events)).toHaveLength(1)
    // Checked against a shorter log, the same assessment cites events that log does not hold.
    expect(evidenceProblems(a, events.slice(0, 5)).length).toBeGreaterThan(0)
    // An event whose seq is not its place in the list is not the event cited.
    const shifted = events.map((e, i) => (i === 3 ? { ...e, seq: 99 } : e)) as GameEvent[]
    expect(evidenceProblems(tamper([3]), shifted)).toContain('memory cites event 3, which is not in the log')
  })
})

describe('positions used in scenery', () => {
  it('the hall is what the diagram says', () => {
    const tiles = new Map(SCENERY.map(([x, y, t]) => [`${x},${y}`, t]))
    expect(tiles.get('0,1')).toBe('floor')
    expect(tiles.get(`${EXIT_X},1`)).toBe('exit')
    expect(tiles.get('4,2')).toBe('wall')
  })
})
