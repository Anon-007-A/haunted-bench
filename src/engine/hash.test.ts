import { describe, expect, it } from 'vitest'
import { canonicalStringify, hashJson, hashString, hashToUint32 } from './hash'

describe('canonicalStringify', () => {
  it('sorts object keys so key order does not matter', () => {
    expect(canonicalStringify({ b: 1, a: 2 })).toBe('{"a":2,"b":1}')
    expect(canonicalStringify({ a: 2, b: 1 })).toBe(canonicalStringify({ b: 1, a: 2 }))
  })

  it('sorts keys at every depth', () => {
    expect(canonicalStringify({ z: { y: 1, x: 2 }, a: [{ d: 1, c: 2 }] })).toBe('{"a":[{"c":2,"d":1}],"z":{"x":2,"y":1}}')
  })

  it('keeps array order', () => {
    expect(canonicalStringify([3, 1, 2])).toBe('[3,1,2]')
    expect(canonicalStringify([3, 1, 2])).not.toBe(canonicalStringify([1, 2, 3]))
  })

  it('leaves out undefined properties, like JSON does', () => {
    expect(canonicalStringify({ a: 1, b: undefined })).toBe('{"a":1}')
    expect(canonicalStringify({ a: 1, b: undefined })).toBe(canonicalStringify({ a: 1 }))
  })

  it('writes undefined inside arrays as null, like JSON does', () => {
    expect(canonicalStringify([1, undefined, 3])).toBe('[1,null,3]')
  })

  it('handles primitives and null', () => {
    expect(canonicalStringify(null)).toBe('null')
    expect(canonicalStringify(true)).toBe('true')
    expect(canonicalStringify(0)).toBe('0')
    expect(canonicalStringify(-0)).toBe('0')
    expect(canonicalStringify('he said "hi"')).toBe('"he said \\"hi\\""')
  })

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])('rejects %s', (value) => {
    expect(() => canonicalStringify({ n: value })).toThrow(TypeError)
  })

  it('rejects things JSON cannot hold', () => {
    expect(() => canonicalStringify(() => 1)).toThrow(TypeError)
    expect(() => canonicalStringify(10n)).toThrow(TypeError)
    expect(() => canonicalStringify(Symbol('x'))).toThrow(TypeError)
    expect(() => canonicalStringify(undefined)).toThrow(TypeError)
  })

  it('produces text that JSON.parse reads back to the same data', () => {
    const data = { name: 'Record 0417', tags: ['a', 'b'], nested: { n: 1.5, ok: true, nothing: null } }
    expect(JSON.parse(canonicalStringify(data))).toEqual(data)
  })
})

describe('hashString', () => {
  it('gives the same hash for the same text', () => {
    expect(hashString('the null archive')).toBe(hashString('the null archive'))
  })

  it('gives different hashes for different text', () => {
    expect(hashString('a')).not.toBe(hashString('b'))
    expect(hashString('ab')).not.toBe(hashString('ba'))
  })

  it('always returns 14 hexadecimal characters', () => {
    for (const text of ['', 'a', 'a much longer piece of text '.repeat(50)]) {
      expect(hashString(text)).toMatch(/^[0-9a-f]{14}$/)
    }
  })

  it('keeps producing the exact known values', () => {
    expect(hashString('abc')).toBe('11f9f91ac18c8d')
    expect(hashString('')).toBe('0bdcb81aee8d83')
  })

  it('handles non-ASCII text', () => {
    expect(hashString('Æther ✦ 記録')).toBe(hashString('Æther ✦ 記録'))
    expect(hashString('Æther ✦ 記録')).not.toBe(hashString('Aether ✦ 記録'))
  })
})

describe('hashToUint32', () => {
  it('returns a whole number in the 32-bit range, and is repeatable', () => {
    const value = hashToUint32('abc')
    expect(value).toBe(448892045)
    expect(Number.isInteger(value)).toBe(true)
    expect(value).toBeGreaterThanOrEqual(0)
    expect(value).toBeLessThanOrEqual(4294967295)
    expect(hashToUint32('abc')).toBe(value)
  })
})

describe('hashJson', () => {
  it('ignores key order and differs when data differs', () => {
    expect(hashJson({ a: 1, b: [1, 2] })).toBe(hashJson({ b: [1, 2], a: 1 }))
    expect(hashJson({ a: 1 })).not.toBe(hashJson({ a: 2 }))
  })
})
