import { describe, expect, it } from 'vitest'
import { MAX_SEED, createBuiltInAgent, createGhost, hashLog, runMission } from '../engine'
import type { GameEvent, PersonalityId } from '../engine'
import { AGENT_PROFILE_KEY, clearAgentProfile, loadAgentProfile, saveAgentProfile } from './agentProfile'
import { FakeStore } from './fakeStore'
import { FINGERPRINT_PATTERN, LAST_RUN_KEY, checkRegeneratedRun, clearLastRun, lastRunFor, loadLastRun, parseLastRun, saveLastRun } from './lastRun'
import type { LastRun } from './lastRun'

// Real runs, made with the engine directly (storage tests do not depend on the UI).
const playRun = (seed: number, personality: PersonalityId, ghost: boolean): readonly GameEvent[] => {
  const g = ghost ? createGhost() : undefined
  return runMission({ seed, personality, agent: createBuiltInAgent({ personality }), ...(g ? { interventions: g.afterAction, preActionInterventions: g.beforeAction } : {}) }).events
}
const run = playRun(3, 'neutral', true)
const LAST: LastRun = { seed: 3, personality: 'neutral', ghost: true, fingerprint: hashLog(run), agentName: 'Night Clerk' }
const RECORD = { version: 1, ...LAST }
const stored = (value: unknown) => new FakeStore({ [LAST_RUN_KEY]: JSON.stringify(value) })

describe('saving and loading', () => {
  it('a saved reference loads back exactly, as one versioned record of six fields under its own key', () => {
    const store = new FakeStore()
    expect(saveLastRun(store, LAST)).toEqual({ ok: true })
    const raw = JSON.parse(store.data.get(LAST_RUN_KEY)!) as Record<string, unknown>
    expect(Object.keys(raw).sort()).toEqual(['agentName', 'fingerprint', 'ghost', 'personality', 'seed', 'version'])
    expect(loadLastRun(store)).toEqual({ status: 'loaded', lastRun: LAST })
  })
  it('stores no log, no assessment and no score: the record is small whatever the run, and extra data is dropped', () => {
    const store = new FakeStore()
    saveLastRun(store, { ...LAST, events: run, assessment: { overall: 'A' } } as unknown as LastRun)
    const text = store.data.get(LAST_RUN_KEY)!
    expect(text.length).toBeLessThan(200)
    expect(JSON.parse(text)).toEqual(RECORD)
  })
  it('nothing saved: missing', () => {
    expect(loadLastRun(new FakeStore())).toEqual({ status: 'missing' })
  })
  it('lastRunFor takes the settings and fingerprints the log', () => {
    expect(lastRunFor(run, { seed: 3, personality: 'neutral', ghost: true, agentName: 'Night Clerk' })).toEqual(LAST)
  })
})

describe('the fingerprint of a regenerated run', () => {
  it('real fingerprints have the stored form', () => {
    expect(LAST.fingerprint).toMatch(FINGERPRINT_PATTERN)
    expect(hashLog([])).toMatch(FINGERPRINT_PATTERN)
  })
  it('replaying the saved settings gives the same run: it matches', () => {
    const loaded = loadLastRun(stored(RECORD))
    if (loaded.status !== 'loaded') throw new Error('not loaded')
    const again = playRun(loaded.lastRun.seed, loaded.lastRun.personality, loaded.lastRun.ghost)
    expect(checkRegeneratedRun(loaded.lastRun, again)).toEqual({ ok: true })
  })
  it('a different run, or the same run altered by one event, does not match, and both fingerprints are given', () => {
    expect(checkRegeneratedRun(LAST, playRun(4, 'neutral', true))).toMatchObject({ ok: false, expected: LAST.fingerprint })
    expect(checkRegeneratedRun(LAST, playRun(3, 'neutral', false))).toMatchObject({ ok: false })
    const altered = run.map((e, i) => (i === 10 ? { ...e, turn: e.turn + 1 } : e)) as GameEvent[]
    const result = checkRegeneratedRun(LAST, altered)
    expect(result).toEqual({ ok: false, expected: LAST.fingerprint, actual: hashLog(altered) })
  })
})

describe('rejecting bad stored data (never used, never thrown)', () => {
  it('text that is not JSON, not an object, no version, other versions', () => {
    expect(loadLastRun(new FakeStore({ [LAST_RUN_KEY]: 'seed=3' }))).toMatchObject({ status: 'rejected', problem: { kind: 'malformed' } })
    for (const value of [null, 3, [RECORD]]) expect(loadLastRun(stored(value))).toMatchObject({ status: 'rejected', problem: { kind: 'malformed' } })
    expect(loadLastRun(stored(LAST))).toMatchObject({ status: 'rejected', problem: { kind: 'malformed', detail: 'the stored run has no version' } })
    for (const version of [0, 2, '1']) expect(loadLastRun(stored({ ...RECORD, version }))).toMatchObject({ status: 'rejected', problem: { kind: 'unsupportedVersion', version } })
  })
  it('each corrupt field is refused', () => {
    const bad: [string, unknown][] = [
      ['seed', -1], ['seed', MAX_SEED + 1], ['seed', 3.5], ['seed', '3'], ['seed', null],
      ['personality', 'custom'], ['personality', 'BOLD'],
      ['ghost', 'true'], ['ghost', 1], ['ghost', null],
      ['fingerprint', ''], ['fingerprint', 'ABCDEF01234567'], ['fingerprint', '0123456789abc'], ['fingerprint', '0123456789abcde'], ['fingerprint', 1234],
      ['agentName', ''], ['agentName', ' padded'], ['agentName', 'x'.repeat(25)], ['agentName', 'line\nbreak'],
    ]
    for (const [field, value] of bad) {
      const result = parseLastRun({ ...RECORD, [field]: value })
      expect(result, `${field}=${JSON.stringify(value)}`).toMatchObject({ ok: false, problem: { kind: 'invalid' } })
    }
  })
  it('the seed range edges are accepted', () => {
    for (const seed of [0, MAX_SEED]) expect(parseLastRun({ ...RECORD, seed })).toMatchObject({ ok: true })
  })
  it('unknown fields (for example a stored log or score) are refused', () => {
    expect(parseLastRun({ ...RECORD, events: [] })).toEqual({ ok: false, problem: { kind: 'invalid', problems: ['unknown field "events"'] } })
    expect(parseLastRun({ ...RECORD, score: 1 })).toMatchObject({ ok: false })
  })
  it('an invalid reference is refused on save and nothing is written', () => {
    const store = new FakeStore()
    expect(saveLastRun(store, { ...LAST, seed: -5 })).toMatchObject({ ok: false, problem: 'invalid' })
    expect(saveLastRun(store, { ...LAST, fingerprint: 'nope' })).toMatchObject({ ok: false, problem: 'invalid' })
    expect(store.writes).toBe(0)
  })
})

describe('storage that fails', () => {
  it('no storage, a full store, a refused read', () => {
    expect(loadLastRun(null)).toMatchObject({ status: 'rejected', problem: { kind: 'storage', problem: 'unavailable' } })
    expect(saveLastRun(null, LAST)).toMatchObject({ ok: false, problem: 'unavailable' })
    const store = new FakeStore()
    store.capacity = 50
    expect(saveLastRun(store, LAST)).toMatchObject({ ok: false, problem: 'quotaExceeded' })
    expect(loadLastRun(store)).toEqual({ status: 'missing' })
    const refusing = stored(RECORD)
    refusing.failReads = 'security'
    expect(loadLastRun(refusing)).toMatchObject({ status: 'rejected', problem: { kind: 'storage', problem: 'denied' } })
  })
})

describe('the profile and the last run are kept apart', () => {
  const PROFILE = { name: 'Night Clerk', personality: 'bold', look: { colour: 'brass', symbol: 'square' } } as const
  it('separate keys; saving or clearing one never touches the other', () => {
    const store = new FakeStore()
    saveAgentProfile(store, PROFILE)
    saveLastRun(store, LAST)
    expect([...store.data.keys()].sort()).toEqual([AGENT_PROFILE_KEY, LAST_RUN_KEY].sort())
    expect(clearLastRun(store)).toEqual({ ok: true })
    expect(loadAgentProfile(store)).toEqual({ status: 'loaded', profile: PROFILE })
    saveLastRun(store, LAST)
    expect(clearAgentProfile(store)).toEqual({ ok: true })
    expect(loadLastRun(store)).toEqual({ status: 'loaded', lastRun: LAST })
  })
  it('a corrupt profile does not spoil the last run, nor the other way round', () => {
    const store = new FakeStore({ [AGENT_PROFILE_KEY]: '{broken', [LAST_RUN_KEY]: JSON.stringify(RECORD) })
    expect(loadAgentProfile(store)).toMatchObject({ status: 'rejected' })
    expect(loadLastRun(store)).toEqual({ status: 'loaded', lastRun: LAST })
    const other = new FakeStore({ [LAST_RUN_KEY]: '{broken' })
    saveAgentProfile(other, PROFILE)
    expect(loadLastRun(other)).toMatchObject({ status: 'rejected' })
    expect(loadAgentProfile(other)).toEqual({ status: 'loaded', profile: PROFILE })
  })
  it('a record stored under the wrong key is refused, not mistaken for the other kind', () => {
    const swapped = new FakeStore({
      [AGENT_PROFILE_KEY]: JSON.stringify(RECORD),
      [LAST_RUN_KEY]: JSON.stringify({ version: 1, ...PROFILE }),
    })
    expect(loadAgentProfile(swapped)).toMatchObject({ status: 'rejected', problem: { kind: 'invalid' } })
    expect(loadLastRun(swapped)).toMatchObject({ status: 'rejected', problem: { kind: 'invalid' } })
  })
})
