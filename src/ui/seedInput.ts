// Reads the seed a person typed into the seed box, and says what is wrong if it
// is not usable. Plain TypeScript, no React, so it is easy to test.

import { MAX_SEED, isValidSeed } from '../engine'

export type SeedParseResult =
  | { readonly ok: true; readonly seed: number }
  | { readonly ok: false; readonly message: string }

export function parseSeed(text: string): SeedParseResult {
  const trimmed = text.trim()
  if (trimmed === '') {
    return { ok: false, message: 'Enter a seed: a whole number from 0 to ' + MAX_SEED + '.' }
  }
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, message: 'A seed is a whole number. Use digits only, with no letters, spaces, signs or decimals.' }
  }
  const seed = Number(trimmed)
  if (!isValidSeed(seed)) {
    return { ok: false, message: `That seed is too large. The biggest allowed seed is ${MAX_SEED}.` }
  }
  return { ok: true, seed }
}
