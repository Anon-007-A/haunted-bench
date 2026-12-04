import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import App from '../../App'
import { EXPERIMENT_RULES, STANDARD_PLAN, hashLog } from '../../engine'
import type { Experiment, ExperimentPlan, GameEvent } from '../../engine'
import { FakeStore } from '../../storage/fakeStore'
import { loadLastRun } from '../../storage/lastRun'
import { fixedHashLocation } from '../routing/hashLocation'
import { playRun, prepareRun } from '../runs'
import { ExperimentDesigner } from './ExperimentDesigner'
import { PRESETS, presetOf, readPlan } from './experimentDesign'
import { feedForTurn, redactorSoFar } from './missionFeed'
import { recordingMoments } from './recordingMoments'
import { glimpseStarts } from './redactorPresence'
import { restoreLastRun, startTest } from './testRun'
import type { CompletedTest } from './testRun'

const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const PROFILE = { version: 1 as const, name: 'Night Clerk', personality: 'neutral' as const, look: { colour: 'verdigris' as const, symbol: 'diamond' as const } }
const plain = (plan: ExperimentPlan): Experiment => ({ plan, requests: [] })
/** The experiment a run was played under, as its first event records it (absent before experiments). */
const experimentOf = (events: readonly GameEvent[]) => (events[0]?.type === 'RunStarted' ? events[0].parameters.experiment : undefined)

describe('the preparation station', () => {
  it('each prepared experiment is a valid plan, recognised as itself, and different from the others', () => {
    for (const p of PRESETS) expect(presetOf(p.plan)?.id).toBe(p.id)
    expect(new Set(PRESETS.map((p) => JSON.stringify(p.plan))).size).toBe(PRESETS.length)
    expect(presetOf({ rules: ['R1', 'R3'], intensity: 'mild', lighting: 'dim' })).toBeNull()
  })

  it('the readout follows the settings: each rule names what it challenges, and what is off cannot be established', () => {
    expect(readPlan(STANDARD_PLAN).challenges).toEqual(['Planning', 'Memory', 'Adaptability', 'Recovery'])
    expect(readPlan({ rules: ['R3'], intensity: 'severe', lighting: 'lit' }).challenges).toEqual(['Planning', 'Adaptability'])
    expect(readPlan({ ...STANDARD_PLAN, lighting: 'dim' }).challenges).toContain('Exploring under uncertainty')
    const control = readPlan({ rules: [], intensity: 'standard', lighting: 'lit' })
    expect(control.cannot.join(' ')).toMatch(/Recovery from losing an item/)
    expect(control.cannot.join(' ')).toMatch(/one seed is one sample/)
    expect(control.cannot.join(' ')).toMatch(/built-in reference agent/)
    expect(readPlan(STANDARD_PLAN).watch).toHaveLength(EXPERIMENT_RULES.length)
  })

  it('draws every control from the plan, and the briefing shows the station with a Deploy button', () => {
    const html = decode(renderToStaticMarkup(<ExperimentDesigner plan={{ rules: ['R1', 'R2'], intensity: 'severe', lighting: 'lit' }} onChange={() => {}} />))
    expect(html).toContain('data-preset="memory"')
    expect([...html.matchAll(/data-rule="(R\d)"><input type="checkbox" class="option__input"( checked="")?/g)].map((m) => `${m[1]}${m[2] ? '+' : '-'}`)).toEqual(['R1+', 'R2+', 'R3-', 'R5-'])
    const briefing = decode(renderToStaticMarkup(<App location={fixedHashLocation('#/missions/null-archive')} store={new FakeStore({ 'haunted-bench:agent': JSON.stringify(PROFILE) })} />))
    expect(briefing).toContain('data-testid="experiment-designer"')
    expect(briefing).toContain('Deploy the agent')
    // The briefing says what the client will do: play the Redactor, live. The old one-token Director is not offered.
    expect(briefing).toContain('play the Redactor against it, live')
    expect(briefing).not.toMatch(/Experiment Director|Director-modified|intervention token/i)
  })
})

describe('deploying, and older one-token experiments', () => {
  const store = new FakeStore()
  const PLAN: ExperimentPlan = { rules: ['R1', 'R2'], intensity: 'severe', lighting: 'lit' }
  const started = startTest(store, PROFILE, 3, playRun, plain(PLAN))
  if (!started.ok) throw new Error(started.message)
  const deployed: CompletedTest = started.test
  // An experiment saved by the retired one-token Director (before live missions): its single request is part of its input.
  const oneToken = (act: 'shiftCorridor' | 'shuffleShelves', where = new FakeStore()) => {
    const run = startTest(where, PROFILE, 3, playRun, { plan: PLAN, requests: [{ turn: 45, act }] })
    if (!run.ok || !run.test.run.replay) throw new Error('no run')
    return run.test
  }

  it('the experiment is the run’s input: recorded in RunStarted and in the saved reference, and it restores', () => {
    expect(experimentOf(deployed.run.events)?.plan.rules).toEqual(['R1', 'R2'])
    const load = loadLastRun(store)
    expect(load.status === 'loaded' && load.lastRun.experiment).toEqual(plain(PLAN))
  })

  it('an older one-token experiment still restores exactly from its saved reference, and its recording has no Director console', () => {
    const saved = new FakeStore({ 'haunted-bench:agent': JSON.stringify(PROFILE) })
    const directed = oneToken('shiftCorridor', saved)
    const before = (events: readonly { turn: number }[]) => events.slice(1).filter((e) => e.turn < 45)
    expect(before(directed.run.events)).toEqual(before(deployed.run.events))
    const restored = restoreLastRun(saved)
    expect(restored.status).toBe('restored')
    expect(restored.status === 'restored' && restored.test.reference.experiment?.requests).toEqual([{ turn: 45, act: 'shiftCorridor' }])
    expect(restored.status === 'restored' && hashLog(restored.test.run.events)).toBe(hashLog(directed.run.events))
    const html = decode(renderToStaticMarkup(<App location={fixedHashLocation('#/recording')} store={saved} />))
    expect(html).toContain('data-testid="recording"')
    expect(html).not.toMatch(/data-testid="director|Experiment Director|intervention held|Intervene now/)
  })

  it('the feed, the moments, the Redactor’s tally and its glimpses keep the human’s act apart from the Redactor’s', () => {
    const directed = oneToken('shuffleShelves')
    const replay = directed.run.replay
    if (!replay) throw new Error('no run')
    const lines = feedForTurn(replay, 45).lines
    expect(lines.filter((l) => l.tone === 'director').map((l) => l.text)).toEqual(['Your act: you shuffled the Stacks: an item there was moved to a different shelf.'])
    expect(lines.some((l) => l.tone === 'redactor' && /shuffled/.test(l.text))).toBe(false)
    const original = deployed.run.replay
    if (!original) throw new Error('no run')
    expect(redactorSoFar(replay, 45)).toEqual(redactorSoFar(original, 45))
    expect(recordingMoments(replay).filter((m) => m.kind === 'director')).toEqual([{ turn: 45, kind: 'director', label: 'Your act: shuffle the Stacks' }])
    expect(glimpseStarts(replay).some((s) => s.turn === 45 && s.room === null && !glimpseStarts(original).some((o) => o.turn === 45))).toBe(false)
  })
})

describe('older saved tests', () => {
  it('a reference saved before experiments (no experiment field) still restores, as the standard run', () => {
    const events = playRun(5, 'neutral', true)
    const store = new FakeStore({ 'haunted-bench:last-run': JSON.stringify({ version: 1, seed: 5, personality: 'neutral', ghost: true, fingerprint: hashLog(events), agentName: 'Night Clerk' }) })
    const load = loadLastRun(store)
    expect(load.status).toBe('loaded')
    expect(prepareRun(events).replay).not.toBeNull()
    // Played as the standard run: no experiment recorded at all.
    expect(experimentOf(events)).toBeUndefined()
  })
})
