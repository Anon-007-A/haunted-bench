import { describe, expect, it, vi } from 'vitest'
import { createSpriteLoader } from './spriteLoader'
import type { SpriteImage } from './spriteLoader'

// A hand-driven image: the test decides when it errors, decodes, or fails to decode, and in which order.
class FakeImage implements SpriteImage {
  onload: ((event: Event) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  srcSets = 0
  private url = ''
  private settleDecode: { resolve: () => void; reject: (error: Error) => void } | null = null
  private readonly decoded = new Promise<void>((resolve, reject) => (this.settleDecode = { resolve, reject }))
  get src() {
    return this.url
  }
  set src(value: string) {
    this.url = value
    this.srcSets += 1
  }
  decode() {
    return this.decoded
  }
  decodeOk() {
    this.settleDecode?.resolve()
  }
  decodeFails() {
    this.settleDecode?.reject(new Error('EncodingError: the source image cannot be decoded'))
  }
  error() {
    this.onerror?.(new Event('error'))
  }
}

/** Lets pending promise callbacks (the loader's decode handlers) run. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const URLS = { floor: '/floor.png', wall: '/wall.png', door: '/door.png' }

function setup() {
  const images: FakeImage[] = []
  const warn = vi.fn()
  const loader = createSpriteLoader({
    urls: URLS,
    createImage: () => {
      const image = new FakeImage()
      images.push(image)
      return image
    },
    warn,
  })
  return { loader, images, warn }
}

describe('the sprite loader', () => {
  it('a sprite starts as loading, and nothing is requested until something subscribes or preloads', () => {
    const { loader, images } = setup()
    expect(loader.getStatus('floor')).toBe('loading')
    expect(images).toHaveLength(0)
    expect(loader.imagesCreated()).toBe(0)
  })

  it('five tiles waiting on the same sprite share one image and one request', () => {
    const { loader, images } = setup()
    for (let i = 0; i < 5; i++) loader.subscribe('floor', () => {})
    loader.preload('floor')
    expect(images).toHaveLength(1)
    expect(images[0]?.srcSets).toBe(1)
    expect(images[0]?.src).toBe('/floor.png')
    expect(loader.listenerCount('floor')).toBe(5)
  })

  it('a successful decode makes the sprite ready and tells each of its listeners once, and no one else', async () => {
    const { loader, images, warn } = setup()
    const floorListeners = [vi.fn(), vi.fn(), vi.fn()]
    const wallListener = vi.fn()
    floorListeners.forEach((listener) => loader.subscribe('floor', listener))
    loader.subscribe('wall', wallListener)
    images[0]?.decodeOk()
    await flush()
    expect(loader.getStatus('floor')).toBe('ready')
    floorListeners.forEach((listener) => expect(listener).toHaveBeenCalledTimes(1))
    expect(wallListener).not.toHaveBeenCalled()
    expect(loader.getStatus('wall')).toBe('loading')
    expect(warn).not.toHaveBeenCalled()
  })

  it('onerror and then a rejected decode: failed, with one warning and one notification', async () => {
    const { loader, images, warn } = setup()
    const listener = vi.fn()
    loader.subscribe('door', listener)
    images[0]?.error()
    images[0]?.decodeFails()
    await flush()
    expect(loader.getStatus('door')).toBe('failed')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toMatch(/Sprite "door" could not be loaded from \/door\.png/)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('a rejected decode and then onerror (the other order): still one warning and one notification', async () => {
    const { loader, images, warn } = setup()
    const listener = vi.fn()
    loader.subscribe('door', listener)
    images[0]?.decodeFails()
    await flush()
    images[0]?.error()
    await flush()
    expect(loader.getStatus('door')).toBe('failed')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('a decode that fails without any onerror (unreadable image data): failed, one warning', async () => {
    const { loader, images, warn } = setup()
    loader.subscribe('wall', () => {})
    images[0]?.decodeFails()
    await flush()
    expect(loader.getStatus('wall')).toBe('failed')
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('a success that arrives after a failure is ignored', async () => {
    const { loader, images, warn } = setup()
    const listener = vi.fn()
    loader.subscribe('floor', listener)
    images[0]?.error()
    images[0]?.decodeOk()
    await flush()
    expect(loader.getStatus('floor')).toBe('failed')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('an unsubscribed listener is not told, and the listener count returns to zero', async () => {
    const { loader, images } = setup()
    const kept = vi.fn()
    const gone = vi.fn()
    const stopKept = loader.subscribe('floor', kept)
    const stopGone = loader.subscribe('floor', gone)
    stopGone()
    expect(loader.listenerCount('floor')).toBe(1)
    images[0]?.decodeOk()
    await flush()
    expect(kept).toHaveBeenCalledTimes(1)
    expect(gone).not.toHaveBeenCalled()
    stopKept()
    expect(loader.listenerCount('floor')).toBe(0)
    expect(loader.listenerCount()).toBe(0)
  })

  it('a result is cached: subscribing again afterwards gets it at once and makes no new request', async () => {
    const { loader, images } = setup()
    const stop = loader.subscribe('floor', () => {})
    images[0]?.decodeOk()
    await flush()
    stop()
    const later = vi.fn()
    loader.subscribe('floor', later)
    expect(loader.getStatus('floor')).toBe('ready')
    expect(images).toHaveLength(1)
    expect(images[0]?.srcSets).toBe(1)
    expect(later).not.toHaveBeenCalled() // nothing changed; its component reads the cached status when it renders
  })

  it('a listener that unsubscribes while being told does not stop the others from being told', async () => {
    const { loader, images } = setup()
    const order: string[] = []
    let stopFirst = () => {}
    stopFirst = loader.subscribe('wall', () => {
      order.push('first')
      stopFirst()
    })
    loader.subscribe('wall', () => order.push('second'))
    loader.subscribe('wall', () => order.push('third'))
    images[0]?.decodeOk()
    await flush()
    expect(order).toEqual(['first', 'second', 'third'])
    expect(loader.listenerCount('wall')).toBe(2)
  })

  it('preloading a sprite whose result is known does nothing', async () => {
    const { loader, images } = setup()
    loader.preload('door')
    images[0]?.decodeOk()
    await flush()
    loader.preload('door')
    loader.preload('door')
    expect(images).toHaveLength(1)
    expect(images[0]?.srcSets).toBe(1)
    expect(loader.getStatus('door')).toBe('ready')
  })

  it('a ready sprite whose drawn image breaks falls back once, with one warning', async () => {
    const { loader, images, warn } = setup()
    const listener = vi.fn()
    loader.subscribe('floor', listener)
    images[0]?.decodeOk()
    await flush()
    loader.reportBroken('floor')
    loader.reportBroken('floor')
    expect(loader.getStatus('floor')).toBe('failed')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledTimes(2) // ready, then failed
  })

  it('reportBroken on a sprite that is still loading changes nothing', () => {
    const { loader, warn } = setup()
    loader.subscribe('floor', () => {})
    loader.reportBroken('floor')
    expect(loader.getStatus('floor')).toBe('loading')
    expect(warn).not.toHaveBeenCalled()
  })

  it('an image that has no decode() is judged by onload and onerror instead', async () => {
    const warn = vi.fn()
    let image: SpriteImage | null = null
    const loader = createSpriteLoader({
      urls: URLS,
      createImage: () => (image = { src: '', onload: null, onerror: null }),
      warn,
    })
    loader.subscribe('floor', () => {})
    expect(image).not.toBeNull()
    ;(image as SpriteImage | null)?.onload?.(new Event('load'))
    expect(loader.getStatus('floor')).toBe('ready')
    loader.subscribe('wall', () => {})
    ;(image as SpriteImage | null)?.onerror?.(new Event('error'))
    expect(loader.getStatus('wall')).toBe('failed')
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('a sprite with no file fails at once, once', () => {
    const warn = vi.fn()
    const loader = createSpriteLoader<'floor' | 'ghost'>({ urls: { floor: '/floor.png' } as Record<'floor' | 'ghost', string>, createImage: () => new FakeImage(), warn })
    const listener = vi.fn()
    loader.subscribe('ghost', listener)
    loader.subscribe('ghost', listener)
    expect(loader.getStatus('ghost')).toBe('failed')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(loader.imagesCreated()).toBe(0)
  })
})
