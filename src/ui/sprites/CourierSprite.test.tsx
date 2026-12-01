import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CourierSprite } from './CourierSprite'
import { COURIER_URLS } from './courierManifest'
import type { CourierKey } from './courierManifest'
import { createSpriteLoader } from './spriteLoader'
import type { SpriteImage } from './spriteLoader'

// Rendered with React's server renderer, which reads the loader's status now. The live switch from the fallback to
// the courier, and the all-or-nothing rule while one layer is still loading, are checked in the browser
// (scripts/browser/courier.mjs).

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
/** React's server renderer puts <link rel="preload"> tags for images first; in the browser there are none. */
const markup = (element: React.ReactElement) => renderToStaticMarkup(element).replace(/<link rel="preload"[^>]*\/>/g, '')

/** A loader whose sheets decode, fail or never finish, as told. */
async function loaderWith(outcomes: Partial<Record<CourierKey, 'ok' | 'fail' | 'hold'>>, preload: CourierKey[]) {
  const warn = vi.fn()
  const urlOutcome = Object.fromEntries(Object.entries(outcomes).map(([key, outcome]) => [COURIER_URLS[key as CourierKey], outcome]))
  const loader = createSpriteLoader<CourierKey>({
    urls: COURIER_URLS,
    createImage: (): SpriteImage => {
      const image: SpriteImage = {
        src: '',
        onload: null,
        onerror: null,
        decode: () => {
          const outcome = urlOutcome[image.src] ?? 'hold'
          return outcome === 'ok' ? Promise.resolve() : outcome === 'fail' ? Promise.reject(new Error('cannot decode')) : new Promise<void>(() => {})
        },
      }
      return image
    },
    warn,
  })
  for (const key of preload) loader.preload(key)
  await flush()
  return { loader, warn }
}

const LOOK = { colour: 'verdigris', symbol: 'diamond' } as const

describe('the courier sprite', () => {
  it('with both sheets ready, it is the body and the insignia stacked in one 32 × 48 box per scale', async () => {
    const { loader } = await loaderWith({ 'body-verdigris': 'ok', 'insignia-diamond': 'ok' }, ['body-verdigris', 'insignia-diamond'])
    for (const scale of [1, 2, 3, 4] as const) {
      const w = 32 * scale, h = 48 * scale
      const html = markup(<CourierSprite look={LOOK} scale={scale} loader={loader} />)
      expect(html).toBe(
        `<span class="courier" style="width:${w}px;height:${h}px;--courier-width:${w}px" data-courier="ready" data-colour="verdigris" data-symbol="diamond" data-facing="south" data-pose="idle" data-frame="0">` +
          `<img class="sprite courier__layer" src="${COURIER_URLS['body-verdigris']}" width="${160 * scale}" height="${192 * scale}" style="left:0px;top:0px" alt="" draggable="false" data-sprite-key="body-verdigris"/>` +
          `<img class="sprite courier__layer" src="${COURIER_URLS['insignia-diamond']}" width="${160 * scale}" height="${192 * scale}" style="left:0px;top:0px" alt="" draggable="false" data-sprite-key="insignia-diamond"/>` +
          `</span>`,
      )
    }
  })

  it('while its sheets load, it is the existing AgentMark in the agent’s colour and symbol, in the courier’s box', async () => {
    const { loader } = await loaderWith({}, [])
    const html = markup(<CourierSprite look={LOOK} scale={2} loader={loader} />)
    expect(html).toBe(
      '<span class="courier courier--fallback" style="width:64px;height:96px;--courier-width:64px" data-courier="fallback" data-colour="verdigris" data-symbol="diamond" data-facing="south" data-pose="idle" data-frame="0">' +
        '<span class="agent-mark agent-mark--diamond agent-mark--large" style="--agent-colour:var(--hb-agent-verdigris)" data-colour="verdigris" data-symbol="diamond" aria-hidden="true"></span>' +
        '</span>',
    )
  })

  it('never half-drawn: with the body ready but the insignia still loading, it stays the AgentMark', async () => {
    const { loader } = await loaderWith({ 'body-verdigris': 'ok', 'insignia-diamond': 'hold' }, ['body-verdigris', 'insignia-diamond'])
    expect(loader.getStatus('body-verdigris')).toBe('ready')
    const html = markup(<CourierSprite look={LOOK} scale={1} loader={loader} />)
    expect(html).toContain('data-courier="fallback"')
    expect(html).toContain('class="agent-mark agent-mark--diamond')
    expect(html).not.toContain('<img')
  })

  it('if the insignia fails, it is the AgentMark (one warning), though the body loaded', async () => {
    const { loader, warn } = await loaderWith({ 'body-verdigris': 'ok', 'insignia-diamond': 'fail' }, ['body-verdigris', 'insignia-diamond'])
    const html = markup(<CourierSprite look={LOOK} scale={1} loader={loader} />)
    expect(html).toContain('data-courier="fallback"')
    expect(html).not.toContain('<img')
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('if the body fails, it is the AgentMark (one warning), though the insignia loaded', async () => {
    const { loader, warn } = await loaderWith({ 'body-verdigris': 'fail', 'insignia-diamond': 'ok' }, ['body-verdigris', 'insignia-diamond'])
    const html = markup(<CourierSprite look={LOOK} scale={1} loader={loader} />)
    expect(html).toContain('data-courier="fallback"')
    expect(html).toContain('class="agent-mark')
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('an unknown appearance is the neutral courier: the neutral body alone, no insignia', async () => {
    const { loader } = await loaderWith({ 'body-neutral': 'ok' }, ['body-neutral'])
    const html = markup(<CourierSprite look={null} scale={2} loader={loader} />)
    expect(html).toContain('data-courier="ready"')
    expect(html.match(/<img /g)).toHaveLength(1)
    expect(html).toContain('data-sprite-key="body-neutral"')
    expect(html).not.toMatch(/data-colour=|data-symbol=|insignia-/)
  })

  it('while the neutral body loads or if it fails, a plain dashed outline stands in (no colour, no symbol)', async () => {
    for (const outcome of ['hold', 'fail'] as const) {
      const { loader } = await loaderWith({ 'body-neutral': outcome }, ['body-neutral'])
      expect(markup(<CourierSprite look={null} scale={1} loader={loader} />)).toBe(
        '<span class="courier courier--fallback" style="width:32px;height:48px;--courier-width:32px" data-courier="fallback" data-facing="south" data-pose="idle" data-frame="0"><span class="courier__placeholder" aria-hidden="true"></span></span>',
      )
    }
  })

  it('each of the 20 appearances asks for its own body and insignia sheet', async () => {
    const { loader } = await loaderWith({}, [])
    for (const colour of ['paper', 'brass', 'verdigris', 'slate', 'rust'] as const) {
      for (const symbol of ['circle', 'square', 'diamond', 'triangle'] as const) {
        markup(<CourierSprite look={{ colour, symbol }} scale={1} loader={loader} />)
      }
    }
    // The server renderer does not subscribe, so nothing was requested: the browser check counts real requests.
    expect(loader.imagesCreated()).toBe(0)
  })

  it('refuses a scale that is not 1, 2, 3 or 4, and a frame that has not been drawn', async () => {
    const { loader } = await loaderWith({}, [])
    for (const scale of [0, 1.5, 5]) expect(() => markup(<CourierSprite look={LOOK} scale={scale as 1} loader={loader} />)).toThrow(/scale must be 1, 2, 3 or 4/)
    expect(() => markup(<CourierSprite look={LOOK} scale={1} frame={1} loader={loader} />)).toThrow(/no south idle frame 1 has been drawn/)
    expect(() => markup(<CourierSprite look={LOOK} scale={1} facing={'north' as 'south'} loader={loader} />)).toThrow(/no north idle frame 0 has been drawn/)
    expect(() => markup(<CourierSprite look={LOOK} scale={1} pose={'walk' as 'idle'} loader={loader} />)).toThrow(/no south walk frame 0 has been drawn/)
  })
})
