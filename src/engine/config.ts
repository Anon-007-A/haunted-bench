// Tunable numbers for the simulation, in one place.
//
// These are the "limits" that keep every run safe (R-SAFE): a turn limit, a
// failure threshold, and loop/stall detection settings. Change them here, or pass
// overrides to createConfig(). They are validated so a typo like a limit of 0
// is caught immediately instead of causing a strange run.
//
// (Ghost rule cooldowns, scoring weights and so on will live next to the code
// that uses them, in later tasks.)

import type { EngineConfig } from './types'

export const DEFAULT_CONFIG: EngineConfig = Object.freeze({
  // The archive is 48 x 32; the built-in agent takes roughly 230-650 turns to finish it.
  maxTurns: 1000,
  seizureThreshold: 3,
  loopRepeatLimit: 4,
  maxConsecutiveRejections: 5,
  visionRadius: 5,
  inventoryCapacity: 2,
  maxWrongCodes: 3,
})

/** Builds a validated, read-only config: the defaults plus any overrides you give. */
export function createConfig(overrides: Partial<EngineConfig> = {}): EngineConfig {
  const merged: EngineConfig = { ...DEFAULT_CONFIG, ...definedOnly(overrides) }

  for (const [name, value] of Object.entries(merged)) {
    if (!Number.isInteger(value) || value < 1) {
      throw new RangeError(`Config "${name}" must be a whole number of at least 1, got ${String(value)}`)
    }
  }
  return Object.freeze(merged)
}

// An override explicitly set to `undefined` should mean "use the default".
function definedOnly(overrides: Partial<EngineConfig>): Partial<EngineConfig> {
  return Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== undefined)) as Partial<EngineConfig>
}
