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
export const ARCHIVE_ATLAS_ROWS = 6
/** Every cell of the atlas, in order. */
export const ARCHIVE_CELLS = [
  'floor-a00', 'floor-a10', 'floor-a01', 'floor-a11', 'floor-b00', 'floor-b10', 'floor-b01', 'floor-b11',
  'grate', 'grate-b', 'wall', 'wall-b', 'wall-face', 'wall-face-b', 'wall-face-streak', 'wall-face-light',
  'wall-face-lamp', 'wall-face-notice', 'sealed', 'sealed-face', 'shelf-l', 'shelf-m', 'shelf-m-b', 'shelf-r',
  'shelf-s', 'desk', 'door', 'exit', 'void', 'decor-papers', 'decor-stain', 'decor-crack',
  'decor-dust', 'decor-pipe', 'prop-terminal', 'prop-catalogue', 'prop-ledger', 'prop-lost-property', 'prop-vault-locked', 'prop-vault-open',
  'prop-exit-sign', 'item-record', 'item-clearance-tag',
] as const
export type ArchiveCell = (typeof ARCHIVE_CELLS)[number]
/** Where a cell is in the atlas, in source pixels. */
export function atlasPosition(cell: ArchiveCell): { readonly x: number; readonly y: number } {
  const index = ARCHIVE_CELLS.indexOf(cell)
  return { x: (index % ARCHIVE_ATLAS_COLUMNS) * ARCHIVE_TILE, y: Math.floor(index / ARCHIVE_ATLAS_COLUMNS) * ARCHIVE_TILE }
}
/** A fixed decoration hash of a position: chooses between look-alike variants. Carries no information. */
const variant = (x: number, y: number, n: number) => (((x * 73856093) ^ (y * 19349663)) >>> 0) % n
/**
 * The kinds of the four squares around a square, as far as the agent view knows them: null when that square has never
 * been seen (or is off the map). Everything chosen from them is worked out from the same view, so says nothing more.
 */
export interface Neighbours {
  readonly above: CellKind | null
  readonly below: CellKind | null
  readonly left: CellKind | null
  readonly right: CellKind | null
}
export const NO_NEIGHBOURS: Neighbours = { above: null, below: null, left: null, right: null }
const solid = (kind: CellKind | null) => kind === 'wall' || kind === 'corridorClosed'
/** Squares that are walked on: they take the floor's shading and wear. */
export const isGround = (kind: CellKind) => kind === 'floor' || kind === 'corridorOpen' || kind === 'exit' || kind === 'door'
/** The base tile for a map square. A wall shows its south face where the square below is known and open. */
export function baseCell(kind: CellKind, x: number, y: number, around: Neighbours = NO_NEIGHBOURS): ArchiveCell {
  const faceShows = around.below !== null && !solid(around.below)
  switch (kind) {
    case 'floor': {
      // One slab covers 2 × 2 squares; a third of the slabs are the second tone.
      const set = variant(x >> 1, y >> 1, 3) === 0 ? 'b' : 'a'
      return `floor-${set}${x % 2}${y % 2}` as ArchiveCell
    }
    case 'corridorOpen':
      return variant(x, y, 3) === 0 ? 'grate-b' : 'grate'
    case 'wall': {
      if (!faceShows) return variant(x, y, 4) === 0 ? 'wall-b' : 'wall'
      const faces = ['wall-face-light', 'wall-face-notice', 'wall-face-streak', 'wall-face-lamp', 'wall-face', 'wall-face-b', 'wall-face', 'wall-face-b', 'wall-face', 'wall-face-b', 'wall-face', 'wall-face-b'] as const
      return faces[variant(x, y, faces.length)] ?? 'wall-face'
    }
    case 'corridorClosed':
      return faceShows ? 'sealed-face' : 'sealed'
    case 'shelf': {
      const l = around.left === 'shelf'
      const r = around.right === 'shelf'
      return l && r ? (variant(x, y, 2) === 0 ? 'shelf-m-b' : 'shelf-m') : l ? 'shelf-r' : r ? 'shelf-l' : 'shelf-s'
    }
    case 'furniture':
      return 'desk'
    case 'door':
      return 'door'
    case 'exit':
      return 'exit'
  }
}
/** Wear on a plain floor square (papers, a stain, a crack, dust), or none: about one square in four, by position. */
export function decorCell(kind: CellKind, x: number, y: number): ArchiveCell | null {
  if (kind !== 'floor') return null
  return (['decor-papers', 'decor-stain', 'decor-crack', 'decor-dust'] as const)[variant(x + 3, y + 5, 15)] ?? null
}
/** A pipe along some rows of wall faces, so the runs join up across neighbouring faces. */
export function hasPipe(cell: ArchiveCell, y: number): boolean {
  return cell.startsWith('wall-face') && cell !== 'wall-face-light' && cell !== 'wall-face-notice' && variant(0, y, 3) === 0
}
/** The edges of a walked-on square that lie in the shadow of a wall, a bulkhead or shelving beside it. */
export function shadeOf(kind: CellKind, around: Neighbours): string {
  if (!isGround(kind)) return ''
  const casts = (k: CellKind | null) => solid(k) || k === 'shelf' || k === 'furniture'
  return [casts(around.above) && 'n', solid(around.left) && 'w', solid(around.right) && 'e'].filter(Boolean).join(' ')
}
/** A practical light in a base tile (seen now, so lit): the wall's caged lamp and its fluorescent tube. */
export const BASE_LIGHT: Partial<Readonly<Record<ArchiveCell, 'amber' | 'tube'>>> = { 'wall-face-lamp': 'amber', 'wall-face-light': 'tube' }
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
/** The light a seen prop gives off: the terminal's screen, the ledger's lamp, the exit sign, the vault's warning lamp. */
export const MARKER_LIGHT: Partial<Readonly<Record<MarkerKind, 'green' | 'amber' | 'red'>>> = { terminal: 'green', ledger: 'amber', exit: 'green', vaultDoorLocked: 'red' }
/** The overlay for an item seen on a shelf. */
export const ITEM_CELL: Readonly<Record<'record' | 'clearanceTag', ArchiveCell>> = { record: 'item-record', clearanceTag: 'item-clearance-tag' }
/** The app's one shared loader for the atlas. */
export const archiveLoader: SpriteLoader<'atlas'> = createSpriteLoader({ urls: { atlas: atlasUrl } })
