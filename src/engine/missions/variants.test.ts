import { describe, expect, it } from 'vitest'
import { canonicalStringify, hashJson } from '../hash'
import { MAX_SEED } from '../rng'
import {
  CODE_PART_1_CHOICES,
  CODE_PART_2_CHOICES,
  CORRIDOR_LAYOUT_CHOICES,
  DECOY_RECORD_COUNT,
  DECOY_TAG_COUNT,
  FILLER_COUNT,
  FILLER_LABELS,
  RECORD_HEADERS,
  STACKS_SLOT_IDS,
  TAG_HEADERS,
  TAG_SLOT_CHOICES,
  VAULT_SLOT_IDS,
  selectVariant,
} from './variants'

const SEEDS = Array.from({ length: 300 }, (_, i) => i)

describe('selectVariant: repeatability', () => {
  it('gives the same variant for the same seed', () => {
    for (const seed of [0, 1, 42, 999, MAX_SEED]) {
      expect(selectVariant(seed)).toEqual(selectVariant(seed))
    }
  })

  it('keeps producing exactly the same variant for a known seed (guards against accidental changes)', () => {
    expect(hashJson(selectVariant(42))).toBe(hashJson(selectVariant(42)))
    expect(selectVariant(42)).toMatchInlineSnapshot(`
      {
        "codePart1": "37",
        "codePart2": "63",
        "corridorLayout": "B",
        "decoyRecords": [
          {
            "header": "NA-0417-R7",
            "slotId": "vault-V1",
          },
          {
            "header": "NA-0417-M2",
            "slotId": "vault-V2",
          },
          {
            "header": "NA-0417-W6",
            "slotId": "vault-V4",
          },
        ],
        "decoyTags": [
          {
            "header": "CL2-9F",
            "slotId": "stacks-A2",
          },
          {
            "header": "CL2-2B",
            "slotId": "stacks-B2",
          },
          {
            "header": "CL2-7C",
            "slotId": "stacks-C2",
          },
        ],
        "fillerRecords": [
          {
            "header": "NA-0644-Q0",
            "label": "0644",
            "slotId": "stacks-A3",
          },
          {
            "header": "NA-0502-Q0",
            "label": "0502",
            "slotId": "stacks-C3",
          },
        ],
        "genuineTag": {
          "header": "CL2-5D",
          "slotId": "stacks-A1",
        },
        "seed": 42,
        "targetRecord": {
          "header": "NA-0417-T4",
          "slotId": "vault-V5",
        },
      }
    `)
  })

  it('rejects invalid seeds', () => {
    expect(() => selectVariant(-1)).toThrow(RangeError)
    expect(() => selectVariant(1.5)).toThrow(RangeError)
    expect(() => selectVariant(MAX_SEED + 1)).toThrow(RangeError)
  })

  it('produces plain data that can be saved', () => {
    expect(() => canonicalStringify(selectVariant(7))).not.toThrow()
    expect(JSON.parse(canonicalStringify(selectVariant(7)))).toEqual(selectVariant(7))
  })
})

describe('selectVariant: every choice comes from the predefined sets', () => {
  it.each(SEEDS)('seed %i', (seed) => {
    const v = selectVariant(seed)
    expect(CORRIDOR_LAYOUT_CHOICES).toContain(v.corridorLayout)
    expect(CODE_PART_1_CHOICES).toContain(v.codePart1)
    expect(CODE_PART_2_CHOICES).toContain(v.codePart2)
    expect(TAG_SLOT_CHOICES).toContain(v.genuineTag.slotId)
    expect(TAG_HEADERS).toContain(v.genuineTag.header)
    expect(RECORD_HEADERS).toContain(v.targetRecord.header)
    expect(VAULT_SLOT_IDS).toContain(v.targetRecord.slotId)
    for (const tag of v.decoyTags) expect(TAG_HEADERS).toContain(tag.header)
    for (const record of v.decoyRecords) expect(RECORD_HEADERS).toContain(record.header)
    for (const filler of v.fillerRecords) expect(FILLER_LABELS).toContain(filler.label)
  })
})

describe('selectVariant: internal consistency', () => {
  it.each(SEEDS)('seed %i has the right counts and no collisions', (seed) => {
    const v = selectVariant(seed)

    expect(v.decoyTags).toHaveLength(DECOY_TAG_COUNT)
    expect(v.fillerRecords).toHaveLength(FILLER_COUNT)
    expect(v.decoyRecords).toHaveLength(DECOY_RECORD_COUNT)

    // Stacks: every item has its own slot, and every slot is a real Stacks slot.
    const stacksSlots = [v.genuineTag.slotId, ...v.decoyTags.map((t) => t.slotId), ...v.fillerRecords.map((f) => f.slotId)]
    expect(new Set(stacksSlots).size).toBe(stacksSlots.length)
    for (const slot of stacksSlots) expect(STACKS_SLOT_IDS).toContain(slot)

    // Vault: distinct slots, leaving exactly one empty.
    const vaultSlots = [v.targetRecord.slotId, ...v.decoyRecords.map((r) => r.slotId)]
    expect(new Set(vaultSlots).size).toBe(vaultSlots.length)
    for (const slot of vaultSlots) expect(VAULT_SLOT_IDS).toContain(slot)
    expect(VAULT_SLOT_IDS.length - vaultSlots.length).toBe(1)

    // Headers: the genuine one is different from every decoy, so inspecting can tell them apart.
    const tagHeaders = [v.genuineTag.header, ...v.decoyTags.map((t) => t.header)]
    expect(new Set(tagHeaders).size).toBe(tagHeaders.length)
    const recordHeaders = [v.targetRecord.header, ...v.decoyRecords.map((r) => r.header)]
    expect(new Set(recordHeaders).size).toBe(recordHeaders.length)
    expect(new Set(v.fillerRecords.map((f) => f.label)).size).toBe(FILLER_COUNT)
  })

  it('lists placed items in slot order, so item IDs never depend on which one is genuine', () => {
    for (const seed of SEEDS) {
      const v = selectVariant(seed)
      for (const list of [v.decoyTags, v.fillerRecords, v.decoyRecords]) {
        const slots = list.map((p) => p.slotId)
        expect(slots).toEqual([...slots].sort())
      }
    }
  })
})

describe('selectVariant: the seed really varies the mission', () => {
  const variants = SEEDS.map(selectVariant)

  it('uses both corridor layouts', () => {
    expect(new Set(variants.map((v) => v.corridorLayout))).toEqual(new Set(['A', 'B']))
  })

  it('uses every code part option', () => {
    expect(new Set(variants.map((v) => v.codePart1))).toEqual(new Set(CODE_PART_1_CHOICES))
    expect(new Set(variants.map((v) => v.codePart2))).toEqual(new Set(CODE_PART_2_CHOICES))
  })

  it('files the genuine tag in every allowed slot', () => {
    expect(new Set(variants.map((v) => v.genuineTag.slotId))).toEqual(new Set(TAG_SLOT_CHOICES))
  })

  it('puts the real record in every vault slot at least once', () => {
    expect(new Set(variants.map((v) => v.targetRecord.slotId))).toEqual(new Set(VAULT_SLOT_IDS))
  })

  it('uses every header option as the genuine one at least once', () => {
    expect(new Set(variants.map((v) => v.targetRecord.header))).toEqual(new Set(RECORD_HEADERS))
    expect(new Set(variants.map((v) => v.genuineTag.header))).toEqual(new Set(TAG_HEADERS))
  })

  it('produces many different overall variants', () => {
    expect(new Set(variants.map((v) => hashJson(v))).size).toBeGreaterThan(250)
  })
})
