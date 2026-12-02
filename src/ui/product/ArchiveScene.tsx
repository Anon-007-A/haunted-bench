import type { CSSProperties } from 'react'
import type { AgentLook } from '../../storage/agentProfile'
import { AgentViewGrid } from '../AgentViewGrid'
import type { AgentView, AgentViewCell } from '../agentViewModel'
import { CourierSprite } from '../sprites/CourierSprite'
import { ITEM_CELL, MARKER_CELL, archiveLoader, atlasPosition, baseCell } from '../sprites/archiveManifest'
import type { ArchiveCell } from '../sprites/archiveManifest'
import type { SpriteLoader } from '../sprites/spriteLoader'
import { useSpriteStatus } from '../sprites/useSpriteStatus'
import './archiveScene.css'

// The Null Archive as the client sees it in the recording: the agent's own view, drawn with the archive tileset.
//
// What it may use, and nothing else: the agent view (buildAgentView: only the agent's logged observations and the tiles
// it saw on earlier turns), the client's own saved appearance (null for a restored run), and the grid's size. Tiles the
// agent sees now show their terrain, props and the items on them; tiles it saw earlier show terrain only, dimmed; tiles
// it never saw are dark. Nothing here reads the world, hidden entities or the agent's memory.
//
// Light: tiles in sight are lit by the courier's lantern, brighter the nearer they are to where it stands. The distance
// is measured from the observed position, so the light says nothing the view does not.
//
// All or nothing: until the atlas is ready, or if it fails, the existing CSS tiles are drawn instead (AgentViewGrid).

/** The scene's exact size on desktop: 20 × 14 tiles of 48 CSS px. Smaller screens use 32 px and 16 px tiles. */
export const SCENE_TILE = 48
export const SCENE_COLUMNS = 20
export const SCENE_ROWS = 14
export const SCENE_WIDTH = SCENE_TILE * SCENE_COLUMNS // 960
export const SCENE_HEIGHT = SCENE_TILE * SCENE_ROWS // 672

export type LightBand = 'near' | 'mid' | 'far'

/** How brightly the lantern lights a tile in sight, by its distance from the observed position. */
export function lightBand(x: number, y: number, position: AgentView['position']): LightBand {
  if (!position) return 'far'
  const d = Math.max(Math.abs(x - position.x), Math.abs(y - position.y))
  return d <= 1 ? 'near' : d <= 3 ? 'mid' : 'far'
}

/** True when the square below is known (seen now or before) and is not wall: the wall shows its face. */
function openBelow(view: AgentView, x: number, y: number): boolean {
  const below = y + 1 < view.height ? view.cells[(y + 1) * view.width + x]?.cell : null
  return !!below && below.kind !== 'wall' && below.kind !== 'corridorClosed'
}

const cellStyle = (cell: ArchiveCell) => {
  const { x, y } = atlasPosition(cell)
  return { '--atlas-x': x / 16, '--atlas-y': y / 16 } as CSSProperties
}

function SceneCell({ entry, view }: { readonly entry: AgentViewCell; readonly view: AgentView }) {
  const { x, y, sight, cell } = entry
  if (sight === 'unseen' || !cell) {
    return <div className="scene__tile scene__tile--unseen" style={cellStyle('void')} data-x={x} data-y={y} data-sight="unseen" />
  }
  const base = baseCell(cell.kind, x, y, openBelow(view, x, y))
  const light = sight === 'visible' ? lightBand(x, y, view.position) : null
  const prop = sight === 'visible' && cell.marker ? MARKER_CELL[cell.marker] : null
  const item = sight === 'visible' && cell.slot?.item ? ITEM_CELL[cell.slot.item.type] : null
  return (
    <div
      className={`scene__tile scene__tile--${sight}${light ? ` scene__tile--${light}` : ''}`}
      style={cellStyle(base)}
      title={cell.description}
      data-x={x}
      data-y={y}
      data-kind={cell.kind}
      data-sight={sight}
      data-light={light ?? undefined}
      data-marker={sight === 'visible' ? (cell.marker ?? undefined) : undefined}
    >
      {prop && <span className="scene__layer" style={cellStyle(prop)} data-layer={prop} />}
      {item && <span className="scene__layer" style={cellStyle(item)} data-layer={item} />}
      {sight === 'visible' && cell.marker === 'agent' && <span className="scene__agent-dot" aria-hidden="true" />}
    </div>
  )
}

interface ArchiveSceneProps {
  readonly view: AgentView
  /** The client's saved appearance; null when unknown (a restored run): the neutral courier. */
  readonly look: AgentLook | null
  /**
   * The Redactor's mood, from the client's own feed (missionFeed): `active` when this turn's feed has a Redactor line,
   * `level` its changes so far. Scene-wide only: no tile is ever marked, so it never says where anything changed.
   */
  readonly redactor?: { readonly active: boolean; readonly level: number }
  /** The loader for the atlas. Defaults to the shared one (tests pass their own). */
  readonly loader?: SpriteLoader<'atlas'>
}

export function ArchiveScene({ view, look, redactor = { active: false, level: 0 }, loader = archiveLoader }: ArchiveSceneProps) {
  const atlas = useSpriteStatus<'atlas'>('atlas', loader)
  const ready = atlas === 'ready'
  const style = {
    '--scene-cols': view.width,
    '--scene-rows': view.height,
    '--redactor-level': Math.min(redactor.level, 8) / 8,
    ...(ready ? { '--atlas-url': `url("${loader.urlOf('atlas')}")` } : {}),
  } as CSSProperties
  const position = view.position
  const courierStyle = position ? ({ '--agent-x': position.x, '--agent-y': position.y } as CSSProperties) : undefined
  return (
    <div
      className={`scene${ready ? '' : ' scene--fallback'}${redactor.active ? ' scene--redactor' : ''}`}
      style={style}
      role="group"
      aria-label={`The archive as the agent saw it at the start of turn ${view.turn}: ${view.visibleCount} tiles in sight, ${view.rememberedCount} seen earlier`}
      data-testid="recording-map"
      data-atlas={ready ? 'ready' : 'fallback'}
      data-visible={view.visibleCount}
      data-remembered={view.rememberedCount}
      data-redactor={redactor.active ? 'active' : undefined}
    >
      {ready ? (
        <div className="scene__grid">
          {view.cells.map((entry) => (
            <SceneCell key={entry.key} entry={entry} view={view} />
          ))}
        </div>
      ) : (
        <AgentViewGrid view={view} />
      )}
      <span className="scene__mood" aria-hidden="true" />
      {position && (
        <span className="scene__courier" style={courierStyle} aria-hidden="true" data-testid="recording-courier" data-x={position.x} data-y={position.y}>
          <CourierSprite look={look} scale={1} />
        </span>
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
