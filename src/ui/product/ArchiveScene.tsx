import type { CSSProperties } from 'react'
import apparitionUrl from '../../assets/sprites/hq/apparition.png'
import type { AgentLook } from '../../storage/agentProfile'
import { AgentViewGrid } from '../AgentViewGrid'
import type { AgentView, AgentViewCell } from '../agentViewModel'
import type { CellKind } from '../mapModel'
import { CourierSprite } from '../sprites/CourierSprite'
import { BASE_LIGHT, ITEM_CELL, MARKER_CELL, MARKER_LIGHT, archiveLoader, atlasPosition, baseCell, decorCell, hasPipe, shadeOf } from '../sprites/archiveManifest'
import type { ArchiveCell, Neighbours } from '../sprites/archiveManifest'
import type { SpriteLoader } from '../sprites/spriteLoader'
import { useSpriteStatus } from '../sprites/useSpriteStatus'
import { ROOM_TITLES, themeAt, zoneOf } from './archiveRooms'
import './archiveScene.css'

// The Null Archive as the client sees it in the recording: the agent's own view, drawn with the archive tileset, seen
// through a game camera that follows the courier from room to room.
//
// What it may use, and nothing else: the agent view (buildAgentView: only the agent's logged observations and the tiles
// it saw on earlier turns), the mission's map geometry (archiveRooms.ts: walls and named rooms, the same in every test),
// the client's own saved appearance (null for a restored run) and the grid's size. Tiles the agent sees now show their
// terrain, props and the items on them; tiles it saw earlier show terrain only, dimmed and cold; tiles it never saw
// are dark. Nothing here reads the world, hidden entities or the agent's memory.
//
// The camera: the scene is a window about 12 × 8 tiles onto the 20 × 14 archive. It centres on the observed position
// (held inside the archive's edges) and eases after the courier, so walking through a doorway carries the view out of
// one room and into the next. Each room has its own floor, walls, wear and light (archiveRooms.ts, the manifest), and
// the scene's ambient light follows the room the agent is in.
//
// The apparition (presentation only): on a turn whose feed has a Redactor line, a figure is glimpsed somewhere the
// agent can see, away from it, preferably just behind a shelf. Where it stands is picked from the view and the turn
// alone; it says nothing about where, or whether, anything changed. It is not an enemy and does nothing.
//
// All or nothing: until the atlas is ready, or if it fails, the existing CSS tiles are drawn instead (AgentViewGrid).

/** One tile of the archive on desktop (16 × 16 art at 5×), and the world it makes. Smaller screens use smaller tiles. */
export const SCENE_TILE = 80
export const SCENE_COLUMNS = 48
export const SCENE_ROWS = 32
export const SCENE_WIDTH = SCENE_TILE * SCENE_COLUMNS // 3840
export const SCENE_HEIGHT = SCENE_TILE * SCENE_ROWS // 2560
/** The camera's window on desktop, in tiles: 960 × 640, well under the world. */
export const VIEW_COLUMNS = 12
export const VIEW_ROWS = 8

export type LightBand = 'near' | 'mid' | 'far'

/** How brightly the lantern lights a tile in sight, by its distance from the observed position. */
export function lightBand(x: number, y: number, position: AgentView['position']): LightBand {
  if (!position) return 'far'
  const d = Math.max(Math.abs(x - position.x), Math.abs(y - position.y))
  return d <= 1 ? 'near' : d <= 3 ? 'mid' : 'far'
}

/** The kinds of the squares around (x, y) that the view knows (seen now or before); null for the rest. */
function neighboursOf(view: AgentView, x: number, y: number): Neighbours {
  const kind = (cx: number, cy: number): CellKind | null =>
    cx < 0 || cy < 0 || cx >= view.width || cy >= view.height ? null : (view.cells[cy * view.width + cx]?.cell?.kind ?? null)
  return { above: kind(x, y - 1), below: kind(x, y + 1), left: kind(x - 1, y), right: kind(x + 1, y) }
}

/**
 * Where the apparition is glimpsed on a Redactor turn: a walked-on square in sight, at least three squares from the
 * agent, preferring one just north of a shelf (so the shelf stands in front of it), then the farthest; among the best
 * few, the turn picks one. Null when nothing in sight is far enough. From the view alone.
 */
export function apparitionSpot(view: AgentView): { readonly x: number; readonly y: number } | null {
  const at = view.position
  if (!at) return null
  const spots = view.cells
    .filter((c) => c.sight === 'visible' && c.cell && (c.cell.kind === 'floor' || c.cell.kind === 'corridorOpen') && !c.cell.marker && !c.cell.slot)
    .map((c) => {
      const d = Math.max(Math.abs(c.x - at.x), Math.abs(c.y - at.y))
      const behindShelf = view.cells[(c.y + 1) * view.width + c.x]?.cell?.kind === 'shelf'
      return { x: c.x, y: c.y, d, score: d + (behindShelf ? 4 : 0) }
    })
    .filter((s) => s.d >= 3)
    .sort((a, b) => b.score - a.score || a.y - b.y || a.x - b.x)
    .slice(0, 3)
  return spots[view.turn % Math.max(1, spots.length)] ?? null
}

const cellStyle = (cell: ArchiveCell) => {
  const { x, y } = atlasPosition(cell)
  return { '--atlas-x': x / 16, '--atlas-y': y / 16 } as CSSProperties
}

/** What to draw for one square: its base, its layers and any light it gives off (only when in sight). */
function composeCell(entry: AgentViewCell, view: AgentView) {
  const { x, y, sight, cell } = entry
  if (sight === 'unseen' || !cell) return null
  const around = neighboursOf(view, x, y)
  const theme = themeAt(x, y)
  const base = baseCell(cell.kind, x, y, around, theme, themeAt(x, y + 1))
  const visible = sight === 'visible'
  const prop = visible && cell.marker ? MARKER_CELL[cell.marker] : null
  const item = visible && cell.slot?.item ? ITEM_CELL[cell.slot.item.type] : null
  const decor = !cell.slot && (!cell.marker || cell.marker === 'agent') ? decorCell(cell.kind, x, y, around, theme) : null
  const pipe = hasPipe(base, y)
  const light = visible ? ((cell.marker ? MARKER_LIGHT[cell.marker] : undefined) ?? BASE_LIGHT[base]) : undefined
  return { base, prop, item, decor, pipe, light, theme, shade: shadeOf(cell.kind, around) }
}

function SceneCell({ entry, view }: { readonly entry: AgentViewCell; readonly view: AgentView }) {
  const { x, y, sight, cell } = entry
  const parts = composeCell(entry, view)
  if (!parts || !cell) {
    return <div className="scene__tile scene__tile--unseen" style={cellStyle('void')} data-x={x} data-y={y} data-sight="unseen" />
  }
  const band = sight === 'visible' ? lightBand(x, y, view.position) : null
  return (
    <div
      className={`scene__tile scene__tile--${sight}${band ? ` scene__tile--${band}` : ''}`}
      style={cellStyle(parts.base)}
      title={cell.description}
      data-x={x}
      data-y={y}
      data-kind={cell.kind}
      data-sight={sight}
      data-light={band ?? undefined}
      data-marker={sight === 'visible' ? (cell.marker ?? undefined) : undefined}
      data-shade={parts.shade || undefined}
      data-room={parts.theme ?? undefined}
    >
      {parts.decor && <span className="scene__layer" style={cellStyle(parts.decor)} data-layer={parts.decor} />}
      {parts.pipe && <span className="scene__layer" style={cellStyle('decor-pipe')} data-layer="decor-pipe" />}
      {parts.prop && <span className="scene__layer" style={cellStyle(parts.prop)} data-layer={parts.prop} />}
      {parts.item && <span className="scene__layer" style={cellStyle(parts.item)} data-layer={parts.item} />}
      {sight === 'visible' && cell.marker === 'agent' && <span className="scene__agent-dot" aria-hidden="true" />}
    </div>
  )
}

/** A short card over the scene: the room just entered, an item just taken, the way out. */
export interface SceneCaption {
  readonly kind: 'room' | 'taken' | 'escaped'
  readonly title: string
  readonly line: string
}

interface ArchiveSceneProps {
  readonly view: AgentView
  /** The client's saved appearance; null when unknown (a restored run): the neutral courier. */
  readonly look: AgentLook | null
  /**
   * The Redactor's mood, from the client's own feed (missionFeed): `active` when this turn's feed has a Redactor line,
   * `level` its changes so far. Scene-wide (and the apparition, placed from the view alone): no tile is ever marked.
   */
  readonly redactor?: { readonly active: boolean; readonly level: number }
  /** A card to show over the scene this turn, worked out by the recording from the view and the feed. */
  readonly caption?: SceneCaption | null
  /** The loader for the atlas. Defaults to the shared one (tests pass their own). */
  readonly loader?: SpriteLoader<'atlas'>
}

export function ArchiveScene({ view, look, redactor = { active: false, level: 0 }, caption = null, loader = archiveLoader }: ArchiveSceneProps) {
  const atlas = useSpriteStatus<'atlas'>('atlas', loader)
  const ready = atlas === 'ready'
  const position = view.position
  const zone = position ? zoneOf(position.x, position.y) : null
  const style = {
    '--scene-cols': view.width,
    '--scene-rows': view.height,
    '--view-cols': VIEW_COLUMNS,
    '--view-rows': VIEW_ROWS,
    '--redactor-level': Math.min(redactor.level, 8) / 8,
    '--apparition': `url("${apparitionUrl}")`,
    ...(position ? { '--agent-x': position.x, '--agent-y': position.y, '--cam-x': position.x, '--cam-y': position.y } : {}),
    ...(ready ? { '--atlas-url': `url("${loader.urlOf('atlas')}")` } : {}),
  } as CSSProperties
  const lights: { key: string; x: number; y: number; tone: string }[] = []
  if (ready) {
    for (const entry of view.cells) {
      const light = composeCell(entry, view)?.light
      if (light) lights.push({ key: entry.key, x: entry.x, y: entry.y, tone: light })
    }
  }
  const spot = ready && redactor.active ? apparitionSpot(view) : null
  return (
    <div
      className={`scene${ready ? '' : ' scene--fallback'}${redactor.active ? ' scene--redactor' : ''}`}
      style={style}
      role="group"
      aria-label={`The archive as the agent saw it at the start of turn ${view.turn}: ${view.visibleCount} tiles in sight, ${view.rememberedCount} seen earlier${zone ? `, in ${ROOM_TITLES[zone].title}` : ''}`}
      data-testid="recording-map"
      data-atlas={ready ? 'ready' : 'fallback'}
      data-visible={view.visibleCount}
      data-remembered={view.rememberedCount}
      data-redactor={redactor.active ? 'active' : undefined}
      data-zone={zone ?? undefined}
    >
      <div className="scene__world" data-testid="scene-world">
        {ready ? (
          <div className="scene__grid">
            {view.cells.map((entry) => (
              <SceneCell key={entry.key} entry={entry} view={view} />
            ))}
          </div>
        ) : (
          <AgentViewGrid view={view} />
        )}
        {ready && (
          <div className="scene__lights" aria-hidden="true">
            {lights.map((light) => (
              <span key={light.key} className={`scene__glow scene__glow--${light.tone}`} style={{ '--lx': light.x, '--ly': light.y } as CSSProperties} />
            ))}
          </div>
        )}
        {ready && position && <span className="scene__lantern" aria-hidden="true" />}
        {ready && position && <span className="scene__motes" aria-hidden="true" />}
        <span className="scene__dark" aria-hidden="true" />
        {spot && (
          <span key={view.turn} className="scene__apparition" style={{ '--sx': spot.x, '--sy': spot.y } as CSSProperties} aria-hidden="true" data-testid="apparition" data-x={spot.x} data-y={spot.y} />
        )}
        {position && (
          <span className="scene__courier" aria-hidden="true" data-testid="recording-courier" data-x={position.x} data-y={position.y}>
            <span className="scene__courier-large">
              <CourierSprite look={look} scale={2} />
            </span>
            <span className="scene__courier-small">
              <CourierSprite look={look} scale={1} />
            </span>
          </span>
        )}
      </div>
      <span className="scene__ambient" aria-hidden="true" />
      <span className="scene__mood" aria-hidden="true" />
      {redactor.active && <span className="scene__interference" aria-hidden="true" />}
      {caption && (
        <div key={`${caption.kind}-${caption.title}`} className={`scene__caption scene__caption--${caption.kind}`} data-testid="scene-caption" data-caption={caption.kind}>
          <p className="scene__caption-title">{caption.title}</p>
          <p className="scene__caption-line">{caption.line}</p>
        </div>
      )}
    </div>
  )
}

/**
 * The field map: the whole archive at a glance, from the same agent view: tiles in sight, tiles seen earlier, tiles
 * never seen, and where the agent stands. Nothing else.
 */
export function SceneMinimap({ view }: { readonly view: AgentView }) {
  const style = { '--scene-cols': view.width, '--scene-rows': view.height } as CSSProperties
  const agent = view.position ? `${view.position.x},${view.position.y}` : null
  return (
    <div className="minimap" style={style} role="img" aria-label={`Field map: ${view.visibleCount} tiles in sight, ${view.rememberedCount} seen earlier`} data-testid="minimap">
      {view.cells.map((entry) => {
        const solid = entry.cell && (entry.cell.kind === 'wall' || entry.cell.kind === 'corridorClosed')
        const here = agent === entry.key
        return <span key={entry.key} className={`minimap__cell minimap__cell--${entry.sight}${solid ? ' minimap__cell--solid' : ''}${here ? ' minimap__cell--agent' : ''}`} data-sight={entry.sight} />
      })}
    </div>
  )
}
