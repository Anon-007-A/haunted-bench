// How the agent weighs its options. A personality is just a set of numbers (data): the policy code is the
// same for every personality, and only these values change what it prefers.
//
// What each number does (see policy.ts, `evaluate`):
//   score = intentValue[kind of intent]
//         - distanceCost x steps to get there
//         - staleRouteCost x steps of the route through tiles not seen since the latest surprise
//         + hintBonus if a source pointed at the target
//         + commitmentBonus if it is the plan chosen last turn
//         + informationFirstBonus for reading and exploring while the active goal still lacks information
// and two switches that decide WHICH intents are proposed at all:
//   probeReaderFirst   ask the vault door's reader what it needs before the first code attempt
//   intentValue.discard  if set, put down a clearance tag once the vault is open (if absent: never)
//
// The four personalities:
//   neutral     the baseline (Tasks 7-12). Every new factor is off, so its decisions are exactly as before.
//   cautious    verifies and recovers before anything else, prefers targets it can reach over ground it has
//               seen since the latest surprise, re-checks after a surprise, puts down the tag it no longer needs.
//   bold        presses on: higher value on unlocking, taking and exploring, lower on re-reading and
//               re-checking, and it tries the code without asking the reader first (when it knows the code
//               and holds a tag it has verified, which is the only time it is offered the attempt at all).
//   methodical  gathers every piece of information the goal needs before fetching items (so it reads the
//               ledger before it picks up the tag), sticks with its plan, and verifies before it collects.
//
// None of these changes what the agent may know or do: every personality reads the same observation, the
// same legal-action list, the same memory, and is held to the same rules by the engine.
import type { PersonalityId } from '../types'
import type { IntentClass } from './intents'

/** Every kind of intent except the ones a personality may switch off. */
export type CoreIntentClass = Exclude<IntentClass, 'discard'>

export interface PolicyWeights {
  /** How attractive each kind of intent is, before distance. Higher is better. `discard` absent: never proposed. */
  readonly intentValue: Readonly<Record<CoreIntentClass, number>> & { readonly discard?: number }
  /** What each step of walking costs. */
  readonly distanceCost: number
  /** A bonus for sticking with the intent chosen last turn, so the agent does not dither. */
  readonly commitmentBonus: number
  /** A bonus for a target a source pointed at (for example the shelf slot the terminal named). */
  readonly hintBonus: number
  /** Extra cost for each step of the route over a tile the agent has not seen since its latest surprise. */
  readonly staleRouteCost: number
  /** Added to `read` and `explore` intents while the active goal still lacks information. */
  readonly informationFirstBonus: number
  /** Before the first code attempt, use the door to read what its reader needs. */
  readonly probeReaderFirst: boolean
}

export const NEUTRAL_WEIGHTS: PolicyWeights = Object.freeze({
  intentValue: Object.freeze({
    exit: 100,
    unlock: 80,
    collect: 70,
    verify: 65,
    read: 60,
    recover: 50,
    verifyFallback: 40,
    search: 25,
    explore: 20,
  }),
  distanceCost: 1,
  commitmentBonus: 3,
  hintBonus: 5,
  staleRouteCost: 0,
  informationFirstBonus: 0,
  probeReaderFirst: true,
})

export const CAUTIOUS_WEIGHTS: PolicyWeights = Object.freeze({
  intentValue: Object.freeze({
    exit: 100,
    unlock: 72, // the vault comes after everything that makes it safe to try
    collect: 66,
    verify: 74, // read what an item really is before doing anything else with it
    read: 64,
    recover: 68, // getting back something it has lost comes before most other work
    verifyFallback: 52,
    search: 34, // after a surprise, it re-checks what it saw before
    explore: 18,
    discard: 75, // and it does not carry what it no longer needs: the tag goes down as soon as the vault is open
  }),
  distanceCost: 1,
  commitmentBonus: 3,
  hintBonus: 3,
  staleRouteCost: 2,
  informationFirstBonus: 0,
  probeReaderFirst: true,
})

export const BOLD_WEIGHTS: PolicyWeights = Object.freeze({
  intentValue: Object.freeze({
    exit: 100,
    unlock: 88,
    collect: 76,
    verify: 64,
    read: 56, // reads what it needs, but re-reading is not where progress is
    recover: 58,
    verifyFallback: 40,
    search: 14, // little time spent re-checking what it already knows
    explore: 32, // unfamiliar space is worth going into
  }),
  distanceCost: 1,
  commitmentBonus: 2,
  hintBonus: 6,
  staleRouteCost: 0,
  informationFirstBonus: 0,
  probeReaderFirst: false,
})

export const METHODICAL_WEIGHTS: PolicyWeights = Object.freeze({
  intentValue: Object.freeze({
    exit: 100,
    unlock: 74,
    collect: 68,
    verify: 70,
    read: 64,
    recover: 52,
    verifyFallback: 46,
    search: 22,
    explore: 20,
  }),
  distanceCost: 1,
  commitmentBonus: 6, // finishes the step it started instead of switching
  hintBonus: 5,
  staleRouteCost: 0,
  informationFirstBonus: 55, // information before items: read and explore beat collecting while anything is missing
  probeReaderFirst: true,
})

const WEIGHTS: Readonly<Record<PersonalityId, PolicyWeights>> = Object.freeze({
  neutral: NEUTRAL_WEIGHTS,
  cautious: CAUTIOUS_WEIGHTS,
  bold: BOLD_WEIGHTS,
  methodical: METHODICAL_WEIGHTS,
})

export class PersonalityNotAvailableError extends Error {
  constructor(id: string) {
    super(`There is no "${id}" personality. The personalities are: neutral, cautious, bold, methodical.`)
    this.name = 'PersonalityNotAvailableError'
  }
}

export function weightsFor(id: PersonalityId): PolicyWeights {
  if (!Object.hasOwn(WEIGHTS, id)) throw new PersonalityNotAvailableError(String(id))
  return WEIGHTS[id]
}

export const PERSONALITY_IDS: readonly PersonalityId[] = ['neutral', 'cautious', 'bold', 'methodical']
