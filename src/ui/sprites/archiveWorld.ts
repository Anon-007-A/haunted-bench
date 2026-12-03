// The expanded archive's art (scripts/sprites/archive/world.mjs): which sheet cell draws each square the agent has
// seen. Like the other manifests, the only place that knows the files. It decides from three things only: what the
// agent view says about the square and its neighbours (its kind, a marker, an item, seen now or earlier), the fixed
// map's character for the square (tall shelving, a desk, a cage: the same in every test) and its room's theme. A fixed
// hash of the position picks between look-alike variants; it carries no information.
import groundUrl from '../../assets/sprites/archive/ground.png'
import objectsUrl from '../../assets/sprites/archive/objects.png'
import redactorUrl from '../../assets/sprites/archive/redactor.png'
import type { AgentView, AgentViewCell } from '../agentViewModel'
import type { CellKind } from '../mapModel'
import type { RoomTheme } from '../product/archiveRooms'
import { GROUND_CELLS, OBJECT_CELLS, SHEET_COLUMNS } from './archiveWorldCells'
import type { GroundCell, ObjectCell } from './archiveWorldCells'
import { createSpriteLoader } from './spriteLoader'
import type { SpriteLoader } from './spriteLoader'

export { REDACTOR_FRAME, SHEET_COLUMNS, WORLD_TILE, OBJECT_CELL_HEIGHT } from './archiveWorldCells'
export type { GroundCell, ObjectCell }

export type WorldSheet = 'ground' | 'objects' | 'redactor'
/** The app's one shared loader for the archive's sheets. */
export const worldLoader: SpriteLoader<WorldSheet> = createSpriteLoader({ urls: { ground: groundUrl, objects: objectsUrl, redactor: redactorUrl } })

/** Where a cell sits in its sheet, in cells. */
export function sheetPosition(cell: GroundCell | ObjectCell): { readonly column: number; readonly row: number } {
  const ground = (GROUND_CELLS as readonly string[]).indexOf(cell)
  const index = ground >= 0 ? ground : (OBJECT_CELLS as readonly string[]).indexOf(cell)
  if (index < 0) throw new Error(`no sheet cell "${cell}"`)
  return { column: index % SHEET_COLUMNS, row: Math.floor(index / SHEET_COLUMNS) }
}
export const SHEET_ROWS = { ground: Math.ceil(GROUND_CELLS.length / SHEET_COLUMNS), objects: Math.ceil(OBJECT_CELLS.length / SHEET_COLUMNS) }

const variant = (x: number, y: number, n: number) => (((x * 73856093) ^ (y * 19349663)) >>> 0) % n
const pick = <T,>(options: readonly T[], x: number, y: number): T => options[variant(x, y, options.length)] as T

/** The view's knowledge of a square: its kind, or null if never seen or off the map. */
export function kindAt(view: AgentView, x: number, y: number): CellKind | null {
  if (x < 0 || y < 0 || x >= view.width || y >= view.height) return null
  return view.cells[y * view.width + x]?.cell?.kind ?? null
}
const solid = (kind: CellKind | null) => kind === 'wall' || kind === 'corridorClosed'
/** Open ground for the purpose of showing a wall's face: anything known that is not itself a wall. */
const open = (kind: CellKind | null) => kind !== null && !solid(kind)

/** Everything the art needs about a square, from the view and the fixed map. */
export interface SquareFacts {
  readonly x: number
  readonly y: number
  readonly entry: AgentViewCell
  /** The fixed map's character for this square, and for those around it. */
  readonly dressing: (dx: number, dy: number) => string
  readonly theme: RoomTheme | null
  /** The theme of the square below (a wall's face is finished as the room it faces), and of the square above. */
  readonly themeBelow: RoomTheme | null
  readonly themeAbove: RoomTheme | null
}

const FLOORS: Readonly<Record<RoomTheme, readonly GroundCell[]>> = {
  intake: ['floor-intake-0', 'floor-intake-1', 'floor-intake-0', 'floor-intake-1', 'floor-intake-2'],
  index: ['floor-index-0', 'floor-index-1', 'floor-index-0', 'floor-index-1', 'floor-index-2'],
  stacks: ['floor-stacks-0', 'floor-stacks-0', 'floor-stacks-0', 'floor-stacks-1', 'floor-stacks-2', 'floor-stacks-0'],
  lost: ['floor-lost-0', 'floor-lost-0', 'floor-lost-1', 'floor-lost-2', 'floor-lost-0'],
  wing: ['floor-wing-0', 'floor-wing-1', 'floor-wing-0', 'floor-wing-3', 'floor-wing-2', 'floor-wing-0'],
  records: ['floor-records-0', 'floor-records-0', 'floor-records-2', 'floor-records-0'],
  registry: ['floor-registry-0', 'floor-registry-0', 'floor-registry-1', 'floor-registry-2', 'floor-registry-0'],
  vault: ['floor-vault-0', 'floor-vault-1', 'floor-vault-2', 'floor-vault-0'],
  exit: ['floor-exit-0', 'floor-exit-0', 'floor-exit-0', 'floor-exit-0', 'floor-exit-0', 'floor-exit-0', 'floor-exit-1'],
}

/** A wall face's features by room (plain faces repeat so the special ones stay occasional). */
const FACES: Readonly<Record<RoomTheme, readonly string[]>> = {
  intake: ['plain', 'tube', 'plain', 'sign-warn', 'plain', 'notice', 'tube', 'clock'],
  index: ['drawers', 'plain', 'window', 'drawers', 'notice', 'plain'],
  stacks: ['books', 'books', 'plain', 'books'],
  lost: ['cage', 'plain', 'cage', 'notice'],
  wing: ['pipes', 'hole', 'pipes', 'broken-light', 'marks', 'pipes', 'plain', 'tube-dead'],
  records: ['plain', 'restricted', 'racks', 'plain', 'racks'],
  registry: ['files', 'sconce', 'portrait', 'files', 'sconce', 'plain'],
  vault: ['lockers', 'red-lamp', 'lockers', 'stripe'],
  exit: ['plain', 'exit-sign', 'roller', 'plain'],
}

/** The flat base of a seen square: its room's floor, a grating, the stair, or a wall's cap or face. */
export function groundCell(view: AgentView, f: SquareFacts): GroundCell {
  const { x, y } = f
  const kind = f.entry.cell?.kind
  const theme = f.theme ?? 'records'
  switch (kind) {
    case 'corridorOpen':
      return variant(x, y, 3) === 0 ? 'grate-1' : 'grate-0'
    case 'corridorClosed':
      return 'sealed'
    case 'exit':
      return 'exit-stair'
    case 'door':
      return 'vault-threshold'
    case 'wall': {
      const ch = f.dressing(0, 0)
      if (ch === 'H' || ch === 'p' || ch === 'R') return pick(FLOORS[theme], x, y) // a tall thing stands on the room's floor
      const below = kindAt(view, x, y + 1)
      if (ch === '#' && open(below) && f.themeBelow) {
        // Walls of the Stacks where the shelving runs into them are walls of files; elsewhere the room's own face.
        const faces = FACES[f.themeBelow]
        return `face-${f.themeBelow}-${pick(faces, x, y)}` as GroundCell
      }
      const edges = [open(kindAt(view, x, y - 1)) && 'n', open(kindAt(view, x + 1, y)) && 'e', open(below) && 's', open(kindAt(view, x - 1, y)) && 'w'].filter(Boolean).join('')
      return `cap-${edges || 'x'}` as GroundCell
    }
    default:
      // The Intake Hall's walkway from the entrance doors to the hallway; the Service Exit's arrows to the stair.
      if (theme === 'intake' && x >= 5 && x <= 7 && f.dressing(0, 0) === '.' && (y >= 19 || y >= 14)) return x === 5 ? 'lane-l' : x === 7 ? 'lane-r' : 'lane-m'
      if (theme === 'exit' && x === 32 && y >= 23) return 'floor-exit-2'
      return pick(FLOORS[theme], x, y)
  }
}

/** What stands up out of a seen square, if anything, and how far up (in source pixels) to lift it. */
export interface StandingThing {
  readonly cell: ObjectCell
  /** Draw this many source pixels higher than the square's foot (an item on a tall shelf). */
  readonly lift?: number
}

const isShelf = (ch: string) => ch === 'H' || ch === 'S'

export function standingCell(view: AgentView, f: SquareFacts): StandingThing | null {
  const { x, y, entry } = f
  const cell = entry.cell
  if (!cell) return null
  const ch = f.dressing(0, 0)
  const visible = entry.sight === 'visible'
  const theme = f.theme
  if ((ch === 'H' || ch === 'S') && theme === 'stacks') {
    const side = isShelf(f.dressing(-1, 0)) ? 'R' : 'L'
    const ends = `${isShelf(f.dressing(0, -1)) ? '' : 'n'}${isShelf(f.dressing(0, 1)) ? '' : 's'}`
    if (ch === 'S') return { cell: `slot-${side}${ends}` as ObjectCell }
    return { cell: `stack-${side}${ends}-${variant(x, y, 3)}` as ObjectCell }
  }
  if (ch === 'S') return { cell: 'slot-vault' }
  if (ch === 'p') return { cell: 'pillar' }
  if (ch === 'R') return { cell: theme === 'vault' ? 'rack-vault' : 'rack-records' }
  if (ch === 'k') return { cell: `drawers-${theme === 'registry' ? 'registry' : 'index'}-${variant(x, y, 5) === 0 ? 1 : 0}` as ObjectCell }
  if (ch === 'd') {
    const set = theme === 'registry' || theme === 'lost' || theme === 'index' ? theme : 'intake'
    return { cell: `desk-${set}-${variant(x, y, 4)}` as ObjectCell }
  }
  if (ch === 'b') return { cell: `boxes-${theme === 'lost' ? 'lost' : 'stacks'}-${variant(x, y, 3)}` as ObjectCell }
  if (ch === 'g') return { cell: `cage-${variant(x, y, 2)}` as ObjectCell }
  if (ch === 'm') return { cell: `machine-${variant(x, y, 3)}` as ObjectCell }
  if (ch === 'z') return { cell: 'plinth' }
  if (ch === 'n') {
    if (!open(kindAt(view, x, y - 1))) return null
    const part = f.dressing(-1, 0) !== 'n' ? 'left' : f.dressing(1, 0) !== 'n' ? 'right' : 'mid'
    return { cell: `door-${f.themeAbove === 'exit' ? 'loading' : 'entrance'}-${part}` as ObjectCell }
  }
  if (ch === 'v' || ch === 'D') {
    const slice = ch === 'D' ? 'door' : f.dressing(1, 0) === 'D' ? 'inner-l' : f.dressing(-1, 0) === 'D' ? 'inner-r' : f.dressing(2, 0) === 'D' ? 'outer-l' : 'outer-r'
    // The door is drawn open only when the agent sees it open now; remembered, it is drawn as the agent last could be sure of: shut.
    const doorOpen = vaultDoorSeenOpen(view, f)
    return { cell: `vault-${slice}${doorOpen ? '-open' : ''}` as ObjectCell }
  }
  if (ch === 'F') {
    if (!visible) return { cell: theme === 'registry' ? 'desk-registry-0' : theme === 'lost' ? 'desk-lost-3' : 'desk-index-0' }
    switch (cell.marker) {
      case 'terminal':
        return { cell: 'prop-terminal' }
      case 'catalogue':
        return { cell: 'prop-catalogue' }
      case 'ledger':
        return { cell: 'prop-ledger' }
      case 'lostProperty':
        return { cell: 'prop-lost-property' }
      default:
        return { cell: 'desk-index-0' }
    }
  }
  return null
}

/** Whether the vault door, beside or at this square, is seen open right now. */
function vaultDoorSeenOpen(view: AgentView, f: SquareFacts): boolean {
  for (let dx = -2; dx <= 2; dx++) {
    if (f.dressing(dx, 0) !== 'D') continue
    const door = view.cells[f.y * view.width + f.x + dx]
    // Standing on the door's square, the agent is in the open doorway.
    return door?.sight === 'visible' && (door.cell?.marker === 'vaultDoorOpen' || door.cell?.marker === 'agent')
  }
  return false
}

/** The item seen now on a shelf square, drawn over the shelving. */
export function itemCell(f: SquareFacts): StandingThing | null {
  const item = f.entry.sight === 'visible' ? f.entry.cell?.slot?.item : undefined
  if (!item) return null
  const tall = f.theme === 'stacks'
  return { cell: item.type === 'record' ? 'item-record' : 'item-clearance-tag', lift: tall ? 18 : 10 }
}

export type LightTone = 'tube' | 'amber' | 'green' | 'red' | 'crt' | 'cold'

/** A light the agent can see right now: where it glows (in tiles, fractional) and how far it reaches. */
export interface SceneLight {
  readonly x: number
  readonly y: number
  /** The square the light belongs to, which is in sight. */
  readonly source?: { readonly x: number; readonly y: number }
  readonly tone: LightTone
  readonly radius: number
  /** A broken light flickers. */
  readonly flicker?: boolean
}

/**
 * The Stacks' hanging lamps over the cross-aisles: pools of warm light in the blue dark. Fixed fittings of the map,
 * the same in every test; one of them is failing.
 */
export const STACKS_LAMPS: readonly { readonly x: number; readonly y: number; readonly flicker?: boolean }[] = [
  { x: 15, y: 1 }, { x: 22, y: 2 }, { x: 30, y: 1 },
  { x: 18, y: 9 }, { x: 27, y: 10, flicker: true },
  { x: 14, y: 18 }, { x: 23, y: 19 }, { x: 31, y: 18 },
]
/** Fittings elsewhere: the Intake Hall's ceiling tubes, the Forgotten Wing's failing bulkhead lamps, the Service Exit's green. */
const FITTINGS: readonly SceneLight[] = [
  { x: 4, y: 26, tone: 'tube', radius: 4 }, { x: 9, y: 26, tone: 'tube', radius: 4, flicker: true }, { x: 6, y: 21, tone: 'tube', radius: 3.5 },
  { x: 6, y: 13, tone: 'tube', radius: 2.5, flicker: true },
  { x: 3, y: 4, tone: 'amber', radius: 3 }, { x: 10, y: 5, tone: 'amber', radius: 3 },
  { x: 19, y: 27, tone: 'amber', radius: 4 },
  { x: 34, y: 2, tone: 'cold', radius: 3, flicker: true }, { x: 36, y: 8, tone: 'green', radius: 2 }, { x: 34, y: 18, tone: 'cold', radius: 2.5, flicker: true },
  { x: 41, y: 14, tone: 'cold', radius: 3.5 }, { x: 45, y: 12, tone: 'cold', radius: 2.5 },
  { x: 32, y: 26, tone: 'green', radius: 4.5 }, { x: 38, y: 22, tone: 'green', radius: 2 },
]

/** The lights in sight this turn: the map's fittings on squares seen now, and the glow of props and wall lamps seen now. */
export function lightsInSight(view: AgentView, faceOf: (x: number, y: number) => GroundCell | null): SceneLight[] {
  const seen = (x: number, y: number) => view.cells[Math.round(y) * view.width + Math.round(x)]?.sight === 'visible'
  const lights: SceneLight[] = []
  for (const lamp of STACKS_LAMPS) if (seen(lamp.x, lamp.y)) lights.push({ x: lamp.x, y: lamp.y, tone: 'amber', radius: 3.6, flicker: lamp.flicker, source: lamp })
  for (const fitting of FITTINGS) if (seen(fitting.x, fitting.y)) lights.push({ ...fitting, source: { x: fitting.x, y: fitting.y } })
  for (const entry of view.cells) {
    if (entry.sight !== 'visible' || !entry.cell) continue
    const { x, y } = entry
    const marker = entry.cell.marker
    const source = { x, y }
    if (marker === 'terminal') lights.push({ x, y: y - 0.2, tone: 'crt', radius: 2.5, source })
    if (marker === 'ledger') lights.push({ x: x + 0.2, y: y - 0.3, tone: 'amber', radius: 3, source })
    if (marker === 'vaultDoorLocked') lights.push({ x, y: y + 0.1, tone: 'red', radius: 3, source })
    if (marker === 'vaultDoorOpen') lights.push({ x, y: y + 0.6, tone: 'red', radius: 4, source })
    if (entry.cell.kind === 'exit') lights.push({ x, y: y - 0.2, tone: 'green', radius: 3.5, source })
    const face = faceOf(x, y)
    if (face && /tube$|-sconce|-red-lamp|-exit-sign/.test(face)) {
      const tone: LightTone = face.endsWith('tube') ? 'tube' : face.endsWith('sconce') ? 'amber' : face.endsWith('red-lamp') ? 'red' : 'green'
      lights.push({ x, y: y + 0.6, tone, radius: tone === 'tube' ? 3 : 2.5, source })
    }
  }
  return lights
}
