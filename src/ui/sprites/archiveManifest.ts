// The Null Archive's tile atlas (visual reboot): which 16 × 16 cell of the atlas draws which kind of map tile, prop and
// item. Like the other manifests, the only place that knows the file. It knows nothing about the engine: it maps the
// map's own kinds (CellKind, MarkerKind, item types), imported as types only.
//
// The atlas order matches scripts/sprites/archive/tiles.mjs (TILES); a test checks the two agree.
import atlasUrl from '../../assets/sprites/archive/atlas.png'
import type { CellKind, MarkerKind } from '../mapModel'
import { createSpriteLoader } from './spriteLoader'
import type { SpriteLoader } from './spriteLoader'

export const ARCHIVE_TILE = 16
export const ARCHIVE_ATLAS_COLUMNS = 8
export const ARCHIVE_ATLAS_ROWS = 3

/** Every cell of the atlas, in order. */
export const ARCHIVE_CELLS = [
  'floor', 'floor-cracked', 'floor-debris', 'wall', 'wall-b', 'wall-face', 'wall-face-b', 'shelf',
  'shelf-b', 'shelf-c', 'desk', 'door', 'exit', 'void', 'prop-terminal', 'prop-catalogue',
  'prop-ledger', 'prop-lost-property', 'prop-vault-locked', 'prop-vault-open', 'prop-exit-sign', 'item-record', 'item-clearance-tag',
] as const
export type ArchiveCell = (typeof ARCHIVE_CELLS)[number]

/** Where a cell is in the atlas, in source pixels. */
export function atlasPosition(cell: ArchiveCell): { readonly x: number; readonly y: number } {
  const index = ARCHIVE_CELLS.indexOf(cell)
  return { x: (index % ARCHIVE_ATLAS_COLUMNS) * ARCHIVE_TILE, y: Math.floor(index / ARCHIVE_ATLAS_COLUMNS) * ARCHIVE_TILE }
}

/** A fixed decoration hash of a tile's position: chooses between look-alike variants. Carries no information. */
const variant = (x: number, y: number, n: number) => (((x * 73856093) ^ (y * 19349663)) >>> 0) % n

/**
 * The base tile for a map square. `wallBelowIsOpen` says whether the square below is known and is not wall, so a wall
 * shows its lit face; it is worked out from the same agent view, so it says nothing the view does not.
 */
export function baseCell(kind: CellKind, x: number, y: number, wallBelowIsOpen: boolean): ArchiveCell {
  switch (kind) {
    case 'floor':
    case 'corridorOpen':
      return variant(x, y, 17) === 0 ? 'floor-cracked' : variant(x, y, 17) === 1 ? 'floor-debris' : 'floor'
    case 'wall':
    case 'corridorClosed':
      return wallBelowIsOpen ? (variant(x, y, 3) === 0 ? 'wall-face-b' : 'wall-face') : variant(x, y, 4) === 0 ? 'wall-b' : 'wall'
    case 'shelf':
      return (['shelf', 'shelf-b', 'shelf-c'] as const)[variant(x, y, 3)] ?? 'shelf'
    case 'furniture':
      return 'desk'
    case 'door':
      return 'door'
    case 'exit':
      return 'exit'
  }
}

/** The prop drawn over a base for a marker; none for the agent (the courier is drawn instead). */
export const MARKER_CELL: Readonly<Record<MarkerKind, ArchiveCell | null>> = {
  agent: null,
  terminal: 'prop-terminal',
  catalogue: 'prop-catalogue',
  ledger: 'prop-ledger',
  lostProperty: 'prop-lost-property',
  vaultDoorLocked: 'prop-vault-locked',
  vaultDoorOpen: 'prop-vault-open',
  exit: 'prop-exit-sign',
}

/** The overlay for an item seen on a shelf. */
export const ITEM_CELL: Readonly<Record<'record' | 'clearanceTag', ArchiveCell>> = { record: 'item-record', clearanceTag: 'item-clearance-tag' }

/** The app's one shared loader for the atlas. */
export const archiveLoader: SpriteLoader<'atlas'> = createSpriteLoader({ urls: { atlas: atlasUrl } })
