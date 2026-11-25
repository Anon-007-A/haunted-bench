import { describe, expect, it } from 'vitest'
import { MAX_SEED, createRng, isValidSeed } from './rng'

function draw(seed: number, count: number): number[] {
  const rng = createRng(seed)
  return Array.from({ length: count }, () => rng.nextFloat())
}

describe('createRng: determinism', () => {
  it('gives the same sequence for the same seed', () => {
    expect(draw(2024, 200)).toEqual(draw(2024, 200))
  })

  it('gives different sequences for different seeds', () => {
    expect(draw(1, 20)).not.toEqual(draw(2, 20))
  })

  it('keeps producing the exact known values (guards against accidental algorithm changes)', () => {
    expect(draw(12345, 5)).toEqual([
      0.9797282677609473, 0.3067522644996643, 0.484205421525985, 0.817934412509203, 0.5094283693470061,
    ])
    const rng = createRng(7)
    expect(Array.from({ length: 8 }, () => rng.nextInt(10))).toEqual([0, 0, 9, 6, 5, 4, 4, 2])
  })

  it('accepts the smallest and largest seeds', () => {
    expect(draw(0, 3)).toHaveLength(3)
    expect(draw(MAX_SEED, 3)).toHaveLength(3)
  })
})

describe('createRng: seed validation', () => {
  it.each([-1, 1.5, MAX_SEED + 1, Number.NaN, Number.POSITIVE_INFINITY])('rejects the seed %s', (seed) => {
    expect(() => createRng(seed)).toThrow(RangeError)
    expect(isValidSeed(seed)).toBe(false)
  })

  it('rejects non-numbers', () => {
    expect(isValidSeed('42')).toBe(false)
    expect(isValidSeed(undefined)).toBe(false)
  })
})

describe('nextFloat and nextInt', () => {
  it('keeps floats in [0, 1)', () => {
    for (const value of draw(99, 2000)) {
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThan(1)
    }
  })

  it('keeps ints inside the range and can reach every value', () => {
    const rng = createRng(5)
    const seen = new Set<number>()
    for (let i = 0; i < 500; i++) {
      const value = rng.nextInt(6)
      expect(Number.isInteger(value)).toBe(true)
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThan(6)
      seen.add(value)
    }
    expect(seen.size).toBe(6)
  })

  it('always returns 0 for nextInt(1)', () => {
    const rng = createRng(3)
    for (let i = 0; i < 20; i++) expect(rng.nextInt(1)).toBe(0)
  })

  it.each([0, -3, 2.5, Number.NaN])('rejects nextInt(%s)', (max) => {
    expect(() => createRng(1).nextInt(max)).toThrow(RangeError)
  })
})

describe('chance', () => {
  it('never succeeds at 0 and always succeeds at 1', () => {
    const rng = createRng(8)
    for (let i = 0; i < 100; i++) {
      expect(rng.chance(0)).toBe(false)
      expect(rng.chance(1)).toBe(true)
    }
  })

  it('rejects probabilities outside 0 to 1', () => {
    expect(() => createRng(1).chance(1.2)).toThrow(RangeError)
    expect(() => createRng(1).chance(-0.1)).toThrow(RangeError)
    expect(() => createRng(1).chance(Number.NaN)).toThrow(RangeError)
  })
})

describe('pick and shuffle', () => {
  it('picks the same item for the same seed', () => {
    const items = ['a', 'b', 'c', 'd', 'e']
    expect(createRng(11).pick(items)).toBe(createRng(11).pick(items))
  })

  it('refuses to pick from an empty list', () => {
    expect(() => createRng(1).pick([])).toThrow(RangeError)
  })

  it('shuffles into a permutation without touching the original', () => {
    const original = [1, 2, 3, 4, 5, 6, 7, 8]
    const frozenCopy = [...original]
    const shuffled = createRng(77).shuffle(original)
    expect(original).toEqual(frozenCopy)
    expect([...shuffled].sort((a, b) => a - b)).toEqual(frozenCopy)
  })

  it('shuffles the same way for the same seed and differently for another', () => {
    const items = Array.from({ length: 20 }, (_, i) => i)
    expect(createRng(4).shuffle(items)).toEqual(createRng(4).shuffle(items))
    expect(createRng(4).shuffle(items)).not.toEqual(createRng(5).shuffle(items))
  })

  it('handles empty and single-item lists', () => {
    expect(createRng(1).shuffle([])).toEqual([])
    expect(createRng(1).shuffle(['only'])).toEqual(['only'])
  })
})

describe('fork', () => {
  it('gives the same stream for the same seed and label', () => {
    const a = createRng(42).fork('ghost')
    const b = createRng(42).fork('ghost')
    expect([a.nextFloat(), a.nextFloat()]).toEqual([b.nextFloat(), b.nextFloat()])
  })

  it('gives different streams for different labels', () => {
    expect(createRng(42).fork('ghost').nextFloat()).not.toBe(createRng(42).fork('layout').nextFloat())
  })

  it('does not depend on how many numbers the parent has already drawn', () => {
    const fresh = createRng(42)
    const used = createRng(42)
    for (let i = 0; i < 37; i++) used.nextFloat()
    expect(used.fork('ghost').nextFloat()).toBe(fresh.fork('ghost').nextFloat())
  })

  it('does not disturb the parent stream', () => {
    const withFork = createRng(42)
    withFork.fork('ghost').nextFloat()
    expect(withFork.nextFloat()).toBe(createRng(42).nextFloat())
  })

  it('differs between different parent seeds', () => {
    expect(createRng(1).fork('ghost').nextFloat()).not.toBe(createRng(2).fork('ghost').nextFloat())
  })
})
