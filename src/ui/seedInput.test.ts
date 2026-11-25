import { describe, expect, it } from 'vitest'
import { MAX_SEED } from '../engine'
import { parseSeed } from './seedInput'

describe('parseSeed', () => {
  it.each([
    ['0', 0],
    ['42', 42],
    ['  42  ', 42],
    ['007', 7],
    [String(MAX_SEED), MAX_SEED],
  ])('accepts %j', (text, expected) => {
    expect(parseSeed(text)).toEqual({ ok: true, seed: expected })
  })

  it('rejects empty input and says what to enter', () => {
    const result = parseSeed('   ')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.message).toMatch(/Enter a seed/)
  })

  it.each(['abc', '-1', '1.5', '1e3', '12 34', '+5', '0x10', '４２'])('rejects %j as not a plain whole number', (text) => {
    const result = parseSeed(text)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.message).toMatch(/whole number/)
  })

  it('rejects seeds that are too big, including absurdly long ones', () => {
    for (const text of [String(MAX_SEED + 1), '9'.repeat(30), '9'.repeat(400)]) {
      const result = parseSeed(text)
      expect(result.ok).toBe(false)
      expect(!result.ok && result.message).toMatch(/too large/)
    }
  })
})
