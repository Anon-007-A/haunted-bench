// Test-only: an in-memory store that behaves like localStorage, and can be told to fail the ways a real browser does.
import type { KeyValueStore } from './storage'

export type FakeFailure = 'quota' | 'security' | 'other'

const errorFor = (failure: FakeFailure): Error => {
  const error = new Error(failure === 'quota' ? 'The quota has been exceeded.' : failure === 'security' ? 'The operation is insecure.' : 'Something broke.')
  error.name = failure === 'quota' ? 'QuotaExceededError' : failure === 'security' ? 'SecurityError' : 'Error'
  return error
}

export class FakeStore implements KeyValueStore {
  readonly data = new Map<string, string>()
  failReads: FakeFailure | null = null
  failWrites: FakeFailure | null = null
  failRemoves: FakeFailure | null = null
  /** Writes fail with a quota error once the total stored text would exceed this many characters. */
  capacity = Infinity
  writes = 0

  constructor(initial: Record<string, string> = {}) {
    for (const [key, value] of Object.entries(initial)) this.data.set(key, value)
  }
  getItem(key: string): string | null {
    if (this.failReads) throw errorFor(this.failReads)
    return this.data.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    if (this.failWrites) throw errorFor(this.failWrites)
    let total = value.length
    for (const [k, v] of this.data) if (k !== key) total += v.length
    if (total > this.capacity) throw errorFor('quota')
    this.writes += 1
    this.data.set(key, String(value))
  }
  removeItem(key: string): void {
    if (this.failRemoves) throw errorFor(this.failRemoves)
    this.data.delete(key)
  }
}
