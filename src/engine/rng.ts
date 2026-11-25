// The seeded random number generator.
//
// Why not Math.random? Math.random gives different numbers every time, so a run
// could never be repeated. A SEEDED generator is a number machine that, given the
// same starting seed, always produces the same sequence. All "chance" in the
// engine must come from here.
//
// The algorithm is "mulberry32", a small, fast, well-known generator. It is
// plenty for game-style randomness (it is not for security).

import { hashToUint32 } from './hash'
import type { Seed } from './types'

export const MAX_SEED = 4294967295 // 2^32 - 1

export function isValidSeed(seed: unknown): seed is Seed {
  return typeof seed === 'number' && Number.isInteger(seed) && seed >= 0 && seed <= MAX_SEED
}

export interface Rng {
  /** The seed this generator started from. */
  readonly seed: Seed
  /** A number from 0 (included) up to 1 (not included). */
  nextFloat(): number
  /** A whole number from 0 up to maxExclusive - 1. */
  nextInt(maxExclusive: number): number
  /** True with the given probability (0 = never, 1 = always). */
  chance(probability: number): boolean
  /** One item chosen from a non-empty list. */
  pick<T>(items: readonly T[]): T
  /** A shuffled COPY of the list. The original is left untouched. */
  shuffle<T>(items: readonly T[]): T[]
  /**
   * A separate generator for one named purpose, such as "ghost" or "layout".
   *
   * It is derived from the ORIGINAL seed and the label only, never from how many
   * numbers have been drawn so far. So adding a new random choice in one part of
   * the engine cannot silently change the choices made in another part.
   */
  fork(label: string): Rng
}

export function createRng(seed: Seed): Rng {
  if (!isValidSeed(seed)) {
    throw new RangeError(`Seed must be a whole number from 0 to ${MAX_SEED}, got ${String(seed)}`)
  }

  let state = seed >>> 0

  function nextFloat(): number {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  function nextInt(maxExclusive: number): number {
    if (!Number.isInteger(maxExclusive) || maxExclusive < 1) {
      throw new RangeError(`nextInt needs a whole number of at least 1, got ${String(maxExclusive)}`)
    }
    return Math.floor(nextFloat() * maxExclusive)
  }

  function chance(probability: number): boolean {
    if (!(probability >= 0 && probability <= 1)) {
      throw new RangeError(`chance needs a probability from 0 to 1, got ${String(probability)}`)
    }
    return nextFloat() < probability
  }

  function pick<T>(items: readonly T[]): T {
    if (items.length === 0) {
      throw new RangeError('Cannot pick from an empty list')
    }
    return items[nextInt(items.length)] as T
  }

  function shuffle<T>(items: readonly T[]): T[] {
    const copy = [...items]
    // Fisher-Yates: walk backwards, swapping each item with a random earlier one.
    for (let i = copy.length - 1; i > 0; i--) {
      const j = nextInt(i + 1)
      const a = copy[i] as T
      copy[i] = copy[j] as T
      copy[j] = a
    }
    return copy
  }

  function fork(label: string): Rng {
    return createRng(hashToUint32(`${seed}/${label}`))
  }

  return { seed, nextFloat, nextInt, chance, pick, shuffle, fork }
}
