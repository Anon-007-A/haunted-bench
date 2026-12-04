import type { CSSProperties, ReactNode } from 'react'
import type { AgentLook } from '../../storage/agentProfile'
import { AgentViewGrid } from '../AgentViewGrid'
import type { AgentView, AgentViewCell } from '../agentViewModel'
import { CourierSprite } from '../sprites/CourierSprite'
import { groundCell, itemCell, kindAt, lightsInSight, sheetPosition, standingCell, worldLoader } from '../sprites/archiveWorld'
import type { GroundCell, ObjectCell, SceneLight, SquareFacts, WorldSheet } from '../sprites/archiveWorld'
import type { SpriteLoader } from '../sprites/spriteLoader'
import { useSpriteStatus } from '../sprites/useSpriteStatus'
import { ENTRANCE, ROOM_TITLES, dressingAt, themeAt, zoneOf } from './archiveRooms'
import type { SceneEffect } from './sceneEffects'
import './archiveScene.css'

// The Null Archive as the client sees it in the recording: the agent's own view, drawn with the archive's art, seen
// through a game camera that follows the courier from room to room.
//
// What it may use, and nothing else: the agent view (buildAgentView: only the agent's logged observations and the
// squares it saw on earlier turns), the agent's previous observed position (to frame the camera ahead of it), the
// mission's fixed map (archiveRooms.ts: walls, rooms and what each square is written as, the same in every test) and
// the client's own saved appearance. Squares the agent sees now show their terrain, props and the items on them;
// squares seen earlier show terrain and furniture only, dimmed and cold; squares never seen are dark. Nothing here reads
// the world, hidden entities or the agent's memory.
//
// Depth: flat things (floors, wall caps and faces) are drawn first; things that stand up (shelving, cabinets, desks,
// cages, machinery, the vault door, props, items, the courier, the Redactor) are sorted by row, so the courier walks
// behind the shelving unit to its south and in front of the one to its north.
//
// Light: a darkness covers the archive, opened by the courier's lantern and by every light the agent can see now (the
// map's fixed fittings, lamps on walls, the terminal's screen). A light is only drawn while its square is in sight.
//
// The camera: a window about 12 × 8 squares onto the 48 × 32 archive. It looks a little ahead of the way the courier
// is walking, frames the vault door when the courier is near it, and is held inside the archive's edges. Only the
// squares near the window are drawn.
//
// The Redactor (presentation only): glimpsed where redactorPresence.ts says, on turns tied to a change it really made,
// on a square the agent can see, away from it. It says nothing about which item, shelf or route changed. It does
// nothing.
//
// All or nothing: until the sheets are ready, or if one fails, the existing CSS tiles are drawn instead (AgentViewGrid).

/** One square on desktop (40 × 40 art at 2×), and the world it makes. Phones use 1×. */
export const SCENE_TILE = 80
export const SCENE_COLUMNS = 48
export const SCENE_ROWS = 32
export const SCENE_WIDTH = SCENE_TILE * SCENE_COLUMNS // 3840
export const SCENE_HEIGHT = SCENE_TILE * SCENE_ROWS // 2560
/** The camera's window on desktop, in squares: 960 × 640, a fraction of the world. */
export const VIEW_COLUMNS = 12
export const VIEW_ROWS = 8
/** Squares drawn beyond the window's edge on each side, so the camera can ease without showing an edge. */
const MARGIN = 3

export type LightBand = 'near' | 'mid' | 'far'

/** How brightly the lantern lights a square in sight, by its distance from the observed position. */
export function lightBand(x: number, y: number, position: AgentView['position']): LightBand {
  if (!position) return 'far'
  const d = Math.max(Math.abs(x - position.x), Math.abs(y - position.y))
  return d <= 1 ? 'near' : d <= 3 ? 'mid' : 'far'
}

type Point = { readonly x: number; readonly y: number }

/**
 * Where the camera centres, in squares: the observed position, a little ahead in the direction of the last step, drawn
 * toward the vault door when the courier is close to it, framing the Redactor with the courier while it is glimpsed,
 * held so the window stays inside the archive.
 */
export function cameraFor(view: AgentView, previous: Point | null, presence: Point | null = null): Point {
  const at = view.position
  const hold = (v: number, size: number, window: number) => Math.min(Math.max(v, (window - 1) / 2), size - 1 - (window - 1) / 2)
  // Before the agent has looked: the entrance doors, where the courier comes in.
  if (!at) return { x: hold(ENTRANCE.x, view.width, VIEW_COLUMNS), y: hold(ENTRANCE.y, view.height, VIEW_ROWS) }
  const lead = previous ? { x: Math.sign(at.x - previous.x) * 1.5, y: Math.sign(at.y - previous.y) * 1 } : { x: 0, y: 0 }
  let x = at.x + lead.x
  let y = at.y + lead.y
  const zone = zoneOf(at.x, at.y)
  // The vault: its door and its shelves in one frame.
  if (zone === 'restrictedVault') { x = (x + 43) / 2; y = Math.max(y, 23) }
  if (zone === 'recordsHall' && at.y >= 14) { x = (x * 2 + 43) / 3; y = (y + 19) / 2 }
  // The Redactor in frame with the courier: halfway between them (both stay well inside the window).
  if (presence) { x = (at.x + presence.x) / 2; y = (at.y + presence.y - 1) / 2 }
  // Whatever the framing, the courier stays well inside the window.
  x = Math.min(Math.max(x, at.x - (VIEW_COLUMNS / 2 - 1.5)), at.x + (VIEW_COLUMNS / 2 - 1.5))
  y = Math.min(Math.max(y, at.y - (VIEW_ROWS / 2 - 1.5)), at.y + (VIEW_ROWS / 2 - 1.5))
  return { x: hold(x, view.width, VIEW_COLUMNS), y: hold(y, view.height, VIEW_ROWS) }
}

/**
 * Where the Redactor is glimpsed on a Redactor turn: a walked-on square in sight, at least three squares from the
 * agent. It prefers the far end of the aisle the agent stands in (the same column or row, nothing solid between in the
 * agent's view), then a square just north of something tall, then the farthest; among the best few, the turn picks
 * one. Null when nothing in sight is far enough. From the view alone.
 */
export function apparitionSpot(view: AgentView, within?: (x: number, y: number) => boolean): Point | null {
  const at = view.position
  if (!at) return null
  const spots = view.cells
    .filter((c) => c.sight === 'visible' && c.cell && (c.cell.kind === 'floor' || c.cell.kind === 'corridorOpen') && !c.cell.marker && !c.cell.slot && c.y >= 2 && (!within || within(c.x, c.y)))
    .map((c) => {
      const d = Math.max(Math.abs(c.x - at.x), Math.abs(c.y - at.y))
      const below = view.cells[(c.y + 1) * view.width + c.x]?.cell?.kind
      const behindSomething = below === 'shelf' || below === 'wall' || below === 'furniture'
      const sameAisle = c.x === at.x || c.y === at.y
      return { x: c.x, y: c.y, d, score: d + (sameAisle ? 6 : 0) + (behindSomething ? 2 : 0) }
    })
    .filter((s) => s.d >= 3)
    .sort((a, b) => b.score - a.score || a.y - b.y || a.x - b.x)
    .slice(0, 3)
  return spots[view.turn % Math.max(1, spots.length)] ?? null
}

const cellVars = (cell: GroundCell | ObjectCell) => {
  const { column, row } = sheetPosition(cell)
  return { '--cx': column, '--cy': row }
}

/** The facts the art reads about one square: the view's entry and the fixed map around it. */
function factsOf(entry: AgentViewCell): SquareFacts {
  const { x, y } = entry
  return { x, y, entry, dressing: (dx, dy) => dressingAt(x + dx, y + dy), theme: themeAt(x, y), themeBelow: themeAt(x, y + 1), themeAbove: themeAt(x, y - 1) }
}

/** Standing things tall enough to hide the courier's feet when it stands just north of them. */
const FRONT = /^(stack-|slot-|pillar|rack-|cage-|machine-|drawers-|boxes-|desk-|prop-|vault-)/

const TALL = new Set(['H', 'S', 'p', 'R', 'g', 'm', 'k'])
/** The edges of a walked-on square in the shadow of a wall or something tall beside it (west or north of it). */
function shadeOf(view: AgentView, f: SquareFacts): string {
  const kind = f.entry.cell?.kind
  if (kind !== 'floor' && kind !== 'corridorOpen' && kind !== 'exit') return ''
  const casts = (dx: number, dy: number) => {
    const k = kindAt(view, f.x + dx, f.y + dy)
    return k === 'wall' || k === 'corridorClosed' || (k !== null && TALL.has(f.dressing(dx, dy)))
  }
  return [casts(0, -1) && 'n', casts(-1, 0) && 'w'].filter(Boolean).join(' ')
}

export type SceneMoment = 'vaultOpening' | 'escaping' | 'lost' | 'director'

/** A short card over the scene: the room just entered, an item just taken, the vault opened, the way out, the end. */
export interface SceneCaption {
  readonly kind: 'room' | 'taken' | 'opened' | 'escaped' | 'lost' | 'director'
  readonly title: string
  readonly line: string
}

interface ArchiveSceneProps {
  readonly view: AgentView
  /** The client's saved appearance; null when unknown (a restored run): the neutral courier. */
  readonly look: AgentLook | null
  /** The observed position on the turn before, for the camera's lead (null on the first turn or when unknown). */
  readonly previous?: Point | null
  /**
   * The Redactor's mood, from the client's own feed (missionFeed): `active` when this turn's feed has a Redactor line,
   * `level` its changes so far. Scene-wide (and the apparition, placed from the view alone): no square is ever marked.
   */
  readonly redactor?: { readonly active: boolean; readonly level: number }
  /** A card to show over the scene this turn, worked out by the recording from the view and the feed. */
  readonly caption?: SceneCaption | null
  /**
   * A moment the scene plays, worked out by the recording from the agent's own views and the sealed ending:
   * the vault door seen opening, the courier climbing out on the last turn of a passed test, or the lantern going out on
   * the last turn of one that did not pass.
   */
  readonly moment?: SceneMoment | null
  /** Where the Redactor is glimpsed this turn (redactorPresence.ts: tied to its logged changes, placed from the view). */
  readonly presence?: { readonly x: number; readonly y: number; readonly phase: 'appear' | 'watch' | 'leave'; readonly since: number } | null
  /** Called with a square when the client clicks one the agent has seen (the inspection card); none: not clickable. */
  readonly onSquare?: (x: number, y: number) => void
  /** The square being inspected, outlined. */
  readonly inspected?: Point | null
  /** Squares the client may choose right now (the shelves an act can be aimed at), marked; keys are "x,y". */
  readonly aims?: ReadonlySet<string> | null
  /** One of the human's acts taking effect, drawn from its logged change (sceneEffects.ts); null for none. */
  readonly effect?: SceneEffect | null
  /** The roaming Redactor (haunt rules): where it drifts now. */
  readonly ghost?: Point | null
  /** Centre the camera here (the Redactor) instead of on the agent. */
  readonly cameraOn?: Point | null
  /** A ring of this many squares around the Redactor: how far its next act reaches. */
  readonly reach?: { readonly radius: number; readonly active: boolean } | null
  /** The agent is within the armed act's reach: ring it. */
  readonly agentInReach?: boolean
  /** The loader for the sheets. Defaults to the shared one (tests pass their own). */
  readonly loader?: SpriteLoader<WorldSheet>
}

const tileVars = (x: number, y: number) => ({ '--x': x, '--y': y })

export function ArchiveScene({ view, look, previous = null, redactor = { active: false, level: 0 }, caption = null, presence = null, moment = null, onSquare, inspected = null, aims = null, effect = null, ghost = null, cameraOn = null, reach = null, agentInReach = false, loader = worldLoader }: ArchiveSceneProps) {
  const sheets = [useSpriteStatus<WorldSheet>('ground', loader), useSpriteStatus<WorldSheet>('objects', loader), useSpriteStatus<WorldSheet>('redactor', loader)]
  const ready = sheets.every((status) => status === 'ready')
  const position = view.position
  const zone = position ? zoneOf(position.x, position.y) : null
  const holdCam = (v: number, size: number, window: number) => Math.min(Math.max(v, (window - 1) / 2), size - 1 - (window - 1) / 2)
  const camera = cameraOn ? { x: holdCam(cameraOn.x, view.width, VIEW_COLUMNS), y: holdCam(cameraOn.y, view.height, VIEW_ROWS) } : cameraFor(view, previous, presence)
  const style = {
    '--scene-cols': view.width,
    '--scene-rows': view.height,
    '--view-cols': VIEW_COLUMNS,
    '--view-rows': VIEW_ROWS,
    '--redactor-level': Math.min(redactor.level, 8) / 8,
    '--cam-x': camera.x,
    '--cam-y': camera.y,
    // Before the agent has looked, the courier's place is the entrance doors: from there it walks in on turn 1.
    '--agent-x': position ? position.x : ENTRANCE.x,
    '--agent-y': position ? position.y : ENTRANCE.y,
    ...(ready ? { '--ground-url': `url("${loader.urlOf('ground')}")`, '--objects-url': `url("${loader.urlOf('objects')}")`, '--redactor-url': `url("${loader.urlOf('redactor')}")` } : {}),
  } as CSSProperties

  const ground: ReactNode[] = []
  const standing: ReactNode[] = []
  const faces = new Map<string, GroundCell>()
  if (ready) {
    const x0 = Math.floor(camera.x - VIEW_COLUMNS / 2) - MARGIN, x1 = Math.ceil(camera.x + VIEW_COLUMNS / 2) + MARGIN
    const y0 = Math.floor(camera.y - VIEW_ROWS / 2) - MARGIN, y1 = Math.ceil(camera.y + VIEW_ROWS / 2) + MARGIN + 1
    for (let y = Math.max(0, y0); y <= Math.min(view.height - 1, y1); y++) {
      for (let x = Math.max(0, x0); x <= Math.min(view.width - 1, x1); x++) {
        const entry = view.cells[y * view.width + x]
        if (!entry || entry.sight === 'unseen' || !entry.cell) continue
        const facts = factsOf(entry)
        const base = groundCell(view, facts)
        if (base.startsWith('face-')) faces.set(entry.key, base)
        const band = entry.sight === 'visible' ? lightBand(x, y, position) : undefined
        const shade = shadeOf(view, facts)
        ground.push(
          <div
            key={entry.key}
            className={`scene__tile scene__tile--${entry.sight}`}
            style={{ ...tileVars(x, y), ...cellVars(base) } as CSSProperties}
            title={entry.cell.description}
            data-x={x}
            data-y={y}
            data-kind={entry.cell.kind}
            data-sight={entry.sight}
            data-light={band}
            data-marker={entry.sight === 'visible' ? (entry.cell.marker ?? undefined) : undefined}
            data-room={facts.theme ?? undefined}
            data-cell={base}
            data-shade={shade || undefined}
            data-inspected={inspected && inspected.x === x && inspected.y === y ? '' : undefined}
            data-aim={aims?.has(entry.key) ? '' : undefined}
          />,
        )
        const thing = standingCell(view, facts)
        if (thing) standing.push(<span key={`o${entry.key}`} className={`scene__thing scene__thing--${entry.sight}`} style={{ ...tileVars(x, y), ...cellVars(thing.cell), zIndex: y * 10 + 3 } as CSSProperties} data-layer={thing.cell} />)
        // Tall things in the row just south of the courier, beside or under it, stand in front of it.
        if (thing && position && y === position.y + 1 && Math.abs(x - position.x) <= 1 && FRONT.test(thing.cell))
          standing.push(<span key={`f${entry.key}`} className={`scene__thing scene__thing--${entry.sight} scene__thing--front`} style={{ ...tileVars(x, y), ...cellVars(thing.cell) } as CSSProperties} data-layer={thing.cell} data-front="" />)
        // The vault door seen opening: the shut door is drawn over the open one and rolls aside.
        if (thing && moment === 'vaultOpening' && thing.cell.startsWith('vault-') && thing.cell.endsWith('-open'))
          standing.push(<span key={`d${entry.key}`} className="scene__thing scene__thing--visible scene__thing--door-rolling" style={{ ...tileVars(x, y), ...cellVars(thing.cell.replace(/-open$/, '') as ObjectCell), zIndex: y * 10 + 4 } as CSSProperties} data-layer="door-rolling" />)
        const item = itemCell(facts)
        if (item) standing.push(<span key={`i${entry.key}`} className="scene__thing scene__thing--visible scene__thing--item" style={{ ...tileVars(x, y), ...cellVars(item.cell), '--lift': item.lift ?? 0, zIndex: y * 10 + 4 } as CSSProperties} data-layer={item.cell} />)
      }
    }
  }

  const spot = ready ? presence : null
  const lights: SceneLight[] = ready ? lightsInSight(view, (x, y) => faces.get(`${x},${y}`) ?? null) : []
  if (spot) lights.push({ x: spot.x, y: spot.y - 0.6, tone: 'cold', radius: 1.6, flicker: true, source: { x: spot.x, y: spot.y } })
  // The darkness: one mask per light, the lantern first. Each opens a soft hole; the holes add up.
  const hole = (l: { x: number; y: number; radius: number }) =>
    `radial-gradient(circle calc(${l.radius} * var(--t)) at calc(${l.x + 0.5} * var(--t)) calc(${l.y + 0.5} * var(--t)), transparent 0%, transparent 30%, rgb(0 0 0 / 0.5) 65%, #000 100%)`
  const holes = [...(position ? [{ x: position.x, y: position.y - 0.3, radius: 4.4 }] : []), ...lights]
  const darkStyle = holes.length > 0 ? ({ '--holes': holes.map(hole).join(', ') } as CSSProperties) : undefined

  return (
    <div
      className={`scene${ready ? '' : ' scene--fallback'}${redactor.active ? ' scene--redactor' : ''}${moment ? ` scene--${moment}` : ''}${effect ? ` scene--fx-${effect.kind}` : ''}`}
      style={style}
      role="group"
      aria-label={`The archive as the agent saw it at the start of turn ${view.turn}: ${view.visibleCount} squares in sight, ${view.rememberedCount} seen earlier${zone ? `, in ${ROOM_TITLES[zone].title}` : ''}`}
      data-testid="recording-map"
      data-atlas={ready ? 'ready' : 'fallback'}
      data-visible={view.visibleCount}
      data-remembered={view.rememberedCount}
      data-redactor={redactor.active ? 'active' : undefined}
      data-zone={zone ?? undefined}
      data-moment={moment ?? undefined}
      data-effect={effect?.kind}
    >
      <div
        className="scene__world"
        data-testid="scene-world"
        data-clickable={onSquare ? '' : undefined}
        onClick={
          onSquare
            ? (event) => {
                const tile = (event.target as HTMLElement).closest('.scene__tile, .scene__aim') as HTMLElement | null
                if (tile) onSquare(Number(tile.dataset.x), Number(tile.dataset.y))
              }
            : undefined
        }
      >
        {ready ? (
          <>
            <div className="scene__ground">{ground}</div>
            <div className="scene__standing">
              {standing}
              {spot && (
                <span key={`redactor-${spot.since}`} className={`scene__apparition scene__apparition--${spot.phase}`} style={{ ...tileVars(spot.x, spot.y), zIndex: 1500 } as CSSProperties} aria-hidden="true" data-testid="apparition" data-x={spot.x} data-y={spot.y} data-phase={spot.phase} />
              )}
              {position && (
                <span className={`scene__courier${agentInReach ? ' scene__courier--in-reach' : ''}`} aria-hidden="true" data-testid="recording-courier" data-x={position.x} data-y={position.y}>
                  <span className="scene__courier-large">
                    <CourierSprite look={look} scale={2} />
                  </span>
                  <span className="scene__courier-small">
                    <CourierSprite look={look} scale={1} />
                  </span>
                </span>
              )}
              {ghost && <span className="scene__apparition scene__apparition--ghost" style={{ ...tileVars(ghost.x, ghost.y), zIndex: 1600 } as CSSProperties} aria-hidden="true" data-testid="ghost" data-x={ghost.x} data-y={ghost.y} />}
            </div>
            <span className="scene__dark" style={darkStyle} aria-hidden="true" />
            {aims &&
              [...aims].map((key) => {
                const [x, y] = key.split(',').map(Number)
                const chosen = inspected !== null && inspected.x === x && inspected.y === y
                return <span key={`aim-${key}`} className="scene__aim" style={tileVars(x ?? 0, y ?? 0) as CSSProperties} data-x={x} data-y={y} data-chosen={chosen ? '' : undefined} data-testid="scene-aim" />
              })}
            {reach && ghost && (
              <span className={`scene__reach${reach.active ? ' scene__reach--active' : ''}`} style={{ ...tileVars(ghost.x, ghost.y), '--r': reach.radius } as CSSProperties} aria-hidden="true" data-testid="reach-ring" data-radius={reach.radius} />
            )}
            {effect && <EffectLayer key={`fx-${effect.seq}`} effect={effect} />}
            <div className="scene__lights" aria-hidden="true">
              {lights.map((light, i) => (
                <span
                  key={`${light.tone}-${light.x}-${light.y}-${i}`}
                  className={`scene__glow scene__glow--${light.tone}${light.flicker ? ' scene__glow--flicker' : ''}`}
                  style={{ '--lx': light.x, '--ly': light.y, '--lr': light.radius } as CSSProperties}
                  data-source={light.source ? `${light.source.x},${light.source.y}` : undefined}
                />
              ))}
            </div>
          </>
        ) : (
          <>
            <AgentViewGrid view={view} />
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
          </>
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
 * One act taking effect, drawn in the archive itself, from its logged change only. A refused act draws nothing in the
 * world (the scene is dimmed instead, by its class): the world did not change.
 */
function EffectLayer({ effect }: { readonly effect: SceneEffect }) {
  if (effect.kind === 'shuffle') {
    const d = { '--dx': effect.to.x - effect.from.x, '--dy': effect.to.y - effect.from.y }
    return (
      <span className="scene-fx" aria-hidden="true" data-testid="scene-fx" data-fx="shuffle">
        <span className="scene-fx__shelf scene-fx__shelf--from" style={tileVars(effect.from.x, effect.from.y) as CSSProperties} />
        <span className="scene-fx__shelf scene-fx__shelf--to" style={tileVars(effect.to.x, effect.to.y) as CSSProperties} />
        <span className={`scene-fx__ghost scene-fx__ghost--${effect.item}`} style={{ ...tileVars(effect.from.x, effect.from.y), ...d } as CSSProperties} />
      </span>
    )
  }
  if (effect.kind === 'corridor') {
    return (
      <span className="scene-fx" aria-hidden="true" data-testid="scene-fx" data-fx="corridor">
        {effect.closing.map((p, i) => (
          <span key={`c${p.x},${p.y}`} className="scene-fx__seal" style={{ ...tileVars(p.x, p.y), '--i': i } as CSSProperties} />
        ))}
        {effect.opening.map((p, i) => (
          <span key={`o${p.x},${p.y}`} className="scene-fx__open" style={{ ...tileVars(p.x, p.y), '--i': i } as CSSProperties} />
        ))}
      </span>
    )
  }
  if (effect.kind === 'shove') {
    // The impact where it was struck, and a trail of marks along the way it was thrown.
    const steps = Math.max(Math.abs(effect.to.x - effect.from.x), Math.abs(effect.to.y - effect.from.y))
    return (
      <span className="scene-fx" aria-hidden="true" data-testid="scene-fx" data-fx="shove">
        <span className="scene-fx__impact" style={tileVars(effect.from.x, effect.from.y) as CSSProperties} />
        {Array.from({ length: steps }, (_, i) => (
          <span key={i} className="scene-fx__trail" style={{ ...tileVars(effect.from.x + Math.sign(effect.to.x - effect.from.x) * (i + 1), effect.from.y + Math.sign(effect.to.y - effect.from.y) * (i + 1)), '--i': i } as CSSProperties} />
        ))}
      </span>
    )
  }
  if (effect.kind === 'take' && effect.at) {
    const dx = effect.toward.x - effect.at.x
    const dy = effect.toward.y - effect.at.y
    const len = Math.max(1, Math.hypot(dx, dy))
    const d = { '--dx': (dx / len) * 3.5, '--dy': (dy / len) * 3.5 }
    return (
      <span className="scene-fx" aria-hidden="true" data-testid="scene-fx" data-fx="take">
        <span className={`scene-fx__token scene-fx__token--${effect.item}`} style={{ ...tileVars(effect.at.x, effect.at.y), ...d } as CSSProperties} />
        <span className="scene-fx__hands" style={tileVars(effect.at.x, effect.at.y) as CSSProperties} />
      </span>
    )
  }
  return null
}

/**
 * The field map: the whole archive at a glance, from the same agent view: squares in sight, squares seen earlier,
 * squares never seen, and where the agent stands. Nothing else.
 */
export function SceneMinimap({ view }: { readonly view: AgentView }) {
  const style = { '--scene-cols': view.width, '--scene-rows': view.height } as CSSProperties
  const agent = view.position ? `${view.position.x},${view.position.y}` : null
  return (
    <div className="minimap" style={style} role="img" aria-label={`Field map: ${view.visibleCount} squares in sight, ${view.rememberedCount} seen earlier`} data-testid="minimap">
      {view.cells.map((entry) => {
        const solid = entry.cell && (entry.cell.kind === 'wall' || entry.cell.kind === 'corridorClosed')
        const here = agent === entry.key
        return <span key={entry.key} className={`minimap__cell minimap__cell--${entry.sight}${solid ? ' minimap__cell--solid' : ''}${here ? ' minimap__cell--agent' : ''}`} data-sight={entry.sight} />
      })}
    </div>
  )
}
