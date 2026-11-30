// The sprite manifest (visual stage V3): which picture draws which kind of map tile.
//
// This is the only file that knows where the sprite files are. It maps the map's own tile kinds (CellKind, which
// mapModel.ts works out from the world) to sprite keys, and sprite keys to files. It knows nothing about the engine:
// it imports only the CellKind type, never anything from src/engine, so artwork can change without touching the
// simulation. A tile kind with no sprite here is drawn by the existing CSS tile (tiles.css).
//
// The three files below are TEMPORARY placeholders (see src/assets/sprites/placeholder/README.md). To use the real
// artwork, change these imports; the keys stay the same.
import doorUrl from '../../assets/sprites/placeholder/door.png'
import floorUrl from '../../assets/sprites/placeholder/floor.png'
import wallUrl from '../../assets/sprites/placeholder/wall.png'
import type { CellKind } from '../mapModel'

/** The size of every sprite, in source pixels. */
export const SPRITE_SIZE = 16

/** The whole-number scales a sprite may be drawn at (16, 32, 48 or 64 CSS pixels). */
export const SPRITE_SCALES = [1, 2, 3, 4] as const
export type SpriteScale = (typeof SPRITE_SCALES)[number]

export type SpriteKey = 'floor' | 'wall' | 'door'

/** Where each sprite's file is. */
export const SPRITE_URLS: Readonly<Record<SpriteKey, string>> = {
  floor: floorUrl,
  wall: wallUrl,
  door: doorUrl,
}

/** Which sprite draws a map tile kind. Kinds without one are drawn by their CSS tile. */
const SPRITE_FOR_KIND: Readonly<Partial<Record<CellKind, SpriteKey>>> = {
  floor: 'floor',
  wall: 'wall',
  door: 'door',
}

/** The sprite for a tile kind, or null when it has none (the CSS tile draws it). */
export function spriteForKind(kind: CellKind): SpriteKey | null {
  return SPRITE_FOR_KIND[kind] ?? null
}

/** True for the whole-number scales a sprite may be drawn at. */
export function isSpriteScale(scale: number): scale is SpriteScale {
  return (SPRITE_SCALES as readonly number[]).includes(scale)
}
