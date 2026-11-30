import { useCallback, useSyncExternalStore } from 'react'
import { createSpriteLoader } from './spriteLoader'
import type { SpriteLoader, SpriteStatus } from './spriteLoader'
import { SPRITE_URLS } from './spriteManifest'
import type { SpriteKey } from './spriteManifest'

/** The app's one shared sprite loader, for the sprites in the manifest. */
export const defaultSpriteLoader: SpriteLoader<SpriteKey> = createSpriteLoader({ urls: SPRITE_URLS })

/** 'none' when there is no sprite to wait for (a tile kind the manifest does not draw). */
export type SpriteState = SpriteStatus | 'none'

const NO_SUBSCRIPTION = () => () => {}

/**
 * The status of one sprite, kept up to date: the component re-renders when the sprite becomes ready or fails.
 * React subscribes when the component mounts and unsubscribes when it unmounts (useSyncExternalStore), and the
 * subscription is what starts the sprite's preload. Pass null for no sprite: nothing is subscribed.
 */
export function useSpriteStatus<K extends string>(key: K | null, loader: SpriteLoader<K>): SpriteState {
  const subscribe = useCallback((onChange: () => void) => loader.subscribe(key as K, onChange), [loader, key])
  const read = (): SpriteState => (key === null ? 'none' : loader.getStatus(key))
  // The same reader serves server rendering (used by the unit tests), so they see the loader's current status.
  return useSyncExternalStore(key === null ? NO_SUBSCRIPTION : subscribe, read, read)
}
