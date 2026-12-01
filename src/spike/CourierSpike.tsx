// The courier spike page (visual stage V4). Development only, at /courier-spike.html.
//
// Visual review: the style frame (south, idle) on the archive's darkness at 1×, 2× and 4×, in all five colours with
// all four symbols, and the neutral courier; and once more on cold stone at 2×. Then the cases the browser check
// (scripts/browser/courier.mjs) drives:
//   - held:      four couriers whose body loads at once but whose insignia is held back until release(), to show that
//                a body is never drawn without its insignia, and then the switch to the full courier;
//   - failures:  a body that cannot load, an insignia that is not an image, and a neutral body that cannot load;
//   - mounting:  a group of couriers that can be removed, to check that their subscriptions are cleaned up.
// Everything it inspects is on window.__courierSpike.
import { useState } from 'react'
import type { AgentColour, AgentLook, AgentSymbol } from '../storage/agentProfile'
import { CourierSprite } from '../ui/sprites/CourierSprite'
import { COURIER_FRAME_HEIGHT as FH, COURIER_FRAME_WIDTH as FW, COURIER_URLS, courierLoader } from '../ui/sprites/courierManifest'
import type { CourierKey } from '../ui/sprites/courierManifest'
import { createSpriteLoader } from '../ui/sprites/spriteLoader'
import type { SpriteImage, SpriteLoader } from '../ui/sprites/spriteLoader'
import './courierSpike.css'

const COLOURS: readonly AgentColour[] = ['paper', 'brass', 'verdigris', 'slate', 'rust']
const SYMBOLS: readonly AgentSymbol[] = ['circle', 'square', 'diamond', 'triangle']
const REVIEW_SCALES = [1, 2, 4] as const

// ---- Loaders for the test cases (the review uses the app's shared courier loader) ----

let release: () => void = () => {}
const released = new Promise<void>((resolve) => (release = resolve))
const INSIGNIA_URLS = new Set(Object.entries(COURIER_URLS).filter(([key]) => key.startsWith('insignia-')).map(([, url]) => url))

/** Real images; the insignia sheets' decode() waits for release(), the bodies decode at once. */
const heldLoader = createSpriteLoader<CourierKey>({
  urls: COURIER_URLS,
  createImage: (): SpriteImage => {
    const image = new Image()
    const decode = image.decode.bind(image)
    image.decode = () => (INSIGNIA_URLS.has(image.src.replace(location.origin, '')) || INSIGNIA_URLS.has(image.src) ? released.then(decode) : decode())
    return image
  },
})

const failureLoader = createSpriteLoader<CourierKey>({
  urls: {
    ...COURIER_URLS,
    'body-paper': '/courier-spike-missing-body.png', // the browser check blocks this address: the request fails
    'insignia-circle': 'data:image/png;base64,bm90IGFuIGltYWdl', // "not an image"
    'body-neutral': '/courier-spike-missing-neutral.png', // blocked too
  },
})

const mountLoader = createSpriteLoader<CourierKey>({ urls: COURIER_URLS })

const inspect = (loader: SpriteLoader<CourierKey>) => ({
  listenerCount: (key?: CourierKey) => loader.listenerCount(key),
  imagesCreated: () => loader.imagesCreated(),
  getStatus: (key: CourierKey) => loader.getStatus(key),
})

declare global {
  interface Window {
    __courierSpike?: { release: () => void; loaders: Record<'shared' | 'held' | 'failure' | 'mount', ReturnType<typeof inspect>> }
  }
}

window.__courierSpike = {
  release: () => release(),
  loaders: { shared: inspect(courierLoader), held: inspect(heldLoader), failure: inspect(failureLoader), mount: inspect(mountLoader) },
}

function Review({ scale, surface }: { readonly scale: 1 | 2 | 4; readonly surface: 'void' | 'stone' }) {
  const cell = { width: `${FW * scale}px`, height: `${FH * scale}px` }
  return (
    <div className={`courier-spike__panel courier-spike__panel--${surface}`} data-testid={`review-${surface}-${scale}`} style={{ gridTemplateColumns: `64px repeat(4, ${Math.max(FW * scale, 72)}px)` }}>
      <span />
      {SYMBOLS.map((symbol) => (
        <span key={symbol} className="courier-spike__label">
          {symbol}
        </span>
      ))}
      {COLOURS.map((colour) => [
        <span key={colour} className="courier-spike__label">
          {colour}
        </span>,
        ...SYMBOLS.map((symbol) => (
          <span key={`${colour}-${symbol}`} style={cell} data-testid={`courier-${surface}-${scale}-${colour}-${symbol}`}>
            <CourierSprite look={{ colour, symbol }} scale={scale} />
          </span>
        )),
      ])}
      <span className="courier-spike__label">neutral</span>
      <span style={cell} data-testid={`courier-${surface}-${scale}-neutral`}>
        <CourierSprite look={null} scale={scale} />
      </span>
    </div>
  )
}

const HELD: readonly AgentLook[] = [
  { colour: 'brass', symbol: 'triangle' },
  { colour: 'brass', symbol: 'triangle' },
  { colour: 'brass', symbol: 'triangle' },
  { colour: 'brass', symbol: 'triangle' },
]

export function CourierSpike() {
  const [mounted, setMounted] = useState(true)
  return (
    <main className="courier-spike">
      <h1 className="courier-spike__title">The Hooded Archive Courier: style frame</h1>
      <p className="courier-spike__note">Development only (visual stage V4a, redesigned at 32 × 48). South, idle; every saved colour and symbol, and the neutral courier for an unknown appearance.</p>

      {REVIEW_SCALES.map((scale) => (
        <section key={scale} className="courier-spike__section" aria-labelledby={`review-${scale}`}>
          <h2 id={`review-${scale}`}>
            {scale}× ({FW * scale} × {FH * scale} px) on the archive&apos;s darkness
          </h2>
          <Review scale={scale} surface="void" />
        </section>
      ))}
      <section className="courier-spike__section" aria-labelledby="review-stone">
        <h2 id="review-stone">2× on cold stone (the floor)</h2>
        <Review scale={2} surface="stone" />
      </section>

      <section className="courier-spike__section" aria-labelledby="case-held">
        <h2 id="case-held">Held: the bodies load, the insignia are held back</h2>
        <div className="courier-spike__row" data-testid="held">
          {HELD.map((look, i) => (
            <CourierSprite key={i} look={look} scale={2} loader={heldLoader} />
          ))}
        </div>
      </section>

      <section className="courier-spike__section" aria-labelledby="case-failures">
        <h2 id="case-failures">Failures: no body, an insignia that is not an image, no neutral body</h2>
        <div className="courier-spike__row">
          <span data-testid="failure-body">
            <CourierSprite look={{ colour: 'paper', symbol: 'square' }} scale={2} loader={failureLoader} />
          </span>
          <span data-testid="failure-insignia">
            <CourierSprite look={{ colour: 'verdigris', symbol: 'circle' }} scale={2} loader={failureLoader} />
          </span>
          <span data-testid="failure-neutral">
            <CourierSprite look={null} scale={2} loader={failureLoader} />
          </span>
        </div>
      </section>

      <section className="courier-spike__section" aria-labelledby="case-mount">
        <h2 id="case-mount">Mounting and unmounting</h2>
        <button type="button" onClick={() => setMounted((m) => !m)} data-testid="toggle-mount">
          {mounted ? 'Remove these couriers' : 'Put them back'}
        </button>
        {mounted && (
          <div className="courier-spike__row" data-testid="mount-group">
            <CourierSprite look={{ colour: 'slate', symbol: 'circle' }} scale={1} loader={mountLoader} />
            <CourierSprite look={{ colour: 'slate', symbol: 'circle' }} scale={1} loader={mountLoader} />
            <CourierSprite look={{ colour: 'rust', symbol: 'square' }} scale={1} loader={mountLoader} />
            <CourierSprite look={null} scale={1} loader={mountLoader} />
          </div>
        )}
      </section>
    </main>
  )
}
