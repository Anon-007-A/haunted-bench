// The one place that touches browser storage.
//
// Everything here reports what happened instead of throwing: storage can be missing (some private modes, a locked-down
// browser), refused (a security setting), full (quota), or hold text that is not JSON. The callers decide what to do;
// nothing pretends a save worked when it did not. Callers pass the store in, so tests use a fake one and nothing here
// needs a real browser.
//
// Only code in src/storage may use localStorage (eslint.config.js). The engine may not import this folder at all.

/** The part of the Web Storage API this module uses. A browser's localStorage fits it; so does a test fake. */
export interface KeyValueStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** Why storage could not be used. */
export type StorageProblem =
  /** There is no storage (none in this browser, or it could not be reached). */
  | 'unavailable'
  /** The browser refused access (for example a security or privacy setting). */
  | 'denied'
  /** The store is full. */
  | 'quotaExceeded'
  /** Something else went wrong. */
  | 'failed'

export type ReadResult =
  | { readonly status: 'found'; readonly value: unknown }
  | { readonly status: 'missing' }
  /** The stored text is not JSON. */
  | { readonly status: 'malformed'; readonly detail: string }
  | { readonly status: 'error'; readonly problem: StorageProblem; readonly detail: string }

export type WriteResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly problem: StorageProblem | 'unserialisable'; readonly detail: string }

const describe = (error: unknown): string => (error instanceof Error ? `${error.name}: ${error.message}` : String(error))

/** Sorts a storage error into a problem. Quota errors differ by browser, so several names and codes are recognised. */
export function classifyStorageError(error: unknown): StorageProblem {
  const name = typeof error === 'object' && error !== null && 'name' in error ? String((error as { name: unknown }).name) : ''
  const code = typeof error === 'object' && error !== null && 'code' in error ? (error as { code: unknown }).code : undefined
  if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || code === 22 || code === 1014) return 'quotaExceeded'
  if (name === 'SecurityError' || name === 'NotAllowedError') return 'denied'
  return 'failed'
}

const isStore = (value: unknown): value is KeyValueStore =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as KeyValueStore).getItem === 'function' &&
  typeof (value as KeyValueStore).setItem === 'function' &&
  typeof (value as KeyValueStore).removeItem === 'function'

/**
 * The browser's localStorage, or null if it cannot be used. Merely reading `localStorage` throws in some browsers when
 * storage is blocked, so the read is guarded. `source` is for tests.
 */
export function browserStore(source: () => unknown = () => globalThis.localStorage): KeyValueStore | null {
  try {
    const store = source()
    return isStore(store) ? store : null
  } catch {
    return null
  }
}

/** Reads and parses one JSON value. Never throws. */
export function readJson(store: KeyValueStore | null, key: string): ReadResult {
  if (!store) return { status: 'error', problem: 'unavailable', detail: 'storage is not available' }
  let text: string | null
  try {
    text = store.getItem(key)
  } catch (error) {
    return { status: 'error', problem: classifyStorageError(error), detail: describe(error) }
  }
  if (text === null) return { status: 'missing' }
  if (typeof text !== 'string') return { status: 'malformed', detail: 'the stored value is not text' }
  try {
    return { status: 'found', value: JSON.parse(text) as unknown }
  } catch (error) {
    return { status: 'malformed', detail: describe(error) }
  }
}

/** Saves one value as JSON. Never throws; says plainly when the value was not saved. */
export function writeJson(store: KeyValueStore | null, key: string, value: unknown): WriteResult {
  if (!store) return { ok: false, problem: 'unavailable', detail: 'storage is not available' }
  let text: string | undefined
  try {
    text = JSON.stringify(value)
  } catch (error) {
    return { ok: false, problem: 'unserialisable', detail: describe(error) }
  }
  if (typeof text !== 'string') return { ok: false, problem: 'unserialisable', detail: 'the value has no JSON form' }
  try {
    store.setItem(key, text)
    return { ok: true }
  } catch (error) {
    return { ok: false, problem: classifyStorageError(error), detail: describe(error) }
  }
}

/** Removes one key. Removing a key that is not there succeeds. Never throws. */
export function removeKey(store: KeyValueStore | null, key: string): WriteResult {
  if (!store) return { ok: false, problem: 'unavailable', detail: 'storage is not available' }
  try {
    store.removeItem(key)
    return { ok: true }
  } catch (error) {
    return { ok: false, problem: classifyStorageError(error), detail: describe(error) }
  }
}

// ---- Checking stored records ----
// Stored data is untrusted text: TypeScript types say nothing about it. These helpers check plain JSON shapes.

export const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype

/** The keys of `record` that are not in `allowed`. */
export const unexpectedKeys = (record: Record<string, unknown>, allowed: readonly string[]): string[] => Object.keys(record).filter((key) => !allowed.includes(key))

/** How a stored record failed to load. */
export type RecordProblem =
  | { readonly kind: 'storage'; readonly problem: StorageProblem; readonly detail: string }
  | { readonly kind: 'malformed'; readonly detail: string }
  | { readonly kind: 'unsupportedVersion'; readonly version: unknown }
  | { readonly kind: 'invalid'; readonly problems: readonly string[] }
