import type { CSSProperties } from 'react'
import type { AgentLook } from '../../storage/agentProfile'
import { AgentMark } from '../product/AgentPreview'
import { COURIER_FRAME_HEIGHT, COURIER_FRAME_WIDTH, COURIER_SHEET_COLUMNS, COURIER_SHEET_ROWS, courierBodyKey, courierCell, courierInsigniaKey, courierLoader } from './courierManifest'
import type { CourierFacing, CourierKey, CourierPose } from './courierManifest'
import { isSpriteScale } from './spriteManifest'
import type { SpriteScale } from './spriteManifest'
import type { SpriteLoader } from './spriteLoader'
import { useSpriteStatus } from './useSpriteStatus'
import './sprites.css'
import './courier.css'

interface CourierSpriteProps {
  /** The agent's saved appearance; null when it is unknown (a restored run), which draws the neutral courier. */
  readonly look: AgentLook | null
  /** Whole-number scale: 1, 2, 3 or 4 (32 × 48 to 128 × 192 CSS pixels). */
  readonly scale: SpriteScale
  readonly facing?: CourierFacing
  readonly pose?: CourierPose
  readonly frame?: number
  /** The loader to use. Defaults to the app's shared courier loader (tests and the spike page pass their own). */
  readonly loader?: SpriteLoader<CourierKey>
}

/**
 * The Hooded Archive Courier (visual stage V4): the client's agent as a figure. A body sheet and an insignia sheet are
 * stacked in one box, each offset by whole pixels to the frame wanted.
 *
 * All or nothing: the courier is drawn only once every sheet it needs is ready. Until then, or if any of them fails,
 * the existing AgentMark (the agent's colour and symbol as a shape) stands in, so a body is never shown without its
 * insignia. The neutral courier needs only its body; while that loads or if it fails, a plain dashed outline stands in.
 * `data-courier` says which is drawn: "ready" or "fallback".
 */
export function CourierSprite({ look, scale, facing = 'south', pose = 'idle', frame = 0, loader = courierLoader }: CourierSpriteProps) {
  const bodyKey = courierBodyKey(look)
  const insigniaKey = courierInsigniaKey(look)
  const body = useSpriteStatus<CourierKey>(bodyKey, loader)
  const insignia = useSpriteStatus<CourierKey>(insigniaKey, loader)
  if (!isSpriteScale(scale)) throw new Error(`CourierSprite: scale must be 1, 2, 3 or 4 (got ${String(scale)}), so every source pixel stays a whole number of pixels`)
  const cell = courierCell(facing, pose, frame)
  if (!cell) throw new Error(`CourierSprite: no ${facing} ${pose} frame ${frame} has been drawn`)

  const width = COURIER_FRAME_WIDTH * scale
  const height = COURIER_FRAME_HEIGHT * scale
  const box = { width: `${width}px`, height: `${height}px`, '--courier-width': `${width}px` } as CSSProperties
  const data = { 'data-colour': look?.colour, 'data-symbol': look?.symbol, 'data-facing': facing, 'data-pose': pose, 'data-frame': frame }
  const ready = body === 'ready' && (insigniaKey === null || insignia === 'ready')

  if (!ready) {
    return (
      <span className="courier courier--fallback" style={box} data-courier="fallback" {...data}>
        {look ? <AgentMark colour={look.colour} symbol={look.symbol} /> : <span className="courier__placeholder" aria-hidden="true" />}
      </span>
    )
  }

  const layer = { left: `${-cell.column * width}px`, top: `${-cell.row * height}px` } as CSSProperties
  const sheetWidth = COURIER_FRAME_WIDTH * COURIER_SHEET_COLUMNS * scale
  const sheetHeight = COURIER_FRAME_HEIGHT * COURIER_SHEET_ROWS * scale
  const layers: CourierKey[] = insigniaKey === null ? [bodyKey] : [bodyKey, insigniaKey]
  return (
    <span className="courier" style={box} data-courier="ready" {...data}>
      {layers.map((key) => (
        <img
          key={key}
          className="sprite courier__layer"
          src={loader.urlOf(key)}
          width={sheetWidth}
          height={sheetHeight}
          style={layer}
          alt=""
          draggable={false}
          data-sprite-key={key}
          onError={() => loader.reportBroken(key)}
        />
      ))}
    </span>
  )
}
