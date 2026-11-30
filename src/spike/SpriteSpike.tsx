// The sprite pipeline spike page (visual stage V3). Development only, at /sprite-spike.html.
//
// It shows the three placeholder sprites at 1×, 2×, 3× and 4×, a small patch of map built from them, and a few cases
// set up for the browser check (scripts/browser/sprites.mjs):
//   - held:     six tiles sharing one sprite whose loading is held back until the check calls release(), so the switch
//               from the CSS tile to the picture can be watched;
//   - failures: three sprites that must stay CSS tiles: a file whose request fails (the browser check blocks it at the
//               network level), a missing file the development server answers with its HTML page (as Vite does for
//               any unknown path), and data that is not an image;
//   - mounting: a group of tiles that can be removed, to check that their subscriptions are cleaned up;
//   - no sprite: a tile kind the manifest does not draw.
// Everything it inspects is on window.__spriteSpike.
import { useState } from 'react'
import type { CellKind } from '../ui/mapModel'
import { SpriteTile } from '../ui/sprites/SpriteTile'
import { SPRITE_SCALES, SPRITE_URLS } from '../ui/sprites/spriteManifest'
import type { SpriteKey } from '../ui/sprites/spriteManifest'
import { createSpriteLoader } from '../ui/sprites/spriteLoader'
import type { SpriteImage, SpriteLoader } from '../ui/sprites/spriteLoader'
import { defaultSpriteLoader } from '../ui/sprites/useSpriteStatus'
import './spike.css'

// ---- The loaders for the test cases (the scales and the patch use the app's shared one) ----

let release: () => void = () => {}
const released = new Promise<void>((resolve) => (release = resolve))

/** Real images whose decode() waits until release(): the tiles stay CSS tiles until then. */
const heldLoader = createSpriteLoader<SpriteKey>({
  urls: SPRITE_URLS,
  createImage: (): SpriteImage => {
    const image = new Image()
    const decode = image.decode.bind(image)
    image.decode = () => released.then(decode)
    return image
  },
})

const failureLoader = createSpriteLoader<'missing' | 'notAnImage' | 'corrupt'>({
  urls: {
    missing: '/sprite-spike-missing-tile.png', // no such file; the browser check also blocks the request outright
    notAnImage: '/sprite-spike-unknown-tile.png', // no such file: the development server answers with its HTML page
    corrupt: 'data:image/png;base64,bm90IGFuIGltYWdl', // "not an image": onerror and a rejected decode()
  },
})

const mountLoader = createSpriteLoader<SpriteKey>({ urls: SPRITE_URLS })

const asAny = <K extends string>(loader: SpriteLoader<K>) => loader as unknown as SpriteLoader<string>

declare global {
  interface Window {
    __spriteSpike?: {
      release: () => void
      loaders: Record<'shared' | 'held' | 'failure' | 'mount', { listenerCount: (key?: string) => number; imagesCreated: () => number; getStatus: (key: string) => string }>
    }
  }
}

const inspect = (loader: SpriteLoader<string>) => ({
  listenerCount: (key?: string) => loader.listenerCount(key),
  imagesCreated: () => loader.imagesCreated(),
  getStatus: (key: string) => loader.getStatus(key),
})

window.__spriteSpike = {
  release: () => release(),
  loaders: {
    shared: inspect(asAny(defaultSpriteLoader)),
    held: inspect(asAny(heldLoader)),
    failure: inspect(asAny(failureLoader)),
    mount: inspect(asAny(mountLoader)),
  },
}

// ---- A small patch of map: walls round the edge, a door in the top wall, floor inside ----

const PATCH: readonly string[] = ['wwdwww', 'wffffw', 'wffffw', 'wwwwww']
const PATCH_KIND: Record<string, CellKind> = { w: 'wall', f: 'floor', d: 'door' }

export function SpriteSpike() {
  const [mounted, setMounted] = useState(true)
  return (
    <main className="spike">
      <h1 className="spike__title">Sprite pipeline spike</h1>
      <p className="spike__note">
        Development only (visual stage V3). Three temporary 16 × 16 placeholders, drawn at whole-number scales with no smoothing. A tile whose sprite is missing is drawn by its CSS
        tile.
      </p>

      <section className="spike__section" aria-labelledby="spike-scales">
        <h2 id="spike-scales">Scales</h2>
        <div className="spike__scales">
          <span className="spike__label">Sprite</span>
          {SPRITE_SCALES.map((scale) => (
            <span key={scale} className="spike__label">
              {scale}× ({16 * scale} px)
            </span>
          ))}
          {(['floor', 'wall', 'door'] as const).map((kind) => [
            <span key={kind} className="spike__label">
              {kind}
            </span>,
            ...SPRITE_SCALES.map((scale) => (
              <span key={`${kind}-${scale}`} className="spike__cell" data-testid={`scale-${kind}-${scale}`}>
                <SpriteTile kind={kind} scale={scale} />
              </span>
            )),
          ])}
        </div>
      </section>

      <section className="spike__section" aria-labelledby="spike-patch">
        <h2 id="spike-patch">A patch of map, 2×</h2>
        <div className="spike__patch" data-testid="patch" style={{ gridTemplateColumns: `repeat(${PATCH[0]?.length ?? 0}, 32px)` }}>
          {PATCH.flatMap((row, y) => [...row].map((letter, x) => <SpriteTile key={`${x},${y}`} kind={PATCH_KIND[letter] ?? 'floor'} scale={2} />))}
        </div>
      </section>

      <section className="spike__section" aria-labelledby="spike-held">
        <h2 id="spike-held">Held: six tiles, one sprite, loading held back</h2>
        <div className="spike__row" data-testid="held">
          {Array.from({ length: 6 }, (_, i) => (
            <SpriteTile key={i} kind="floor" scale={2} loader={asAny(heldLoader)} />
          ))}
        </div>
      </section>

      <section className="spike__section" aria-labelledby="spike-failures">
        <h2 id="spike-failures">Failures: a failed request, a page that is not an image, and data that is not an image</h2>
        <div className="spike__row">
          <span data-testid="failure-missing">
            <SpriteTile kind="door" scale={2} sprite="missing" loader={asAny(failureLoader)} />
          </span>
          <span data-testid="failure-not-an-image">
            <SpriteTile kind="floor" scale={2} sprite="notAnImage" loader={asAny(failureLoader)} />
          </span>
          <span data-testid="failure-corrupt">
            <SpriteTile kind="wall" scale={2} sprite="corrupt" loader={asAny(failureLoader)} />
          </span>
          <span data-testid="no-sprite">
            <SpriteTile kind="shelf" scale={2} />
          </span>
        </div>
      </section>

      <section className="spike__section" aria-labelledby="spike-mount">
        <h2 id="spike-mount">Mounting and unmounting</h2>
        <button type="button" onClick={() => setMounted((m) => !m)} data-testid="toggle-mount">
          {mounted ? 'Remove these tiles' : 'Put them back'}
        </button>
        {mounted && (
          <div className="spike__row" data-testid="mount-group">
            {(['floor', 'wall', 'door', 'floor'] as const).map((kind, i) => (
              <SpriteTile key={i} kind={kind} scale={1} loader={asAny(mountLoader)} />
            ))}
          </div>
        )}
      </section>
    </main>
  )
}
