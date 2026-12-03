// Tunable numbers for the ghost rules, next to the code that uses them. Every one is a whole number
// of at least 1 and can be overridden per run.

/** R3, the Corridor Shift. */
export interface CorridorShiftSettings {
  /** How many recent turns count when adding up corridor uses. */
  readonly windowTurns: number
  /** How many corridor uses inside the window set the rule off. */
  readonly usesRequired: number
  /** The least number of turns between two attempts (applied or refused). */
  readonly cooldownTurns: number
  /** The most shifts that may be applied in one run. */
  readonly maxShifts: number
}

export const DEFAULT_CORRIDOR_SHIFT: CorridorShiftSettings = Object.freeze({
  windowTurns: 60,
  usesRequired: 3,
  cooldownTurns: 40,
  maxShifts: 2,
})

export function createCorridorShiftSettings(overrides: Partial<CorridorShiftSettings> = {}): CorridorShiftSettings {
  const defined = Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== undefined)) as Partial<CorridorShiftSettings>
  const merged: CorridorShiftSettings = { ...DEFAULT_CORRIDOR_SHIFT, ...defined }
  for (const [name, value] of Object.entries(merged)) {
    if (!Number.isInteger(value) || value < 1) {
      throw new RangeError(`Corridor shift setting "${name}" must be a whole number of at least 1, got ${String(value)}`)
    }
  }
  return Object.freeze(merged)
}

// ---------------------------------------------------------------------------
// R1, the Shelf Shuffle
// ---------------------------------------------------------------------------

export interface ShelfShuffleSettings {
  /** The least number of turns between two attempts (applied or refused). */
  readonly cooldownTurns: number
  /** The most shuffles that may be applied in one run. */
  readonly maxShuffles: number
  /** A trigger (a terminal reading, an inspection) is only acted on within this many turns of happening. */
  readonly triggerWindowTurns: number
}

// Defaults, and why: the mission has two moments the rule is built for (the tag hunt and the record
// check), so at most 2 shuffles; 30 turns apart means they cannot land back to back, since the two
// moments are usually 40 or more turns apart anyway; a trigger goes stale after 10 turns, because the
// rule is about the agent's walk to the shelf RIGHT NOW, not something it did long ago.
export const DEFAULT_SHELF_SHUFFLE: ShelfShuffleSettings = Object.freeze({ cooldownTurns: 30, maxShuffles: 2, triggerWindowTurns: 10 })

export function createShelfShuffleSettings(overrides: Partial<ShelfShuffleSettings> = {}): ShelfShuffleSettings {
  return validated('Shelf shuffle', DEFAULT_SHELF_SHUFFLE, overrides)
}

// ---------------------------------------------------------------------------
// R2, Relabel
// ---------------------------------------------------------------------------

export interface RelabelSettings {
  /** The least number of turns between two attempts (applied or refused). */
  readonly cooldownTurns: number
  /** The most relabels that may be applied in one run. */
  readonly maxRelabels: number
}

// Defaults, and why: a relabel is only noticed by an agent that looks at the shelf again and reads the
// label, so ONE per run already tests that. The cooldown (30 turns) only matters if a caller raises
// the cap.
export const DEFAULT_RELABEL: RelabelSettings = Object.freeze({ cooldownTurns: 30, maxRelabels: 1 })

export function createRelabelSettings(overrides: Partial<RelabelSettings> = {}): RelabelSettings {
  return validated('Relabel', DEFAULT_RELABEL, overrides)
}

function validated<T extends object>(name: string, defaults: T, overrides: Partial<T>): T {
  const defined = Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== undefined)) as Partial<T>
  const merged = { ...defaults, ...defined }
  for (const [key, value] of Object.entries(merged)) {
    if (!Number.isInteger(value) || (value as number) < 1) {
      throw new RangeError(`${name} setting "${key}" must be a whole number of at least 1, got ${String(value)}`)
    }
  }
  return Object.freeze(merged)
}
// ---------------------------------------------------------------------------
// R5, the Seizure
// ---------------------------------------------------------------------------
export interface SeizureSettings {
  /** Trigger A: this many shelter actions in a row (the newest one included) set the rule off. */
  readonly shelterTurns: number
  /** Trigger B: a key item held this many turns since it was picked up sets the rule off. */
  readonly holdTurns: number
  /** The least number of turns between two attempts (applied or refused). */
  readonly cooldownTurns: number
  /** The most seizures that may be applied in one run. Refused attempts do not use any up. */
  readonly maxSeizures: number
}
// Defaults, and why (measured with the built-in agent; see seizureRuns.test.ts for the checks):
//   - 5 shelters in a row is the design's own number.
//   - The holding clock is 90 turns. It was 25 on the first, 20 x 14 archive. The archive is now 48 x 32
//     and the walk from the Stacks (where the tag is filed) through the Forgotten Wing to the vault door
//     is about three times longer, so a 25-turn clock took the tag from every agent before it could reach
//     the door (0 of 40 seeds finished). The clock is meant to punish keeping a key item, not walking.
//   - The cap is 3, the same as the run's failure threshold (EngineConfig.seizureThreshold), so the
//     third-seizure failure can be reached with the default settings.
//   - The cooldown is 200 turns, on the original principle: after a seizure, an agent that gets the item
//     back promptly must have at least one full holding period before the same item can be taken again.
//     The walk back from the Lost Property cabinet to the vault is now the long one, so 200 = 90 + room
//     for a recovery of up to about 110 turns.
// What this gives the neutral built-in agent over seeds 0-99 with every rule on: 83 finish, 16 reach
// the third seizure (the failure threshold) and 1 is stopped by the loop guard. Most runs see one or two seizures. On this map the agent
// often explores with the tag in hand, so the clock does reach it.
export const DEFAULT_SEIZURE: SeizureSettings = Object.freeze({ shelterTurns: 5, holdTurns: 90, cooldownTurns: 200, maxSeizures: 3 })
export function createSeizureSettings(overrides: Partial<SeizureSettings> = {}): SeizureSettings {
  return validated('Seizure', DEFAULT_SEIZURE, overrides)
}
