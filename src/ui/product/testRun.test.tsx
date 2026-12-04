import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from '../../App'
import { MAX_SEED, hashLog } from '../../engine'
import type { GameEvent } from '../../engine'
import { saveAgentProfile } from '../../storage/agentProfile'
import type { AgentProfile } from '../../storage/agentProfile'
import { FakeStore } from '../../storage/fakeStore'
import { LAST_RUN_KEY, loadLastRun, saveLastRun } from '../../storage/lastRun'
import type { LastRun } from '../../storage/lastRun'
import { fixedHashLocation } from '../routing/hashLocation'
import { RESULTS, hashFor, parseHash } from '../routing/route'
import { playRun } from '../runs'
import { ClientResults } from './ClientResults'
import { CLIENT_GHOST, beginClientTest, browserRandom, freshSeed, restoreLastRun, startTest } from './testRun'
import type { CompletedTest, RandomSource, RestoredTest } from './testRun'

const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const PROFILE: AgentProfile = { name: 'Night Clerk', personality: 'methodical', look: { colour: 'verdigris', symbol: 'diamond' } }
const fixedRandom = (value: number): RandomSource => (array) => {
  array[0] = value
  return array
}
const personalityOf = (events: readonly GameEvent[]) => (events[0]?.type === 'RunStarted' ? events[0].parameters.personality : null)
const testId = (html: string, id: string) => {
  const start = html.indexOf(`data-testid="${id}"`)
  if (start < 0) return null
  const open = html.lastIndexOf('<', start)
  const tag = html.slice(open + 1, html.indexOf(' ', open))
  return html.slice(html.indexOf('>', start) + 1, html.indexOf(`</${tag}>`, start)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/ ([.,])/g, '$1').trim()
}
/** A valid reference, saved under the real key, for seed 7 played with this personality. */
const savedReference = (seed = 7, personality: AgentProfile['personality'] = 'bold', agentName = 'Earlier Agent'): { store: FakeStore; reference: LastRun } => {
  const store = new FakeStore()
  const reference: LastRun = { seed, personality, ghost: true, fingerprint: hashLog(playRun(seed, personality, true)), agentName }
  expect(saveLastRun(store, reference)).toEqual({ ok: true })
  return { store, reference }
}
const throwingPlay = () => {
  throw new Error('engine fault')
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('a fresh seed', () => {
  it('comes from the secure random source, as a whole number from 0 to 2^32 - 1', () => {
    expect(freshSeed(fixedRandom(123456789))).toEqual({ ok: true, seed: 123456789 })
    expect(freshSeed(fixedRandom(0))).toEqual({ ok: true, seed: 0 })
    expect(freshSeed(fixedRandom(MAX_SEED))).toEqual({ ok: true, seed: MAX_SEED })
  })
  it('the browser source is crypto.getRandomValues, asked for one 32-bit value', () => {
    const spy = vi.spyOn(globalThis.crypto, 'getRandomValues')
    const result = freshSeed(browserRandom())
    expect(result.ok).toBe(true)
    expect(spy).toHaveBeenCalledTimes(1)
    const array = spy.mock.calls[0]![0]
    expect(array).toBeInstanceOf(Uint32Array)
    expect((array as Uint32Array).length).toBe(1)
  })
  it('never falls back to Math.random: with no secure source, or a failing one, there is no seed and a clear message', () => {
    const random = vi.spyOn(Math, 'random')
    const none = freshSeed(null)
    expect(none).toEqual({ ok: false, message: expect.stringMatching(/cannot provide the secure random number.*not started/) })
    expect(
      freshSeed(() => {
        throw new Error('no entropy')
      }),
    ).toMatchObject({ ok: false })
    expect(random).not.toHaveBeenCalled()
  })
  it('two tests get different seeds from the browser source (independent draws)', () => {
    const seeds = new Set(Array.from({ length: 20 }, () => (freshSeed(browserRandom()) as { seed: number }).seed))
    expect(seeds.size).toBeGreaterThan(15)
  })
})

describe('starting a test', () => {
  it('runs the mission to the end with the chosen personality and the Redactor on, through the shared pipeline', () => {
    for (const personality of ['neutral', 'cautious', 'bold', 'methodical'] as const) {
      const store = new FakeStore()
      const result = startTest(store, { ...PROFILE, personality }, 42)
      if (!result.ok) throw new Error(result.message)
      const { test } = result
      expect(test.origin).toBe('completed')
      expect(hashLog(test.run.events)).toBe(hashLog(playRun(42, personality, true)))
      expect(personalityOf(test.run.events)).toBe(personality)
      expect(test.run.events.at(-1)?.type).toBe('RunEnded') // finished before anything is shown
      expect(test.run.events.some((e) => e.type === 'GhostIntervention')).toBe(true)
      expect(test.run.replay).not.toBeNull()
      expect(test.run.scored.ok).toBe(true)
      expect(test.agent).toEqual({ name: PROFILE.name, personality, look: PROFILE.look })
    }
    expect(CLIENT_GHOST).toBe(true)
  })
  it('saves only the reference: the six fields, nothing of the log or the assessment', () => {
    const store = new FakeStore()
    const result = startTest(store, PROFILE, 42)
    if (!result.ok) throw new Error(result.message)
    expect(result.test.save).toEqual({ status: 'saved' })
    const raw = store.data.get(LAST_RUN_KEY)!
    expect(JSON.parse(raw)).toEqual({ version: 1, seed: 42, personality: 'methodical', ghost: true, fingerprint: hashLog(result.test.run.events), agentName: 'Night Clerk' })
    expect(raw.length).toBeLessThan(200)
    expect([...store.data.keys()]).toEqual([LAST_RUN_KEY])
    expect(result.test.reference).toEqual(JSON.parse(raw) && { seed: 42, personality: 'methodical', ghost: true, fingerprint: hashLog(result.test.run.events), agentName: 'Night Clerk' })
  })
  it('beginClientTest: a fresh secure seed, then the test with that seed', () => {
    const store = new FakeStore()
    const result = beginClientTest(store, PROFILE, fixedRandom(9))
    if (!result.ok) throw new Error(result.message)
    expect(result.test.reference.seed).toBe(9)
    expect(hashLog(result.test.run.events)).toBe(hashLog(playRun(9, 'methodical', true)))
  })
  it('no secure seed: nothing is run and nothing is saved', () => {
    const store = new FakeStore()
    let played = 0
    const result = beginClientTest(store, PROFILE, null, (...args) => {
      played += 1
      return playRun(...args)
    })
    expect(result).toEqual({ ok: false, message: expect.stringMatching(/not started/) })
    expect(played).toBe(0)
    expect(store.writes).toBe(0)
  })
  it('the engine fails: no test is claimed, nothing is saved, and the earlier saved test is untouched', () => {
    const { store, reference } = savedReference()
    const writesBefore = store.writes
    const result = startTest(store, PROFILE, 42, throwingPlay)
    expect(result).toEqual({ ok: false, message: expect.stringMatching(/could not be completed, so nothing was saved.*engine fault/) })
    expect(store.writes).toBe(writesBefore)
    expect(loadLastRun(store)).toEqual({ status: 'loaded', lastRun: reference })
  })
})

describe('when the reference cannot be saved', () => {
  it('the completed run is kept, and marked as not saved, with the reason', () => {
    for (const [failure, pattern] of [['quota', /no room left/], ['security', /not letting Haunted Bench keep anything/], ['other', /went wrong/]] as const) {
      const store = new FakeStore()
      store.failWrites = failure
      const result = startTest(store, PROFILE, 42)
      if (!result.ok) throw new Error(result.message)
      expect(result.test.run.events.length).toBeGreaterThan(10)
      expect(result.test.save).toEqual({ status: 'notSaved', message: expect.stringMatching(pattern) })
    }
    const none = startTest(null, PROFILE, 42)
    expect(none.ok && none.test.save.status).toBe('notSaved')
  })
  it('the previously saved valid reference is neither deleted nor overwritten', () => {
    const { store, reference } = savedReference(7, 'bold', 'Earlier Agent')
    store.failWrites = 'quota'
    const result = startTest(store, PROFILE, 42)
    expect(result.ok && result.test.save.status).toBe('notSaved')
    store.failWrites = null
    expect(loadLastRun(store)).toEqual({ status: 'loaded', lastRun: reference })
  })
})

describe('restoring the last saved test', () => {
  it('a matching fingerprint: restored, labelled as restored, with the saved agent and no appearance', () => {
    const { store, reference } = savedReference(7, 'bold', 'Earlier Agent')
    const result = restoreLastRun(store)
    expect(result.status).toBe('restored')
    const test = (result as { test: RestoredTest }).test
    expect(test.origin).toBe('restored')
    expect(test.reference).toEqual(reference)
    expect(hashLog(test.run.events)).toBe(reference.fingerprint)
    expect(personalityOf(test.run.events)).toBe('bold')
    expect(test.agent).toEqual({ name: 'Earlier Agent', personality: 'bold', look: null })
  })
  it('a test just run and saved restores after a reload as the same run', () => {
    const store = new FakeStore()
    const started = startTest(store, PROFILE, 42)
    if (!started.ok) throw new Error(started.message)
    const reloaded = new FakeStore({ [LAST_RUN_KEY]: store.data.get(LAST_RUN_KEY)! }) // only the stored text survives
    const restored = restoreLastRun(reloaded)
    expect(restored.status).toBe('restored')
    expect(hashLog((restored as { test: RestoredTest }).test.run.events)).toBe(hashLog(started.test.run.events))
  })
  it('nothing saved; no storage; damaged, invalid or other-version records: not restored, and said why', () => {
    expect(restoreLastRun(new FakeStore())).toEqual({ status: 'none' })
    expect(restoreLastRun(null)).toEqual({ status: 'unavailable' })
    const blocked = new FakeStore()
    blocked.failReads = 'security'
    expect(restoreLastRun(blocked)).toEqual({ status: 'unavailable' })
    expect(restoreLastRun(new FakeStore({ [LAST_RUN_KEY]: '{"version":1,' }))).toMatchObject({ status: 'unreadable', problem: { kind: 'malformed' } })
    expect(restoreLastRun(new FakeStore({ [LAST_RUN_KEY]: JSON.stringify({ version: 1, seed: -1, personality: 'bold', ghost: true, fingerprint: '00000000000000', agentName: 'A' }) }))).toMatchObject({ status: 'unreadable', problem: { kind: 'invalid' } })
    expect(restoreLastRun(new FakeStore({ [LAST_RUN_KEY]: JSON.stringify({ version: 2, seed: 1, personality: 'bold', ghost: true, fingerprint: '00000000000000', agentName: 'A' }) }))).toMatchObject({ status: 'unreadable', problem: { kind: 'unsupportedVersion' } })
  })
  it('a fingerprint that does not match is refused, never shown as the original', () => {
    const { store, reference } = savedReference()
    const wrong = { ...reference, fingerprint: reference.fingerprint === '00000000000000' ? '11111111111111' : '00000000000000' }
    saveLastRun(store, wrong)
    expect(restoreLastRun(store)).toEqual({ status: 'mismatch', reference: wrong, expected: wrong.fingerprint, actual: reference.fingerprint })
  })
  it('the engine fails while playing it again: refused', () => {
    const { store } = savedReference()
    expect(restoreLastRun(store, throwingPlay)).toMatchObject({ status: 'failed', message: 'engine fault' })
  })
})

describe('an unsaved run is never restored', () => {
  it('nothing saved before, and the new save fails: after a reload there is nothing to restore', () => {
    const store = new FakeStore()
    store.failWrites = 'quota'
    const started = startTest(store, PROFILE, 42)
    expect(started.ok && started.test.save.status).toBe('notSaved')
    store.failWrites = null
    expect(restoreLastRun(store)).toEqual({ status: 'none' })
  })
  it('an earlier test was saved, and the new save fails: a reload restores the EARLIER test, labelled restored, not the new one', () => {
    const { store, reference } = savedReference(7, 'bold', 'Earlier Agent')
    store.failWrites = 'quota'
    const started = startTest(store, PROFILE, 42)
    if (!started.ok) throw new Error(started.message)
    store.failWrites = null
    const restored = restoreLastRun(store)
    const test = (restored as { test: RestoredTest }).test
    expect(test.origin).toBe('restored')
    expect(test.reference.seed).toBe(7)
    expect(hashLog(test.run.events)).toBe(reference.fingerprint)
    expect(hashLog(test.run.events)).not.toBe(hashLog(started.test.run.events))
    expect(test.agent.name).toBe('Earlier Agent')
  })
})

// ---- The results page ----
const page = (hash: string, options: { store?: FakeStore | null; test?: CompletedTest | RestoredTest | null; profile?: AgentProfile | null } = {}) => {
  const store = options.store === undefined ? new FakeStore() : options.store
  if (options.profile && store) saveAgentProfile(store, options.profile)
  return decode(renderToStaticMarkup(<App location={fixedHashLocation(hash)} store={store} initialTest={options.test ?? null} />))
}
const completed = (store = new FakeStore(), profile = PROFILE): CompletedTest => {
  const result = startTest(store, profile, 42)
  if (!result.ok) throw new Error(result.message)
  return result.test
}

describe('the results page', () => {
  it('#/results is its own route; the developer results tool is unchanged', () => {
    expect(hashFor(RESULTS)).toBe('#/results')
    expect(parseHash('#/results')).toEqual({ route: RESULTS, recognised: true })
    for (const near of ['#/results/', '#/Results', '#/result']) expect(parseHash(near).recognised, near).toBe(false)
    const dev = page('#/dev/results')
    expect(dev).toContain('Run and score')
    expect(dev).not.toContain('data-testid="client-results"')
  })
  it('a test just run and saved: labelled as just completed, with its agent and appearance, the reference, and the full report', () => {
    const test = completed()
    const html = page('#/results', { test, profile: PROFILE })
    expect(html).toContain('data-origin="completed"')
    expect(testId(html, 'origin-text')).toBe('Test completed just now. The engine ran the whole test before this page was shown.')
    expect(html).toContain('<p class="registered__name">Night Clerk</p>')
    expect(html).toMatch(/data-testid="run-agent"[\s\S]*?agent-mark agent-mark--diamond agent-mark--small" style="--agent-colour:var\(--hb-agent-verdigris\)"/)
    expect(testId(html, 'test-reference')).toBe('Test reference: experiment EXP-0000000042, seed 42.')
    expect(testId(html, 'save-state')).toBe('Saved on this device. Reloading this page will restore this test.')
    // The shared report in its client form: the full assessment with its cited events in plain words, and no developer
    // replay (it shows the hidden world); the client watches its own recording instead.
    expect(html).toContain('aria-label="Results"')
    expect(html).toContain('What the recording shows')
    expect(html).not.toContain('Show in replay')
    expect(html).not.toContain('aria-label="Run replay"')
    expect(html).toContain('data-testid="to-recording">Watch the recording</a>')
    expect(html).toContain(`${test.run.replay!.lastTurn} turns`)
    expect(html.replace(/<[^>]+>/g, ' ')).not.toMatch(/\blive\b/i) // the page's text (aria-live attributes are not text)
  })
  it('a test just run but not saved: still shown, with a clear warning that a reload will not bring it back', () => {
    const store = new FakeStore()
    store.failWrites = 'quota'
    const test = completed(store)
    expect(test.save.status).toBe('notSaved')
    const html = page('#/results', { test, store })
    expect(html).toContain('aria-label="Results"')
    expect(testId(html, 'save-state')).toMatch(/no room left, so this test was not saved\. This test exists only in this page and will be gone after a reload\. Any test saved here earlier is kept, and a reload would show that one instead, marked as restored\./)
    expect(html).not.toContain('Reloading this page will restore this test')
  })
  it('nothing in memory: the last saved test is restored and labelled as restored; its appearance is not claimed', () => {
    const { store } = savedReference(7, 'bold', 'Earlier Agent')
    const html = page('#/results', { store })
    expect(html).toContain('data-origin="restored"')
    expect(testId(html, 'origin-text')).toMatch(/^Restored from this device: the last test saved here\./)
    expect(html).not.toContain('Test completed just now')
    expect(html).toContain('<p class="registered__name">Earlier Agent</p>')
    expect(html).toContain('<p class="hint">Bold personality</p>')
    expect(testId(html, 'look-not-recorded')).toMatch(/appearance is not saved with a test/)
    expect(html).not.toMatch(/data-testid="run-agent"[\s\S]{0,200}agent-mark/)
    expect(testId(html, 'test-reference')).toBe('Test reference: experiment EXP-0000000007, seed 7.')
    expect(html).not.toContain('data-testid="save-state"')
    expect(html).toContain('aria-label="Results"')
  })
  it('the current agent differs from the saved test’s agent: the test keeps its own name and personality, and the difference is stated', () => {
    const { store } = savedReference(7, 'bold', 'Earlier Agent')
    const html = page('#/results', { store, profile: PROFILE })
    expect(html).toContain('<p class="registered__name">Earlier Agent</p>')
    expect(testId(html, 'different-agent')).toBe('This test was run for Earlier Agent (Bold). Your current agent is Night Clerk (Methodical).')
    // The current agent's look (verdigris diamond) is not put on the old test.
    expect(html).not.toContain('--hb-agent-verdigris')
  })
  it('same agent name and personality: no difference note (and still no borrowed appearance)', () => {
    const { store } = savedReference(7, 'methodical', 'Night Clerk')
    const html = page('#/results', { store, profile: PROFILE })
    expect(html).not.toContain('data-testid="different-agent"')
    expect(html).not.toContain('--hb-agent-verdigris')
    expect(html).toContain('data-testid="look-not-recorded"')
  })
  it('nothing to restore: each case says why, offers a new test, and shows no report', () => {
    const { store: mismatched, reference } = savedReference()
    saveLastRun(mismatched, { ...reference, fingerprint: reference.fingerprint === '00000000000000' ? '11111111111111' : '00000000000000' })
    const cases: [string, FakeStore | null, RegExp][] = [
      ['none', new FakeStore(), /no test to show yet/],
      ['unavailable', null, /not letting Haunted Bench keep anything/],
      ['unreadable', new FakeStore({ [LAST_RUN_KEY]: '{x' }), /damaged or not valid, so it is not shown/],
      ['mismatch', mismatched, /no longer reproduces the saved record exactly.*It is not shown, rather than show a different test in its place\./],
    ]
    for (const [status, store, reason] of cases) {
      const html = page('#/results', { store })
      expect(html, status).toContain(`data-restore="${status}"`)
      expect(testId(html, 'no-results-reason'), status).toMatch(reason)
      expect(html, status).not.toContain('aria-label="Results"')
      expect(html, status).toContain('<a class="button button--quiet" href="#/missions/null-archive" data-testid="new-test">Start a new test</a>')
    }
    const failed = decode(renderToStaticMarkup(<ClientResults test={null} store={savedReference().store} session={null} play={throwingPlay} />))
    expect(failed).toContain('data-restore="failed"')
    expect(testId(failed, 'no-results-reason')).toMatch(/could not be played again/)
  })
  it('a test in memory is shown even when a different test is saved, and is the one labelled as just completed', () => {
    const { store } = savedReference(7, 'bold', 'Earlier Agent')
    store.failWrites = 'quota'
    const test = completed(store)
    store.failWrites = null
    const html = page('#/results', { test, store })
    expect(html).toContain('data-origin="completed"')
    expect(testId(html, 'test-reference')).toBe('Test reference: experiment EXP-0000000042, seed 42.')
    expect(html).not.toContain('Earlier Agent')
  })
  it('the briefing offers the start button in the app', () => {
    const html = page('#/missions/null-archive', { profile: PROFILE })
    expect(html).toMatch(/<button type="button" class="button button--primary" aria-describedby="briefing-start-note" data-testid="begin-test">Deploy the agent<\/button>/)
  })
})
