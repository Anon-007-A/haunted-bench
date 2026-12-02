import type { CSSProperties } from 'react'
import type { AgentLook } from '../../storage/agentProfile'
import { AgentViewGrid } from '../AgentViewGrid'
import type { AgentView, AgentViewCell } from '../agentViewModel'
import type { CellKind } from '../mapModel'
import { CourierSprite } from '../sprites/CourierSprite'
import { BASE_LIGHT, ITEM_CELL, MARKER_CELL, MARKER_LIGHT, archiveLoader, atlasPosition, baseCell, decorCell, hasPipe, shadeOf } from '../sprites/archiveManifest'
import type { ArchiveCell, Neighbours } from '../sprites/archiveManifest'
import type { SpriteLoader } from '../sprites/spriteLoader'
import { useSpriteStatus } from '../sprites/useSpriteStatus'
import './archiveScene.css'

// The Null Archive as the client sees it in the recording: the agent's own view, drawn with the archive tileset.
//
// What it may use, and nothing else: the agent view (buildAgentView: only the agent's logged observations and the tiles
// it saw on earlier turns), the client's own saved appearance (null for a restored run), and the grid's size. Tiles the
// agent sees now show their terrain, props and the items on them; tiles it saw earlier show terrain only, dimmed and
// cold; tiles it never saw are dark. Nothing here reads the world, hidden entities or the agent's memory.
//
// How the scene is composed, all from that view:
//   - each tile's look depends on its kind, its position (a fixed hash picks look-alike variants) and the kinds of the
//     squares beside it that the view knows (walls show their face over open ground, shelving joins into runs, ground
//     beside a wall lies in its shadow);
//   - wear on the floor (papers, stains, cracks, dust) and pipes along the walls are terrain decoration by position:
//     flat, low contrast, never on a square with a prop or an item, and never standing for anything in the simulation;
//   - light: the courier's lantern pools around the observed position and falls off into the dark; props in sight
//     glow (the terminal's screen, the ledger's lamp, the exit sign, the vault's warning lamp), as do the lamps on
//     walls in sight. Tiles in sight are also stepped brighter the nearer they are to the observed position.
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

/** The kinds of the squares around (x, y) that the view knows (seen now or before); null for the rest. */
function neighboursOf(view: AgentView, x: number, y: number): Neighbours {
  const kind = (cx: number, cy: number): CellKind | null =>
    cx < 0 || cy < 0 || cx >= view.width || cy >= view.height ? null : (view.cells[cy * view.width + cx]?.cell?.kind ?? null)
  return { above: kind(x, y - 1), below: kind(x, y + 1), left: kind(x - 1, y), right: kind(x + 1, y) }
}

const cellStyle = (cell: ArchiveCell) => {
  const { x, y } = atlasPosition(cell)
  return { '--atlas-x': x / 16, '--atlas-y': y / 16 } as CSSProperties
}

interface Light {
  readonly key: string
  readonly x: number
  readonly y: number
  readonly tone: string
}

/** What to draw for one square: its base, its layers and any light it gives off (only when in sight). */
function composeCell(entry: AgentViewCell, view: AgentView) {
  const { x, y, sight, cell } = entry
  if (sight === 'unseen' || !cell) return null
  const around = neighboursOf(view, x, y)
  const base = baseCell(cell.kind, x, y, around)
  const visible = sight === 'visible'
  const prop = visible && cell.marker ? MARKER_CELL[cell.marker] : null
  const item = visible && cell.slot?.item ? ITEM_CELL[cell.slot.item.type] : null
  const decor = !cell.slot && (!cell.marker || cell.marker === 'agent') ? decorCell(cell.kind, x, y) : null
  const pipe = hasPipe(base, y)
  const light = visible ? ((cell.marker ? MARKER_LIGHT[cell.marker] : undefined) ?? BASE_LIGHT[base]) : undefined
  return { base, prop, item, decor, pipe, light, shade: shadeOf(cell.kind, around) }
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
    >
      {parts.decor && <span className="scene__layer" style={cellStyle(parts.decor)} data-layer={parts.decor} />}
      {parts.pipe && <span className="scene__layer" style={cellStyle('decor-pipe')} data-layer="decor-pipe" />}
      {parts.prop && <span className="scene__layer" style={cellStyle(parts.prop)} data-layer={parts.prop} />}
      {parts.item && <span className="scene__layer" style={cellStyle(parts.item)} data-layer={parts.item} />}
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
  const position = view.position
  const style = {
    '--scene-cols': view.width,
    '--scene-rows': view.height,
    '--redactor-level': Math.min(redactor.level, 8) / 8,
    ...(position ? { '--agent-x': position.x, '--agent-y': position.y } : {}),
    ...(ready ? { '--atlas-url': `url("${loader.urlOf('atlas')}")` } : {}),
  } as CSSProperties
  const lights: Light[] = []
  if (ready) {
    for (const entry of view.cells) {
      const light = composeCell(entry, view)?.light
      if (light) lights.push({ key: entry.key, x: entry.x, y: entry.y, tone: light })
    }
  }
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
      <span className="scene__mood" aria-hidden="true" />
      {redactor.active && <span className="scene__interference" aria-hidden="true" />}
      {position && (
        <span className="scene__courier" aria-hidden="true" data-testid="recording-courier" data-x={position.x} data-y={position.y}>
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
