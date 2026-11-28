import { describe, expect, it } from 'vitest'
import { FakeStore } from './fakeStore'
import { browserStore, classifyStorageError, isPlainObject, readJson, removeKey, unexpectedKeys, writeJson } from './storage'

describe('browserStore', () => {
  it('returns the store when it has getItem, setItem and removeItem', () => {
    const fake = new FakeStore()
    expect(browserStore(() => fake)).toBe(fake)
  })
  it('returns null when storage is missing, not a store, or throws on access (as blocked storage does)', () => {
    expect(browserStore(() => undefined)).toBeNull()
    expect(browserStore(() => null)).toBeNull()
    expect(browserStore(() => ({}))).toBeNull()
    expect(browserStore(() => ({ getItem: () => null, setItem: () => {} }))).toBeNull()
    expect(
      browserStore(() => {
        throw Object.assign(new Error('blocked'), { name: 'SecurityError' })
      }),
    ).toBeNull()
  })
})

describe('readJson', () => {
  it('found, missing, and stored text that is not JSON', () => {
    const store = new FakeStore({ good: '{"a":1}', bad: '{not json', empty: '' })
    expect(readJson(store, 'good')).toEqual({ status: 'found', value: { a: 1 } })
    expect(readJson(store, 'absent')).toEqual({ status: 'missing' })
    expect(readJson(store, 'bad')).toMatchObject({ status: 'malformed' })
    expect(readJson(store, 'empty')).toMatchObject({ status: 'malformed' })
  })
  it('no storage, refused access and other read errors are reported, not thrown', () => {
    expect(readJson(null, 'k')).toEqual({ status: 'error', problem: 'unavailable', detail: 'storage is not available' })
    const store = new FakeStore({ k: '1' })
    store.failReads = 'security'
    expect(readJson(store, 'k')).toMatchObject({ status: 'error', problem: 'denied' })
    store.failReads = 'other'
    expect(readJson(store, 'k')).toMatchObject({ status: 'error', problem: 'failed' })
  })
})

describe('writeJson and removeKey', () => {
  it('a value saved is the value read back', () => {
    const store = new FakeStore()
    expect(writeJson(store, 'k', { a: [1, 'two', true, null] })).toEqual({ ok: true })
    expect(readJson(store, 'k')).toEqual({ status: 'found', value: { a: [1, 'two', true, null] } })
  })
  it('a full store, a refused write and no storage each say the value was NOT saved, and leave what was there', () => {
    const store = new FakeStore({ k: '"old"' })
    store.failWrites = 'quota'
    expect(writeJson(store, 'k', 'new')).toMatchObject({ ok: false, problem: 'quotaExceeded' })
    store.failWrites = 'security'
    expect(writeJson(store, 'k', 'new')).toMatchObject({ ok: false, problem: 'denied' })
    store.failWrites = null
    store.capacity = 3
    expect(writeJson(store, 'k', 'a longer value')).toMatchObject({ ok: false, problem: 'quotaExceeded' })
    expect(store.data.get('k')).toBe('"old"')
    expect(writeJson(null, 'k', 'new')).toMatchObject({ ok: false, problem: 'unavailable' })
  })
  it('values with no JSON form are refused before anything is written', () => {
    const store = new FakeStore()
    const circular: Record<string, unknown> = {}
    circular['self'] = circular
    expect(writeJson(store, 'k', circular)).toMatchObject({ ok: false, problem: 'unserialisable' })
    expect(writeJson(store, 'k', 10n)).toMatchObject({ ok: false, problem: 'unserialisable' })
    expect(writeJson(store, 'k', undefined)).toMatchObject({ ok: false, problem: 'unserialisable' })
    expect(store.writes).toBe(0)
  })
  it('removing: succeeds even if absent; failures are reported', () => {
    const store = new FakeStore({ k: '1', other: '2' })
    expect(removeKey(store, 'k')).toEqual({ ok: true })
    expect(removeKey(store, 'k')).toEqual({ ok: true })
    expect(store.data.get('other')).toBe('2')
    store.failRemoves = 'security'
    expect(removeKey(store, 'other')).toMatchObject({ ok: false, problem: 'denied' })
    expect(removeKey(null, 'k')).toMatchObject({ ok: false, problem: 'unavailable' })
  })
})

describe('classifying storage errors', () => {
  it('quota errors in their several browser forms', () => {
    expect(classifyStorageError({ name: 'QuotaExceededError' })).toBe('quotaExceeded')
    expect(classifyStorageError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' })).toBe('quotaExceeded')
    expect(classifyStorageError({ code: 22 })).toBe('quotaExceeded')
    expect(classifyStorageError({ code: 1014 })).toBe('quotaExceeded')
    expect(classifyStorageError(new DOMException('full', 'QuotaExceededError'))).toBe('quotaExceeded')
  })
  it('refusals, and anything else', () => {
    expect(classifyStorageError(new DOMException('no', 'SecurityError'))).toBe('denied')
    expect(classifyStorageError(new TypeError('x'))).toBe('failed')
    expect(classifyStorageError('a string')).toBe('failed')
    expect(classifyStorageError(null)).toBe('failed')
  })
})

describe('record helpers', () => {
  it('only plain objects count as records', () => {
    expect(isPlainObject({})).toBe(true)
    const values: [string, unknown][] = [['null', null], ['array', []], ['string', 'x'], ['number', 1], ['Date', new Date(0)], ['no prototype', Object.create(null)]]
    for (const [label, value] of values) expect(isPlainObject(value), label).toBe(false)
  })
  it('unexpected keys', () => {
    expect(unexpectedKeys({ a: 1, b: 2, c: 3 }, ['a', 'b'])).toEqual(['c'])
  })
})
