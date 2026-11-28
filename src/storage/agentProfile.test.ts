import { describe, expect, it } from 'vitest'
import {
  AGENT_COLOURS,
  AGENT_PROFILE_KEY,
  AGENT_SYMBOLS,
  checkAgentName,
  clearAgentProfile,
  loadAgentProfile,
  parseAgentProfile,
  saveAgentProfile,
} from './agentProfile'
import type { AgentProfile } from './agentProfile'
import { FakeStore } from './fakeStore'

const PROFILE: AgentProfile = { name: 'Archivist-7', personality: 'methodical', look: { colour: 'verdigris', symbol: 'diamond' } }
const RECORD = { version: 1, name: 'Archivist-7', personality: 'methodical', look: { colour: 'verdigris', symbol: 'diamond' } }
const stored = (value: unknown) => new FakeStore({ [AGENT_PROFILE_KEY]: JSON.stringify(value) })

describe('saving and loading', () => {
  it('a saved profile loads back exactly, as one versioned record under its own key', () => {
    const store = new FakeStore()
    expect(saveAgentProfile(store, PROFILE)).toEqual({ ok: true })
    expect(JSON.parse(store.data.get(AGENT_PROFILE_KEY)!)).toEqual(RECORD)
    expect(loadAgentProfile(store)).toEqual({ status: 'loaded', profile: PROFILE })
  })
  it('every personality, colour and symbol round-trips', () => {
    for (const personality of ['neutral', 'cautious', 'bold', 'methodical'] as const)
      for (const colour of AGENT_COLOURS)
        for (const symbol of AGENT_SYMBOLS) {
          const store = new FakeStore()
          const profile = { name: 'A', personality, look: { colour, symbol } }
          expect(saveAgentProfile(store, profile)).toEqual({ ok: true })
          expect(loadAgentProfile(store)).toEqual({ status: 'loaded', profile })
        }
  })
  it('nothing saved: missing', () => {
    expect(loadAgentProfile(new FakeStore())).toEqual({ status: 'missing' })
  })
  it('only the known fields are stored, even if the object passed in has more', () => {
    const store = new FakeStore()
    saveAgentProfile(store, { ...PROFILE, secret: 'x', look: { ...PROFILE.look, extra: 1 } } as unknown as AgentProfile)
    expect(JSON.parse(store.data.get(AGENT_PROFILE_KEY)!)).toEqual(RECORD)
  })
})

describe('names', () => {
  it('trimmed, 1 to 24 characters, plain text', () => {
    expect(checkAgentName('  Night Clerk  ')).toEqual({ ok: true, name: 'Night Clerk' })
    expect(checkAgentName('x'.repeat(24))).toEqual({ ok: true, name: 'x'.repeat(24) })
    expect(checkAgentName('Ångström 🕯️')).toMatchObject({ ok: true })
    for (const bad of ['', '   ', 'x'.repeat(25), 'two\nlines', 'tab\there', 'nul\u0000', 'sep\u2028x', 42, null, undefined, ['a']]) {
      expect(checkAgentName(bad), JSON.stringify(bad)).toMatchObject({ ok: false })
    }
  })
  it('length is counted in characters, not UTF-16 units: 24 emoji fit, 25 do not', () => {
    expect(checkAgentName('🕯'.repeat(24))).toMatchObject({ ok: true })
    expect(checkAgentName('🕯'.repeat(25))).toMatchObject({ ok: false })
  })
  it('a stored name must already be trimmed (a hand-edited record is not tidied up and trusted)', () => {
    expect(parseAgentProfile({ ...RECORD, name: ' Archivist-7' })).toMatchObject({ ok: false, problem: { kind: 'invalid' } })
  })
  it('an invalid name is refused on save and nothing is written', () => {
    const store = new FakeStore()
    expect(saveAgentProfile(store, { ...PROFILE, name: '' })).toMatchObject({ ok: false, problem: 'invalid' })
    expect(saveAgentProfile(store, { ...PROFILE, name: 'x'.repeat(25) })).toMatchObject({ ok: false, problem: 'invalid' })
    expect(store.writes).toBe(0)
  })
})

describe('rejecting bad stored data (never used, never thrown)', () => {
  it('text that is not JSON', () => {
    expect(loadAgentProfile(new FakeStore({ [AGENT_PROFILE_KEY]: '{"version":1,' }))).toMatchObject({ status: 'rejected', problem: { kind: 'malformed' }, salvage: {} })
  })
  it('not an object, or no version', () => {
    for (const value of [null, 1, 'x', [RECORD], true]) expect(loadAgentProfile(stored(value)), JSON.stringify(value)).toMatchObject({ status: 'rejected', problem: { kind: 'malformed' } })
    const { version: _version, ...noVersion } = RECORD
    void _version
    expect(loadAgentProfile(stored(noVersion))).toMatchObject({ status: 'rejected', problem: { kind: 'malformed', detail: 'the stored profile has no version' } })
  })
  it('other versions, including later ones and look-alikes', () => {
    for (const version of [0, 2, 99, '1', 1.5, null]) {
      expect(loadAgentProfile(stored({ ...RECORD, version })), String(version)).toMatchObject({ status: 'rejected', problem: { kind: 'unsupportedVersion', version } })
    }
  })
  it('invalid personalities', () => {
    for (const personality of ['custom', 'Neutral', 'reckless', '', 3, null]) {
      expect(parseAgentProfile({ ...RECORD, personality }), String(personality)).toMatchObject({ ok: false, problem: { kind: 'invalid' } })
    }
  })
  it('invalid appearances', () => {
    const bad = [null, 'paper', [], { colour: 'red', symbol: 'circle' }, { colour: 'paper', symbol: 'skull' }, { colour: 'paper' }, { colour: 'paper', symbol: 'circle', glow: true }, { colour: 'PAPER', symbol: 'circle' }]
    for (const look of bad) expect(parseAgentProfile({ ...RECORD, look }), JSON.stringify(look)).toMatchObject({ ok: false, problem: { kind: 'invalid' } })
  })
  it('unknown fields are refused', () => {
    expect(parseAgentProfile({ ...RECORD, isAdmin: true })).toEqual({ ok: false, problem: { kind: 'invalid', problems: ['unknown field "isAdmin"'] }, salvage: { name: 'Archivist-7', personality: 'methodical', look: { colour: 'verdigris', symbol: 'diamond' } } })
  })
  it('a record with some bad fields: every problem is listed, and the good fields are offered as salvage (for a form), never as a profile', () => {
    const result = loadAgentProfile(stored({ ...RECORD, personality: 'reckless', look: { colour: 'red', symbol: 'diamond' } }))
    expect(result).toEqual({
      status: 'rejected',
      problem: { kind: 'invalid', problems: ['personality is not one of neutral, cautious, bold, methodical', 'look.colour is not one of paper, brass, verdigris, slate, rust'] },
      salvage: { name: 'Archivist-7' },
    })
  })
  it('prototype tricks are just unknown fields', () => {
    const result = parseAgentProfile(JSON.parse('{"version":1,"name":"A","personality":"bold","look":{"colour":"paper","symbol":"circle"},"__proto__":{"x":1}}'))
    expect(result).toMatchObject({ ok: false, problem: { kind: 'invalid', problems: ['unknown field "__proto__"'] } })
  })
})

describe('storage that fails', () => {
  it('no storage: loading says so; saving says it was not saved', () => {
    expect(loadAgentProfile(null)).toMatchObject({ status: 'rejected', problem: { kind: 'storage', problem: 'unavailable' } })
    expect(saveAgentProfile(null, PROFILE)).toMatchObject({ ok: false, problem: 'unavailable' })
  })
  it('a full store: not saved, and the earlier profile is still there', () => {
    const store = new FakeStore()
    saveAgentProfile(store, PROFILE)
    store.failWrites = 'quota'
    expect(saveAgentProfile(store, { ...PROFILE, name: 'Replacement' })).toMatchObject({ ok: false, problem: 'quotaExceeded' })
    store.failWrites = null
    expect(loadAgentProfile(store)).toEqual({ status: 'loaded', profile: PROFILE })
  })
  it('reads that are refused are reported', () => {
    const store = stored(RECORD)
    store.failReads = 'security'
    expect(loadAgentProfile(store)).toMatchObject({ status: 'rejected', problem: { kind: 'storage', problem: 'denied' } })
  })
})

describe('clearing', () => {
  it('forgets the profile; clearing again is fine; a refused clear is reported', () => {
    const store = stored(RECORD)
    expect(clearAgentProfile(store)).toEqual({ ok: true })
    expect(loadAgentProfile(store)).toEqual({ status: 'missing' })
    expect(clearAgentProfile(store)).toEqual({ ok: true })
    store.failRemoves = 'security'
    expect(clearAgentProfile(store)).toMatchObject({ ok: false, problem: 'denied' })
    expect(clearAgentProfile(null)).toMatchObject({ ok: false, problem: 'unavailable' })
  })
})
