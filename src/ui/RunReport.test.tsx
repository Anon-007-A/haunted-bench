import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createBuiltInAgent, createGhost, evaluateRun, hashLog, runMission, serialiseLog } from '../engine'
import type { GameEvent } from '../engine'
import { ResultsScreen } from './ResultsScreen'
import { RunReport } from './RunReport'
import { playRun, prepareRun, prepareRunFromText } from './runs'

// The shared run helpers and the run report. They must add nothing of their own: playing is the engine's runMission,
// replaying is the engine's loader, scoring is the engine's scorer, and the results are the Task 15 screen.

const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const ghostRun = playRun(3, 'neutral', true)
const report = (run: ReturnType<typeof prepareRun>, initialFocusSeq?: number) =>
  decode(renderToStaticMarkup(<RunReport run={run} {...(initialFocusSeq !== undefined ? { initialFocusSeq } : {})} />))

describe('playRun', () => {
  it('is runMission with the built-in agent of that personality, and the ghost when asked', () => {
    const g = createGhost()
    const direct = runMission({ seed: 3, personality: 'neutral', agent: createBuiltInAgent({ personality: 'neutral' }), interventions: g.afterAction, preActionInterventions: g.beforeAction })
    expect(hashLog(ghostRun)).toBe(direct.logHash)
    const calm = runMission({ seed: 3, personality: 'cautious', agent: createBuiltInAgent({ personality: 'cautious' }) })
    expect(hashLog(playRun(3, 'cautious', false))).toBe(calm.logHash)
  })
  it('is deterministic, records the personality, and has ghost interventions only when the ghost is on', () => {
    expect(hashLog(playRun(8, 'bold', true))).toBe(hashLog(playRun(8, 'bold', true)))
    const start = playRun(8, 'bold', true)[0]!
    expect(start.type === 'RunStarted' && start.parameters.personality).toBe('bold')
    expect(ghostRun.some((e) => e.type === 'GhostIntervention')).toBe(true)
    expect(playRun(3, 'neutral', false).some((e) => e.type === 'GhostIntervention')).toBe(false)
  })
})

describe('prepareRun and prepareRunFromText', () => {
  it('a played log: replayable, scored exactly as evaluateRun scores it, and the same log object', () => {
    const run = prepareRun(ghostRun)
    expect(run.events).toBe(ghostRun)
    expect(run.replay?.lastTurn).toBeGreaterThan(0)
    expect(run.replayProblems).toEqual([])
    expect(run.scored).toEqual(evaluateRun(ghostRun))
  })
  it('a saved log reads back to the same run and the same assessment', () => {
    const run = prepareRunFromText(serialiseLog(ghostRun))
    if (!run.ok) throw new Error(run.problems.join('; '))
    expect(hashLog(run.events)).toBe(hashLog(ghostRun))
    expect(run.scored).toEqual(evaluateRun(ghostRun))
  })
  it('an unreadable log is refused with reasons, and neither replayed nor scored', () => {
    const run = prepareRunFromText('{ not a log')
    expect(run).toEqual({ ok: false, problems: ['The log is not valid JSON'] })
  })
  it('a log that can be scored but not replayed keeps its replay problems (the replay is null)', () => {
    const unknownMission = ghostRun.map((e) => (e.type === 'RunStarted' ? { ...e, parameters: { ...e.parameters, missionId: 'no-such-mission' } } : e)) as GameEvent[]
    const run = prepareRun(unknownMission)
    expect(run.replay).toBeNull()
    expect(run.replayProblems.length).toBeGreaterThan(0)
    expect(run.scored.ok).toBe(true)
  })
})

describe('RunReport', () => {
  it('is the Task 15 results screen with the replay of the same run underneath', () => {
    const run = prepareRun(ghostRun)
    const html = report(run)
    expect(html).toContain(decode(renderToStaticMarkup(<ResultsScreen events={ghostRun} scored={run.scored} onShowEvent={() => {}} />)))
    expect(html).toContain('id="results-replay"')
    expect(html).toContain('aria-label="Run replay"')
    expect(html).toContain('Choose "Show in replay" on any evidence event to open it here.')
    expect(html).not.toContain('data-highlight')
  })
  it('a focused event: the replay opens on its turn with only that event picked out', () => {
    const seq = 160
    const html = report(prepareRun(ghostRun), seq)
    expect(html).toContain(`Showing event #${seq} on turn ${ghostRun[seq]!.turn}, picked out in the event list.`)
    expect(html).toContain(`Turn ${ghostRun[seq]!.turn} of `)
    expect(html.match(/data-highlight="true"/g)).toHaveLength(1)
  })
  it('a focus that is not an event of the run opens nothing', () => {
    for (const seq of [-1, 1.5, ghostRun.length, 10_000_000]) expect(report(prepareRun(ghostRun), seq), String(seq)).not.toContain('data-highlight')
  })
  it('a run that cannot be replayed: the results still show, with no "Show in replay" buttons, and the replay problems are given', () => {
    const unknownMission = ghostRun.map((e) => (e.type === 'RunStarted' ? { ...e, parameters: { ...e.parameters, missionId: 'no-such-mission' } } : e)) as GameEvent[]
    const run = prepareRun(unknownMission)
    const html = report(run)
    expect(html).toContain('aria-label="Results"')
    expect(html).not.toContain('Show in replay')
    expect(html).toContain('This run can be scored, but not replayed:')
    for (const problem of run.replayProblems) expect(html).toContain(problem)
    expect(html).not.toContain('aria-label="Run replay"')
  })
})
