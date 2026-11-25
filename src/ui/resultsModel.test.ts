import { describe, expect, it } from 'vitest'
import { NULL_ARCHIVE_MISSION_ID, evaluateRun } from '../engine'
import type { GameEvent, RunAssessment } from '../engine'
import { HandLog } from '../engine/scoring/handLog'
import { buildResults, checkCounts, evidenceEntries, formatValue, ghostActivity, missionName, outcomeLabel, personalityLabel, reasonLabel } from './resultsModel'

// The results model on hand-made logs: what the ghost did, and looking up cited events.

function ghostLog(): { events: GameEvent[]; applied: { intervention: number; change: number }; suppressed: number } {
  const log = new HandLog()
  log.play({ at: { x: 0, y: 1 }, action: { kind: 'wait' } })
  const applied = log.ghost([{ entityId: 'tag-1', field: 'location', from: 'held', to: 'lostProperty' }], 'R5', 'took the tag')
  log.play({ at: { x: 0, y: 1 }, action: { kind: 'wait' } })
  const suppressed = log.suppressed('R1')
  log.play({ at: { x: 0, y: 1 }, action: { kind: 'move', direction: 'east' } })
  log.end({ outcome: 'timeout', reason: 'turnLimit' })
  return { events: log.events, applied, suppressed }
}

describe('ghost activity, from the log', () => {
  it('applied interventions carry the change they caused; suppressed ones are listed apart and changed nothing', () => {
    const { events, applied, suppressed } = ghostLog()
    const ghost = ghostActivity(events)
    expect(ghost.applied).toEqual([
      { seq: applied.intervention, turn: 1, ruleId: 'R5', description: 'took the tag', triggerIds: [], changeSeq: applied.change, changes: [{ entityId: 'tag-1', field: 'location', from: 'held', to: 'lostProperty' }] },
    ])
    expect(ghost.suppressed).toEqual([{ seq: suppressed, turn: 2, ruleId: 'R1', description: 'x', triggerIds: [], failedChecks: ['x'], findings: ['x'] }])
  })
  it('a run with no ghost has no activity of either kind', () => {
    const log = new HandLog()
    log.play({ at: { x: 0, y: 1 }, action: { kind: 'wait' } })
    expect(ghostActivity(log.events)).toEqual({ applied: [], suppressed: [] })
  })
  it('an intervention without a recorded change says so (changeSeq null), rather than inventing one', () => {
    const { events, applied } = ghostLog()
    const withoutChange = events.filter((e) => e.seq !== applied.change).map((e, i) => ({ ...e, seq: i })) as GameEvent[]
    const ghost = ghostActivity(withoutChange)
    expect(ghost.applied[0]).toMatchObject({ changeSeq: null, changes: [] })
  })
  it('positions and other values are written plainly', () => {
    expect(formatValue({ x: 3, y: 4 })).toBe('(3, 4)')
    expect(formatValue('A')).toBe('A')
    expect(formatValue(false)).toBe('false')
    expect(formatValue(2)).toBe('2')
  })
})

describe('evidence lookup', () => {
  it('a cited event is found with its turn, type, text and audience', () => {
    const { events, applied } = ghostLog()
    expect(evidenceEntries(events, [1, applied.change])).toEqual([
      { found: true, seq: 1, turn: 1, type: 'ObservationMade', text: expect.stringMatching(/^Observed/), audience: 'agent' },
      { found: true, seq: applied.change, turn: 1, type: 'StateChanged', text: 'World changed: tag-1.location', audience: 'engine' },
    ])
  })
  it('an id past the end, a negative or fractional id, or an event with the wrong seq is reported missing, never guessed', () => {
    const { events } = ghostLog()
    const shifted = events.map((e, i) => (i === 2 ? { ...e, seq: 77 } : e)) as GameEvent[]
    expect(evidenceEntries(events, [events.length, -1, 1.5])).toEqual([
      { found: false, seq: events.length, problem: `event #${events.length} is not in this log` },
      { found: false, seq: -1, problem: 'event #-1 is not in this log' },
      { found: false, seq: 1.5, problem: 'event #1.5 is not in this log' },
    ])
    expect(evidenceEntries(shifted, [2])[0]).toMatchObject({ found: false, seq: 2 })
  })
})

describe('building the results', () => {
  it('a log the scorer refuses gives its problems, and no result', () => {
    const model = buildResults([], evaluateRun([]))
    expect(model).toEqual({ ok: false, problems: ['the log is empty'] })
  })
  it('carries the scorer output unchanged, with mission name, seed and ghost activity from the log', () => {
    const { events } = ghostLog()
    const scored = evaluateRun(events)
    const model = buildResults(events, scored)
    if (!model.ok || !scored.ok) throw new Error('expected a result')
    expect(model.assessment).toBe(scored)
    // (The hand-made log names a mission id the engine does not know, so it is shown as recorded.)
    expect(model).toMatchObject({ missionName: 'the-null-archive', seed: 7, evidenceProblems: [] })
    expect(model.ghost.applied).toHaveLength(1)
    expect(model.ghost.suppressed).toHaveLength(1)
  })
  it('reports evidence in the assessment that is not in the log', () => {
    const { events } = ghostLog()
    const scored = evaluateRun(events) as RunAssessment
    const tampered: RunAssessment = { ...scored, skills: scored.skills.map((s, i) => (i === 0 ? { ...s, evidence: [999] } : s)) }
    const model = buildResults(events, tampered)
    expect(model.ok && model.evidenceProblems).toEqual(['memory cites event 999, which is not in the log'])
  })
})

describe('labels', () => {
  it('outcomes, reasons, mission names and personalities', () => {
    expect(['success', 'failure', 'timeout', 'incomplete'].map(outcomeLabel)).toEqual(['Mission succeeded', 'Mission failed', 'Mission timed out', 'No ending recorded'])
    expect(reasonLabel('seizureLimit')).toBe('too many items were seized')
    expect(reasonLabel(null)).toMatch(/without a RunEnded event/)
    expect(reasonLabel('somethingNew')).toBe('somethingNew')
    expect(missionName(NULL_ARCHIVE_MISSION_ID)).toBe('The Null Archive')
    expect(missionName('another-mission')).toBe('another-mission')
    expect([undefined, 'custom', 'methodical'].map(personalityLabel)).toEqual(['not recorded', 'custom weights', 'Methodical'])
  })
  it('check counts by status', () => {
    expect(checkCounts([{ status: 'passed' }, { status: 'passed' }, { status: 'failed' }, { status: 'notApplicable' }])).toEqual({ passed: 2, failed: 1, notEvaluable: 0, notApplicable: 1 })
  })
})
