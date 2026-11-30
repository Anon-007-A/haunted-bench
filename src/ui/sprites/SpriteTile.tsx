import type { CSSProperties } from 'react'
import type { CellKind } from '../mapModel'
import { SPRITE_SIZE, isSpriteScale, spriteForKind } from './spriteManifest'
import type { SpriteScale } from './spriteManifest'
import type { SpriteLoader } from './spriteLoader'
import { defaultSpriteLoader, useSpriteStatus } from './useSpriteStatus'
import '../tiles.css'
import './sprites.css'

interface SpriteTileProps {
  /** What the tile is (the map's own kind). */
  readonly kind: CellKind
  /** Whole-number scale: 1, 2, 3 or 4 (16, 32, 48 or 64 CSS pixels). */
  readonly scale: SpriteScale
  /** The sprite to draw. Defaults to the manifest's sprite for `kind`; null draws the CSS tile. */
  readonly sprite?: string | null
  /** The loader to use. Defaults to the app's shared one (tests and the spike page pass their own). */
  readonly loader?: SpriteLoader<string>
}

/**
 * One map tile drawn from its sprite (visual stage V3). While the sprite loads, if it fails, or when the kind has no
 * sprite, the existing CSS tile is drawn instead (tiles.css), so a missing picture looks like today's map.
 * `data-sprite` says which: "ready" (the picture) or "fallback" (the CSS tile).
 */
export function SpriteTile({ kind, scale, sprite, loader = defaultSpriteLoader as SpriteLoader<string> }: SpriteTileProps) {
  const key = sprite === undefined ? spriteForKind(kind) : sprite
  const status = useSpriteStatus(key, loader)
  if (!isSpriteScale(scale)) throw new Error(`SpriteTile: scale must be 1, 2, 3 or 4 (got ${String(scale)}), so every source pixel stays a whole number of pixels`)
  const size = SPRITE_SIZE * scale
  if (key !== null && status === 'ready') {
    return (
      <img
        className="sprite"
        src={loader.urlOf(key)}
        width={size}
        height={size}
        alt=""
        draggable={false}
        data-kind={kind}
        data-sprite="ready"
        data-sprite-key={key}
        onError={() => loader.reportBroken(key)}
      />
    )
  }
  const style = { '--tile-size': `${size}px` } as CSSProperties
  return <div className={`tile tile--${kind}`} style={style} data-kind={kind} data-sprite="fallback" data-sprite-key={key ?? undefined} />
}
