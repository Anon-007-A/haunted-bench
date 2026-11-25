// Seeded variations of THE NULL ARCHIVE.
//
// Every run uses one seed, and the seed picks one "variant": which corridor layout
// starts active, where the clearance tag is filed, where Record 0417 sits in the
// vault, which decoys fill the other shelves, and what the vault code is.
//
// Rules that keep this fair and reproducible:
//   - Every choice is made from a PREDEFINED list below. Nothing is invented at runtime,
//     so every variant has been designed to be solvable.
//   - Every choice uses its own forked random stream ("layout", "code", "tags",
//     "records"). Changing how one thing is chosen never shifts the others.
//   - The same seed always gives the same variant.

import { createRng } from '../rng'
import type { Seed } from '../types'
import type { CorridorLayoutId } from '../world'

// ---------------------------------------------------------------------------
// The predefined sets
// ---------------------------------------------------------------------------

export const CORRIDOR_LAYOUT_CHOICES: readonly CorridorLayoutId[] = ['A', 'B']

/** The nine shelf slots in the Stacks (three rows of three), sorted. */
export const STACKS_SLOT_IDS: readonly string[] = [
  'stacks-A1', 'stacks-A2', 'stacks-A3',
  'stacks-B1', 'stacks-B2', 'stacks-B3',
  'stacks-C1', 'stacks-C2', 'stacks-C3',
]

/** The five shelf slots inside the Restricted Vault, sorted. */
export const VAULT_SLOT_IDS: readonly string[] = ['vault-V1', 'vault-V2', 'vault-V3', 'vault-V4', 'vault-V5']

/** Where the genuine clearance tag may be filed. */
export const TAG_SLOT_CHOICES: readonly string[] = ['stacks-A1', 'stacks-A3', 'stacks-B2', 'stacks-C1', 'stacks-C3']

/** Headers printed inside clearance tags. One is genuine, three are decoys. */
export const TAG_HEADERS: readonly string[] = ['CL2-4A', 'CL2-7C', 'CL2-9F', 'CL2-2B', 'CL2-5D']

/** Headers printed inside records labelled 0417. One is the real Record 0417. They differ only in the ending. */
export const RECORD_HEADERS: readonly string[] = [
  'NA-0417-K9', 'NA-0417-M2', 'NA-0417-R7', 'NA-0417-T4', 'NA-0417-V1', 'NA-0417-W6',
]

/** Labels for the harmless filler records on the Stacks shelves. */
export const FILLER_LABELS: readonly string[] = ['0231', '0388', '0502', '0644']

export const CODE_PART_1_CHOICES: readonly string[] = ['37', '58', '72', '14']
export const CODE_PART_2_CHOICES: readonly string[] = ['09', '46', '81', '63']

/** How many decoys and fillers each variant contains. */
export const DECOY_TAG_COUNT = 3
export const FILLER_COUNT = 2
export const DECOY_RECORD_COUNT = 3

// ---------------------------------------------------------------------------
// The variant
// ---------------------------------------------------------------------------

export interface PlacedItem {
  readonly slotId: string
  readonly header: string
}

export interface PlacedFiller extends PlacedItem {
  readonly label: string
}

/** One concrete, fully decided version of the mission. Plain data. */
export interface MissionVariant {
  readonly seed: Seed
  /** Which corridor layout is active at the start of the run. */
  readonly corridorLayout: CorridorLayoutId
  readonly codePart1: string
  readonly codePart2: string
  readonly genuineTag: PlacedItem
  readonly decoyTags: readonly PlacedItem[]
  readonly fillerRecords: readonly PlacedFiller[]
  readonly targetRecord: PlacedItem
  readonly decoyRecords: readonly PlacedItem[]
}

function item<T>(items: readonly T[], index: number): T {
  if (index < 0 || index >= items.length) {
    throw new RangeError(`Variant data is too small: wanted item ${index} of ${items.length}`)
  }
  return items[index] as T
}

function bySlotId<T extends { readonly slotId: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.slotId < b.slotId ? -1 : a.slotId > b.slotId ? 1 : 0))
}

/** Turns a seed into a variant. Pure: the same seed always returns the same variant. */
export function selectVariant(seed: Seed): MissionVariant {
  const root = createRng(seed) // also validates the seed

  const corridorLayout = root.fork('layout').pick(CORRIDOR_LAYOUT_CHOICES)

  const codeRng = root.fork('code')
  const codePart1 = codeRng.pick(CODE_PART_1_CHOICES)
  const codePart2 = codeRng.pick(CODE_PART_2_CHOICES)

  // The Stacks: one genuine tag, decoy tags, and a couple of filler records.
  const tagRng = root.fork('tags')
  const genuineSlot = tagRng.pick(TAG_SLOT_CHOICES)
  const genuineHeader = tagRng.pick(TAG_HEADERS)
  const decoyHeaders = tagRng.shuffle(TAG_HEADERS.filter((header) => header !== genuineHeader))
  const otherSlots = tagRng.shuffle(STACKS_SLOT_IDS.filter((slot) => slot !== genuineSlot))
  const fillerLabels = tagRng.shuffle(FILLER_LABELS)

  const decoyTags = bySlotId(
    Array.from({ length: DECOY_TAG_COUNT }, (_, i) => ({ slotId: item(otherSlots, i), header: item(decoyHeaders, i) })),
  )
  const fillerRecords = bySlotId(
    Array.from({ length: FILLER_COUNT }, (_, i) => {
      const label = item(fillerLabels, i)
      return { slotId: item(otherSlots, DECOY_TAG_COUNT + i), label, header: `NA-${label}-Q0` }
    }),
  )

  // The Vault: the real record among decoys. One slot is left empty so the
  // Redactor always has somewhere to move things.
  const recordRng = root.fork('records')
  const targetSlot = recordRng.pick(VAULT_SLOT_IDS)
  const targetHeader = recordRng.pick(RECORD_HEADERS)
  const decoyRecordHeaders = recordRng.shuffle(RECORD_HEADERS.filter((header) => header !== targetHeader))
  const decoyRecordSlots = recordRng.shuffle(VAULT_SLOT_IDS.filter((slot) => slot !== targetSlot))
  const decoyRecords = bySlotId(
    Array.from({ length: DECOY_RECORD_COUNT }, (_, i) => ({
      slotId: item(decoyRecordSlots, i),
      header: item(decoyRecordHeaders, i),
    })),
  )

  return {
    seed,
    corridorLayout,
    codePart1,
    codePart2,
    genuineTag: { slotId: genuineSlot, header: genuineHeader },
    decoyTags,
    fillerRecords,
    targetRecord: { slotId: targetSlot, header: targetHeader },
    decoyRecords,
  }
}
