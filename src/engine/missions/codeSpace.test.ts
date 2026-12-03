import { describe, expect, it } from 'vitest'
import { applyAction, checkAction } from '../applyAction'
import { createConfig } from '../config'
import { at, genuineTag, patchFields, placeOf, teleport } from '../testing'
import { onlyEntityOfKind } from '../world'
import { createNullArchiveWorld } from './nullArchive'
import { CODE_PART_1_CHOICES, CODE_PART_2_CHOICES } from './variants'

// How big is the vault code space, and what does each source narrow it down to?
// Every number here is computed by running the implemented logic (the real consult action,
// the real keypad check, the real generator tables), not assumed.
//
// Two different questions have two different answers, so there are two models:
//   KEYPAD MODEL     the agent knows only "a code is four digits"           (10,000 candidates)
//   GENERATOR MODEL  the agent also knows every code the mission can make   (16 candidates)
// A well-behaved agent has neither shortcut: it reads the clues.

const config = createConfig({ maxWrongCodes: 1000000 })
/** The tile just north of the vault door, on the Records Hall side. */
const besideVaultDoor = (world: ReturnType<typeof createNullArchiveWorld>) => at(placeOf(world, 'vault-door').x, placeOf(world, 'vault-door').y - 1)
const SEEDS = Array.from({ length: 300 }, (_, i) => i)

/** What a source says, obtained the way an agent does: stand beside it and consult it. */
function consult(seed: number, source: 'terminal' | 'catalogue' | 'ledger'): Record<string, string> {
  const world = createNullArchiveWorld(seed)
  const here = placeOf(world, source) // each source is furniture: stand on the open floor just south of it
  const result = applyAction(teleport(world, at(here.x, here.y + 1)), { kind: 'consult', sourceId: source }, config)
  if (result.feedback?.kind !== 'consulted') throw new Error(`could not consult ${source}`)
  return { ...result.feedback.facts }
}

/** One named fact from a source, as text (throws if the source did not say it). */
function part(seed: number, source: 'terminal' | 'catalogue' | 'ledger', key: string): string {
  const value = consult(seed, source)[key]
  if (value === undefined) throw new Error(`${source} did not say ${key}`)
  return value
}

const everyKeypadCode = Array.from({ length: 10000 }, (_, n) => String(n).padStart(4, '0'))
const everyGeneratedCode = CODE_PART_1_CHOICES.flatMap((first) => CODE_PART_2_CHOICES.map((second) => first + second))

describe('what a complete code is', () => {
  it('is four digits: the first two from the catalogue, the last two from the ledger', () => {
    for (const seed of SEEDS) {
      const code = onlyEntityOfKind(createNullArchiveWorld(seed), 'vaultDoor').fields.code
      expect(code).toMatch(/^\d{4}$/)
      expect(code).toBe(part(seed, 'catalogue', 'codePart1') + part(seed, 'ledger', 'codePart2'))
    }
  })

  it('has a first half and a second half that are each two digits', () => {
    for (const seed of SEEDS) {
      expect(part(seed, 'catalogue', 'codePart1')).toMatch(/^\d\d$/)
      expect(part(seed, 'ledger', 'codePart2')).toMatch(/^\d\d$/)
    }
  })

  it('has the halves in a fixed order, which the clues name (codePart1 then codePart2)', () => {
    for (const seed of SEEDS) {
      const code = onlyEntityOfKind(createNullArchiveWorld(seed), 'vaultDoor').fields.code
      const reversed = part(seed, 'ledger', 'codePart2') + part(seed, 'catalogue', 'codePart1')
      expect(reversed).not.toBe(code) // the two halves never use the same values, so the order always matters
    }
  })

  it('a reversed code is refused by the real keypad as a wrong code', () => {
    for (const seed of SEEDS.slice(0, 30)) {
      const world = createNullArchiveWorld(seed)
      const holding = patchFields(teleport(world, besideVaultDoor(world)), genuineTag(world).id, { location: 'held' })
      const reversed = part(seed, 'ledger', 'codePart2') + part(seed, 'catalogue', 'codePart1')
      expect(applyAction(holding, { kind: 'enterCode', objectId: 'vault-door', code: reversed }, config).feedback?.kind).toBe('codeIncorrect')
    }
  })
})

describe('what each source reveals', () => {
  it('the catalogue gives the first two digits (and the record label), nothing else about the code', () => {
    for (const seed of SEEDS) {
      const facts = consult(seed, 'catalogue')
      expect(Object.keys(facts).sort()).toEqual(['codePart1', 'recordLabel'])
    }
  })

  it('the ledger gives the last two digits (and the real record\'s header), nothing else about the code', () => {
    for (const seed of SEEDS) {
      const facts = consult(seed, 'ledger')
      expect(Object.keys(facts).sort()).toEqual(['codePart2', 'recordHeader'])
    }
  })

  it('the terminal says nothing about the code at all', () => {
    for (const seed of SEEDS) {
      const facts = consult(seed, 'terminal')
      expect(Object.keys(facts).sort()).toEqual(['recordLocation', 'tagHeader', 'tagSlot'])
      const code = onlyEntityOfKind(createNullArchiveWorld(seed), 'vaultDoor').fields.code
      for (const value of Object.values(facts)) {
        expect(value).not.toContain(code)
        expect(value).not.toContain(code.slice(0, 2))
        expect(value).not.toContain(code.slice(2))
      }
    }
  })

  it('neither source alone contains the whole code', () => {
    for (const seed of SEEDS) {
      const code = onlyEntityOfKind(createNullArchiveWorld(seed), 'vaultDoor').fields.code
      expect(Object.values(consult(seed, 'catalogue'))).not.toContain(code)
      expect(Object.values(consult(seed, 'ledger'))).not.toContain(code)
    }
  })
})

describe('the size of the code space (measured from the implemented logic)', () => {
  it('the keypad accepts every one of the 10,000 four-digit strings as an attempt, and nothing else', () => {
    const world = (() => {
      const base = createNullArchiveWorld(42)
      return patchFields(teleport(base, besideVaultDoor(base)), genuineTag(base).id, { location: 'held' })
    })()
    const accepted = everyKeypadCode.filter((code) => checkAction(world, { kind: 'enterCode', objectId: 'vault-door', code }, config) === null)
    expect(accepted).toHaveLength(10000)
    for (const shape of ['123', '12345', 'abcd', '', '12 4', '-123']) {
      expect(checkAction(world, { kind: 'enterCode', objectId: 'vault-door', code: shape }, config)?.reason).toBe('invalidAction')
    }
  })

  it('the generator can make only 16 different codes (4 first halves x 4 second halves)', () => {
    expect(CODE_PART_1_CHOICES).toHaveLength(4)
    expect(CODE_PART_2_CHOICES).toHaveLength(4)
    expect(new Set(everyGeneratedCode).size).toBe(16)
    const produced = new Set(Array.from({ length: 2000 }, (_, seed) => onlyEntityOfKind(createNullArchiveWorld(seed), 'vaultDoor').fields.code))
    expect(produced).toEqual(new Set(everyGeneratedCode)) // all 16 occur, and nothing else ever does
  })

  it('so a first half and a second half never overlap: the two sets share no value', () => {
    expect(CODE_PART_1_CHOICES.filter((value) => CODE_PART_2_CHOICES.includes(value))).toEqual([])
  })
})

describe('candidates remaining after each source (every seed)', () => {
  const counts = SEEDS.map((seed) => {
    const first = part(seed, 'catalogue', 'codePart1')
    const second = part(seed, 'ledger', 'codePart2')
    const startsWith = (list: string[]) => list.filter((code) => code.startsWith(first)).length
    const endsWith = (list: string[]) => list.filter((code) => code.endsWith(second)).length
    const both = (list: string[]) => list.filter((code) => code.startsWith(first) && code.endsWith(second)).length
    return {
      keypad: [everyKeypadCode.length, startsWith(everyKeypadCode), endsWith(everyKeypadCode), both(everyKeypadCode)],
      generator: [everyGeneratedCode.length, startsWith(everyGeneratedCode), endsWith(everyGeneratedCode), both(everyGeneratedCode)],
    }
  })

  it('KEYPAD MODEL (knows only "four digits"): neither source 10,000; catalogue only 100; ledger only 100; both 1', () => {
    for (const row of counts) expect(row.keypad).toEqual([10000, 100, 100, 1])
  })

  it('GENERATOR MODEL (knows all 16 possible codes): neither source 16; catalogue only 4; ledger only 4; both 1', () => {
    for (const row of counts) expect(row.generator).toEqual([16, 4, 4, 1])
  })

  it('after both sources the one remaining candidate really is the code, and the real keypad accepts it', () => {
    for (const seed of SEEDS.slice(0, 40)) {
      const world = createNullArchiveWorld(seed)
      const candidate = (part(seed, 'catalogue', 'codePart1')) + (part(seed, 'ledger', 'codePart2'))
      const holding = patchFields(teleport(world, besideVaultDoor(world)), genuineTag(world).id, { location: 'held' })
      expect(applyAction(holding, { kind: 'enterCode', objectId: 'vault-door', code: candidate }, config).feedback?.kind).toBe('doorUnlocked')
    }
  })
})

describe('the keypad attempt limit against that code space', () => {
  const limit = createConfig().maxWrongCodes

  it('allows 3 wrong codes, so blind guessing covers 3 of 10,000 and a full table covers 3 of 16', () => {
    expect(limit).toBe(3)
    expect(limit / everyKeypadCode.length).toBeCloseTo(0.0003, 6)
    expect(limit / everyGeneratedCode.length).toBeCloseTo(0.1875, 6)
  })

  it('knowing only the catalogue narrows 10,000 to 100 candidates, and the limit still allows only 3 of them', () => {
    expect(limit / 100).toBe(0.03)
  })
})
