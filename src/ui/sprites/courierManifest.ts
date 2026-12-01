// The Hooded Archive Courier's sprite manifest (visual stage V4): which sheet draws which appearance, and where each
// frame is on the sheets. Like the tile manifest (spriteManifest.ts), it is the only place that knows the files, and
// it knows nothing about the engine. Appearance comes in as the saved ids (AgentLook, a type only); storage is
// unchanged.
import type { AgentColour, AgentLook, AgentSymbol } from '../../storage/agentProfile'
import bodyBrassUrl from '../../assets/sprites/courier/body-brass.png'
import bodyNeutralUrl from '../../assets/sprites/courier/body-neutral.png'
import bodyPaperUrl from '../../assets/sprites/courier/body-paper.png'
import bodyRustUrl from '../../assets/sprites/courier/body-rust.png'
import bodySlateUrl from '../../assets/sprites/courier/body-slate.png'
import bodyVerdigrisUrl from '../../assets/sprites/courier/body-verdigris.png'
import insigniaCircleUrl from '../../assets/sprites/courier/insignia-circle.png'
import insigniaDiamondUrl from '../../assets/sprites/courier/insignia-diamond.png'
import insigniaSquareUrl from '../../assets/sprites/courier/insignia-square.png'
import insigniaTriangleUrl from '../../assets/sprites/courier/insignia-triangle.png'
import { createSpriteLoader } from './spriteLoader'
import type { SpriteLoader } from './spriteLoader'

/** One frame, in source pixels. */
export const COURIER_FRAME_WIDTH = 32
export const COURIER_FRAME_HEIGHT = 48
/** The sheet: 5 columns (idle, then four walk frames) by 4 rows (south, north, east, west). */
export const COURIER_SHEET_COLUMNS = 5
export const COURIER_SHEET_ROWS = 4

export type CourierBodyKey = `body-${AgentColour}` | 'body-neutral'
export type CourierInsigniaKey = `insignia-${AgentSymbol}`
export type CourierKey = CourierBodyKey | CourierInsigniaKey

export const COURIER_URLS: Readonly<Record<CourierKey, string>> = {
  'body-paper': bodyPaperUrl,
  'body-brass': bodyBrassUrl,
  'body-verdigris': bodyVerdigrisUrl,
  'body-slate': bodySlateUrl,
  'body-rust': bodyRustUrl,
  'body-neutral': bodyNeutralUrl,
  'insignia-circle': insigniaCircleUrl,
  'insignia-square': insigniaSquareUrl,
  'insignia-diamond': insigniaDiamondUrl,
  'insignia-triangle': insigniaTriangleUrl,
}

/** The facings and poses drawn so far. V4a: only the style frame, south idle. */
export type CourierFacing = 'south'
export type CourierPose = 'idle'

/** Where each drawn frame is on the sheet. */
const COURIER_FRAMES: Readonly<Record<CourierFacing, Readonly<Record<CourierPose, readonly { readonly column: number; readonly row: number }[]>>>> = {
  south: { idle: [{ column: 0, row: 0 }] },
}

/** The sheet cell of a frame, or null when that frame has not been drawn. */
export function courierCell(facing: string, pose: string, frame: number): { readonly column: number; readonly row: number } | null {
  const poses = (COURIER_FRAMES as Readonly<Record<string, Readonly<Record<string, readonly { column: number; row: number }[]>> | undefined>>)[facing]
  return poses?.[pose]?.[frame] ?? null
}

/** The body sheet for an appearance; the neutral body when the appearance is unknown. */
export const courierBodyKey = (look: AgentLook | null): CourierBodyKey => (look ? `body-${look.colour}` : 'body-neutral')

/** The insignia sheet for an appearance; none when the appearance is unknown. */
export const courierInsigniaKey = (look: AgentLook | null): CourierInsigniaKey | null => (look ? `insignia-${look.symbol}` : null)

/** The app's one shared courier loader: each sheet is fetched and decoded once. */
export const courierLoader: SpriteLoader<CourierKey> = createSpriteLoader({ urls: COURIER_URLS })
