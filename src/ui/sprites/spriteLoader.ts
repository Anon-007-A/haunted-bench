// The sprite loader (visual stage V3): preloads each sprite once and tells whoever is waiting when it is ready or has
// failed. It is a small store for React's useSyncExternalStore (see useSpriteStatus.ts).
//
// - One preload per sprite, however many tiles use it: the first subscribe (or preload) starts it, later ones join.
// - One result per sprite: every outcome goes through settle(), which only acts while the sprite is still loading.
//   A failed load is reported by both the image's onerror and its rejected decode(); whichever comes first wins and
//   the other does nothing, so there is never a second warning. A late success after a failure is ignored.
// - Only the sprite's own listeners are told, each once per change. A listener may unsubscribe while being told.
// - Unsubscribing never cancels or forgets: the result stays cached, so a later tile gets it at once, with no new request.
//
// The image is created through createImage (the browser's Image by default), so tests can drive loads by hand.

export type SpriteStatus = 'loading' | 'ready' | 'failed'

/** The part of an HTMLImageElement the loader uses. */
export interface SpriteImage {
  src: string
  onload: ((event: Event) => void) | null
  onerror: ((event: Event) => void) | null
  decode?: () => Promise<void>
}

export interface SpriteLoaderOptions<K extends string> {
  /** Where each sprite's file is. */
  readonly urls: Readonly<Record<K, string>>
  /** Makes the image to load into. Defaults to the browser's Image. */
  readonly createImage?: () => SpriteImage
  /** Reports a sprite that could not be loaded. Defaults to console.warn. */
  readonly warn?: (message: string) => void
}

export interface SpriteLoader<K extends string> {
  /** The sprite's status now. Starts nothing. */
  getStatus(key: K): SpriteStatus
  /** Calls `listener` when the sprite's status changes; starts its preload if it has not started. Returns the unsubscribe. */
  subscribe(key: K, listener: () => void): () => void
  /** Starts the sprite's preload, once. Calling it again does nothing. */
  preload(key: K): void
  /** The sprite's file. */
  urlOf(key: K): string
  /** A drawn image of a ready sprite failed after all: draw the CSS tile from now on (reported once). */
  reportBroken(key: K): void
  /** For tests and the spike page: listeners waiting on a sprite (or on all sprites). */
  listenerCount(key?: K): number
  /** For tests and the spike page: how many images have been created (one per sprite at most). */
  imagesCreated(): number
}

interface Entry {
  status: SpriteStatus
  started: boolean
  warned: boolean
  readonly listeners: Set<() => void>
}

export function createSpriteLoader<K extends string>({ urls, createImage = () => new Image(), warn = (message) => console.warn(message) }: SpriteLoaderOptions<K>): SpriteLoader<K> {
  const entries = new Map<K, Entry>()
  let created = 0

  function entry(key: K): Entry {
    let found = entries.get(key)
    if (!found) {
      found = { status: 'loading', started: false, warned: false, listeners: new Set() }
      entries.set(key, found)
    }
    return found
  }

  function settle(key: K, next: SpriteStatus, allowFrom: SpriteStatus = 'loading') {
    const e = entry(key)
    if (e.status !== allowFrom) return
    e.status = next
    if (next === 'failed' && !e.warned) {
      e.warned = true
      warn(`Sprite "${key}" could not be loaded from ${urls[key] ?? '(no file)'}; its CSS tile is drawn instead.`)
    }
    // A copy, so a listener that unsubscribes while being told does not stop the others.
    for (const listener of [...e.listeners]) listener()
  }

  function preload(key: K) {
    const e = entry(key)
    if (e.started) return
    e.started = true
    const url = urls[key]
    if (!url) {
      settle(key, 'failed')
      return
    }
    let image: SpriteImage
    try {
      image = createImage()
      created += 1
    } catch {
      settle(key, 'failed')
      return
    }
    const fail = () => settle(key, 'failed')
    image.onerror = fail
    if (typeof image.decode === 'function') {
      image.src = url
      // decode() waits until the picture is ready to draw, so the swap from the CSS tile never shows a half-loaded image.
      image.decode().then(() => settle(key, 'ready'), fail)
    } else {
      image.onload = () => settle(key, 'ready')
      image.src = url
    }
  }

  return {
    getStatus: (key) => entry(key).status,
    subscribe(key, listener) {
      const e = entry(key)
      e.listeners.add(listener)
      preload(key)
      return () => {
        e.listeners.delete(listener)
      }
    },
    preload,
    urlOf: (key) => urls[key],
    reportBroken: (key) => settle(key, 'failed', 'ready'),
    listenerCount: (key) => (key === undefined ? [...entries.values()].reduce((sum, e) => sum + e.listeners.size, 0) : (entries.get(key)?.listeners.size ?? 0)),
    imagesCreated: () => created,
  }
}
