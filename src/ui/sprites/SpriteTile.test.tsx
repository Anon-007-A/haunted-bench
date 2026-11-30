import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SpriteTile } from './SpriteTile'
import { createSpriteLoader } from './spriteLoader'
import type { SpriteImage, SpriteLoader } from './spriteLoader'

// The tile is rendered with React's server renderer, which reads the loader's current status (useSpriteStatus passes
// the same reader as the server snapshot). The switch from the CSS tile to the image in a live page is checked in the
// browser (scripts/browser/sprites.mjs), where React really subscribes and re-renders.

const URLS = { floor: '/floor.png', wall: '/wall.png', door: '/door.png' }
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A loader whose images decode (or fail) as soon as they are asked to. */
function loaderWhere(outcome: 'ok' | 'fail') {
  const warn = vi.fn()
  const loader = createSpriteLoader({
    urls: URLS,
    createImage: (): SpriteImage => ({ src: '', onload: null, onerror: null, decode: () => (outcome === 'ok' ? Promise.resolve() : Promise.reject(new Error('cannot decode'))) }),
    warn,
  })
  return { loader: loader as SpriteLoader<string>, warn }
}

async function settled(outcome: 'ok' | 'fail', key: string) {
  const { loader, warn } = loaderWhere(outcome)
  loader.preload(key)
  await flush()
  return { loader, warn }
}

describe('a sprite tile', () => {
  it('while its sprite loads, it is exactly the CSS tile, at the sprite size', () => {
    const { loader } = loaderWhere('ok')
    expect(renderToStaticMarkup(<SpriteTile kind="floor" scale={2} loader={loader} />)).toBe(
      '<div class="tile tile--floor" style="--tile-size:32px" data-kind="floor" data-sprite="fallback" data-sprite-key="floor"></div>',
    )
  })

  it('once its sprite is ready, it is the picture, at 16, 32, 48 or 64 pixels', async () => {
    const { loader } = await settled('ok', 'wall')
    for (const scale of [1, 2, 3, 4] as const) {
      const size = 16 * scale
      // React's server renderer puts a <link rel="preload"> for the image in front of it; in the browser there is none.
      expect(renderToStaticMarkup(<SpriteTile kind="wall" scale={scale} loader={loader} />).replace(/^<link rel="preload" as="image" href="\/wall\.png"\/>/, '')).toBe(
        `<img class="sprite" src="/wall.png" width="${size}" height="${size}" alt="" draggable="false" data-kind="wall" data-sprite="ready" data-sprite-key="wall"/>`,
      )
    }
  })

  it('if its sprite failed, it is the CSS tile', async () => {
    const { loader, warn } = await settled('fail', 'door')
    expect(renderToStaticMarkup(<SpriteTile kind="door" scale={3} loader={loader} />)).toBe(
      '<div class="tile tile--door" style="--tile-size:48px" data-kind="door" data-sprite="fallback" data-sprite-key="door"></div>',
    )
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('a tile kind with no sprite is the CSS tile, and nothing is loaded for it', () => {
    const { loader } = loaderWhere('ok')
    expect(renderToStaticMarkup(<SpriteTile kind="shelf" scale={1} loader={loader} />)).toBe(
      '<div class="tile tile--shelf" style="--tile-size:16px" data-kind="shelf" data-sprite="fallback"></div>',
    )
    expect(loader.imagesCreated()).toBe(0)
    expect(loader.listenerCount()).toBe(0)
  })

  it('an explicit sprite of null draws the CSS tile even for a kind that has one', async () => {
    const { loader } = await settled('ok', 'floor')
    expect(renderToStaticMarkup(<SpriteTile kind="floor" scale={1} sprite={null} loader={loader} />)).toContain('data-sprite="fallback"')
  })

  it('refuses a scale that is not 1, 2, 3 or 4', () => {
    const { loader } = loaderWhere('ok')
    for (const scale of [0, 1.5, 2.5, 5, -1]) {
      expect(() => renderToStaticMarkup(<SpriteTile kind="floor" scale={scale as 1} loader={loader} />)).toThrow(/scale must be 1, 2, 3 or 4/)
    }
  })

  it('without a loader of its own, it uses the shared one and starts as the CSS tile', () => {
    expect(renderToStaticMarkup(<SpriteTile kind="door" scale={1} />)).toContain('data-sprite="fallback"')
  })
})
