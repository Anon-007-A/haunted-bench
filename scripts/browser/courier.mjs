// Browser check for the courier's style frame (visual stage V4a), on the development page /courier-spike.html.
// See cdp.mjs for how to run it (the app must be served by `npx vite`, which also serves the spike page).
//
// It checks, in a real page with React really subscribing and re-rendering:
//   - all or nothing: with the bodies loaded but the insignia held back, every courier stays the AgentMark fallback;
//     after release, all switch to the full courier, and each sheet was loaded once;
//   - a body that cannot load and an insignia that is not an image both give the AgentMark; a neutral body that cannot
//     load gives the dashed outline; one warning each;
//   - removing couriers removes their subscriptions; putting them back reuses the cached sheets;
//   - pixels: at device pixel ratios 1 and 2, every courier on the review panels (all five colours with all four
//     symbols, and the neutral courier, at 1×, 2× and 4× on darkness and at 2× on stone) equals, pixel for pixel, its
//     body and insignia sheets stacked over the panel and scaled by nearest neighbour;
//   - insignia: read back from the screenshot, each courier's insignia is identified as its own symbol;
//   - lamp: the brightest pixel of every courier is the lamp's core, inside the lamp;
//   - at device pixel ratio 1.5 the same is measured and reported, not required.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodePng } from '../sprites/png.mjs'
import { BODY, ACCENTS, INSIGNIA_COLOUR } from '../sprites/courier/palette.mjs'
import { FRAME_HEIGHT as FH, FRAME_WIDTH as FW } from '../sprites/courier/frames.mjs'
import { BASE_URL, openPage, runChecks } from './cdp.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')
const PAGE = new URL('courier-spike.html', BASE_URL).href
const COLOURS = ['paper', 'brass', 'verdigris', 'slate', 'rust']
const SYMBOLS = ['circle', 'square', 'diamond', 'triangle']
const sheet = (name) => decodePng(readFileSync(join(ROOT, `src/assets/sprites/courier/${name}.png`)))
const BODIES = Object.fromEntries([...COLOURS, 'neutral'].map((c) => [c, sheet(`body-${c}`)]))
const INSIGNIA = Object.fromEntries(SYMBOLS.map((s) => [s, sheet(`insignia-${s}`)]))

const px = (p, x, y) => p.rgba.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
const same3 = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2]

// The insignia box and the lamp, in frame pixels, from the sheets themselves.
const stitched = (symbol) => {
  const out = []
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) if (px(INSIGNIA[symbol], x, y)[3] === 255) out.push([x, y])
  return out
}
const allStitches = SYMBOLS.flatMap(stitched)
const BOX = { x: Math.min(...allStitches.map((p) => p[0])), y: Math.min(...allStitches.map((p) => p[1])) }
const TEMPLATES = Object.fromEntries(SYMBOLS.map((s) => [s, new Set(stitched(s).map(([x, y]) => `${x - BOX.x},${y - BOX.y}`))]))
const LAMP = (() => {
  const lampColours = [BODY.W, BODY.F, BODY.L].map(hex)
  const out = []
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) if (lampColours.some((c) => same3(c, px(BODIES.neutral, x, y))) && px(BODIES.neutral, x, y)[3] === 255) out.push([x, y])
  return { left: Math.min(...out.map((p) => p[0])), right: Math.max(...out.map((p) => p[0])), top: Math.min(...out.map((p) => p[1])), bottom: Math.max(...out.map((p) => p[1])) }
})()
const CORE = hex(BODY.W)
/** Each feature's source pixels (x, y, colour), taken from the neutral body: the parts every courier shares. */
const FEATURES = Object.fromEntries(Object.entries({ hoodVoid: ['K'], paperTag: ['p'], satchelClasp: ['k'], satchelFlap: ['l'], lanternFlame: ['W'], lanternGlass: ['F'] }).map(([name, letters]) => {
  const cells = []
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) { const c = px(BODIES.neutral, x, y); if (c[3] === 255 && letters.some((l) => same3(c, hex(BODY[l])))) cells.push([x, y, [c[0], c[1], c[2]]]) }
  return [name, cells]
}))

/** WCAG contrast of two hex colours. */
function contrast(a, b) {
  const lum = (h) => { const [r, g, bl] = hex(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl }
  const [l1, l2] = [lum(a), lum(b)]
  return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100
}

await runChecks(async (check) => {
  const p = await openPage()
  const WIDTH = 800
  await p.send('Network.enable')
  await p.send('Network.setBlockedURLs', { urls: ['*courier-spike-missing-*'] })
  const load = async (dpr, height = 1200) => {
    await p.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height, deviceScaleFactor: dpr, mobile: false })
    await p.goto('about:blank')
    await p.goto(PAGE)
    await p.waitFor('window.__courierSpike')
  }
  const spike = (expr) => p.eval(`window.__courierSpike.${expr}`)
  const couriers = (testid) => p.eval(`[...document.querySelectorAll('[data-testid=${testid}] .courier')].map((el) => ({ state: el.dataset.courier, colour: el.dataset.colour ?? null, mark: el.querySelector('.agent-mark')?.dataset.colour ?? null, placeholder: !!el.querySelector('.courier__placeholder'), imgs: el.querySelectorAll('img').length }))`)

  // ---- All or nothing: bodies loaded, insignia held back ----
  await load(1)
  await p.eval('window.__noReload = true')
  await p.waitFor(`window.__spriteSpike === undefined && window.__courierSpike.loaders.held.getStatus('body-brass') === 'ready'`, 10000)
  await p.sleep(500)
  const before = { couriers: await couriers('held'), body: await spike(`loaders.held.getStatus('body-brass')`), insignia: await spike(`loaders.held.getStatus('insignia-triangle')`), images: await spike('loaders.held.imagesCreated()') }
  check('held: the body is ready and the insignia still loading, and every courier is still the AgentMark (never a body without its insignia)', before.body === 'ready' && before.insignia === 'loading' && before.couriers.length === 4 && before.couriers.every((c) => c.state === 'fallback' && c.mark === 'brass' && c.imgs === 0), before)
  check('held: four couriers share two loads (one body sheet, one insignia sheet)', before.images === 2, before.images)
  await spike('release()')
  await p.waitFor(`[...document.querySelectorAll('[data-testid=held] .courier')].every((el) => el.dataset.courier === 'ready')`, 10000)
  const after = { couriers: await couriers('held'), images: await spike('loaders.held.imagesCreated()'), reload: !(await p.eval('window.__noReload === true')) }
  check('held, after release: all four switch to the courier (two stacked layers each), still from two loads, without a reload', after.couriers.every((c) => c.state === 'ready' && c.imgs === 2) && after.images === 2 && !after.reload, after)

  // ---- Failures ----
  await p.waitFor(`['body-paper', 'insignia-circle', 'body-neutral'].every((k) => window.__courierSpike.loaders.failure.getStatus(k) === 'failed')`, 10000)
  await p.sleep(300)
  const failures = { body: (await couriers('failure-body'))[0], insignia: (await couriers('failure-insignia'))[0], neutral: (await couriers('failure-neutral'))[0], verdigrisBody: await spike(`loaders.failure.getStatus('body-verdigris')`) }
  check('a body that cannot load: the AgentMark in the agent’s colour', failures.body.state === 'fallback' && failures.body.mark === 'paper' && failures.body.imgs === 0, failures.body)
  check('an insignia that is not an image: the AgentMark, though its body loaded', failures.insignia.state === 'fallback' && failures.insignia.mark === 'verdigris' && failures.insignia.imgs === 0 && failures.verdigrisBody === 'ready', failures)
  check('a neutral body that cannot load: the dashed outline, with no colour or symbol', failures.neutral.state === 'fallback' && failures.neutral.placeholder && failures.neutral.mark === null && failures.neutral.colour === null, failures.neutral)
  const warnings = p.problems.filter((x) => x.startsWith('console.warning'))
  check('exactly one warning for each failed sheet (three), and none for the review couriers', warnings.length === 3 && ['body-paper', 'insignia-circle', 'body-neutral'].every((k) => warnings.filter((w) => w.includes(`"${k}"`)).length === 1), warnings)
  const network = await p.eval(`performance.getEntriesByType('resource').filter((r) => r.name.includes('courier-spike-missing-')).map((r) => r.responseStatus)`)
  check('the two missing bodies got no response at all (blocked: status 0)', network.length === 2 && network.every((s) => s === 0), network)

  // ---- Unmounting cleans up; remounting reuses the cache ----
  await p.waitFor(`[...document.querySelectorAll('[data-testid=mount-group] .courier')].every((el) => el.dataset.courier === 'ready')`, 10000)
  const mounted = { listeners: await spike('loaders.mount.listenerCount()'), images: await spike('loaders.mount.imagesCreated()') }
  check('mounted: four couriers, seven subscriptions (two each, one for the neutral), five sheets loaded', mounted.listeners === 7 && mounted.images === 5, mounted)
  await p.click(`document.querySelector('[data-testid=toggle-mount]')`)
  const removed = { group: await p.eval(`!!document.querySelector('[data-testid=mount-group]')`), listeners: await spike('loaders.mount.listenerCount()') }
  check('removed: the couriers are gone and every subscription with them', !removed.group && removed.listeners === 0, removed)
  await p.click(`document.querySelector('[data-testid=toggle-mount]')`)
  const back = { couriers: await couriers('mount-group'), listeners: await spike('loaders.mount.listenerCount()'), images: await spike('loaders.mount.imagesCreated()') }
  check('put back: drawn from the cached sheets at once, with no new load', back.couriers.every((c) => c.state === 'ready') && back.listeners === 7 && back.images === 5, back)

  // ---- Requests and console ----
  const requests = await p.eval(`performance.getEntriesByType('resource').filter((r) => r.initiatorType === 'img' && /sprites\\/courier\\/[a-z-]+\\.png$/.test(r.name)).map((r) => r.name.split('/').pop())`)
  const perFile = requests.reduce((acc, n) => ((acc[n] = (acc[n] ?? 0) + 1), acc), {})
  check('every courier sheet is fetched as an image once, though four loaders use them', Object.keys(perFile).length === 10 && Object.values(perFile).every((n) => n === 1), perFile)
  const unexpected = p.problems.filter((x) => !warnings.includes(x))
  check('nothing else in the console: no React warnings, no errors, no exceptions', unexpected.length === 0, unexpected)

  // ---- Pixels, insignia and lamp, read back from screenshots ----
  async function measure(dpr) {
    await load(dpr)
    await p.waitFor(`[...document.querySelectorAll('[data-testid^=courier-]')].every((el) => el.querySelector('.courier')?.dataset.courier === 'ready')`, 10000)
    const height = await p.eval('Math.ceil(document.documentElement.scrollHeight)')
    await p.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height, deviceScaleFactor: dpr, mobile: false })
    await p.eval('document.fonts.ready')
    await p.sleep(300)
    const items = await p.eval(`[...document.querySelectorAll('[data-testid^=courier-]')].map((el) => {
      const c = el.querySelector('.courier'); const r = c.getBoundingClientRect()
      const panel = el.closest('[data-testid^=review-]')
      return { id: el.dataset.testid, colour: c.dataset.colour ?? null, symbol: c.dataset.symbol ?? null, x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height, bg: getComputedStyle(panel).backgroundColor, rendering: [...c.querySelectorAll('img')].map((i) => getComputedStyle(i).imageRendering) }
    })`)
    const { data } = await p.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    const shot = decodePng(Buffer.from(data, 'base64'))
    return items.map((item) => {
      const scale = item.w / FW
      const bg = item.bg.match(/\d+/g).slice(0, 3).map(Number)
      const body = BODIES[item.colour ?? 'neutral']
      const ins = item.symbol ? INSIGNIA[item.symbol] : null
      const X0 = Math.round(item.x * dpr), Y0 = Math.round(item.y * dpr), w = Math.round(item.w * dpr), h = Math.round(item.h * dpr)
      const aligned = Number.isInteger(item.x * dpr) && Number.isInteger(item.y * dpr) && Number.isInteger(item.w * dpr)
      const shotAt = (X, Y) => shot.rgba.slice(((Y0 + Y) * shot.width + X0 + X) * 4, ((Y0 + Y) * shot.width + X0 + X) * 4 + 3)
      const expectedAt = (sx, sy) => (ins && px(ins, sx, sy)[3] === 255 ? px(ins, sx, sy) : px(body, sx, sy)[3] === 255 ? px(body, sx, sy) : bg)
      let mismatched = 0
      let brightest = { lum: -1, X: 0, Y: 0, c: null }
      for (let Y = 0; Y < h; Y++) {
        for (let X = 0; X < w; X++) {
          const got = shotAt(X, Y)
          if (!same3(got, expectedAt(Math.floor((X * FW) / w), Math.floor((Y * FH) / h)))) mismatched += 1
          const lum = got[0] * 0.2126 + got[1] * 0.7152 + got[2] * 0.0722
          if (lum > brightest.lum) brightest = { lum, X, Y, c: [...got] }
        }
      }
      // The insignia read back: the colour at the centre of each of its 25 cells, stitched or not.
      let identified = null
      let margin = null
      if (item.symbol) {
        const read = new Set()
        for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) if (same3(shotAt(Math.floor((BOX.x + i + 0.5) * scale * dpr), Math.floor((BOX.y + j + 0.5) * scale * dpr)), hex(INSIGNIA_COLOUR))) read.add(`${i},${j}`)
        const distances = SYMBOLS.map((s) => ({ s, d: [...read].filter((k) => !TEMPLATES[s].has(k)).length + [...TEMPLATES[s]].filter((k) => !read.has(k)).length })).sort((a, b) => a.d - b.d)
        identified = distances[0].d < distances[1].d ? distances[0].s : null
        margin = distances[1].d - distances[0].d
      }
      const coreX = Math.floor(brightest.X / (scale * dpr)), coreY = Math.floor(brightest.Y / (scale * dpr))
      const lampOk = same3(brightest.c, CORE) && coreX >= LAMP.left && coreX <= LAMP.right && coreY >= LAMP.top && coreY <= LAMP.bottom
      // The features, read back from the screen: every source pixel of each feature shows its own colour.
      const featureOk = Object.fromEntries(Object.entries(FEATURES).map(([name, cells]) => [name, cells.every(([sx, sy, c]) => same3(shotAt(Math.floor((sx + 0.5) * scale * dpr), Math.floor((sy + 0.5) * scale * dpr)), c))]))
      return { id: item.id, scale, symbol: item.symbol, aligned, pixels: w * h, mismatched, identified, margin, lampOk, featureOk, rendering: item.rendering }
    })
  }

  for (const dpr of [1, 2]) {
    const results = await measure(dpr)
    check(`DPR ${dpr}: 84 review couriers measured (21 at 1×, 2× and 4× on darkness, 21 at 2× on stone)`, results.length === 84, results.length)
    check(`DPR ${dpr}: every courier sits on whole CSS and device pixels, drawn with image-rendering: pixelated`, results.every((r) => r.aligned && r.rendering.length >= 1 && r.rendering.every((x) => x === 'pixelated')), results.filter((r) => !r.aligned))
    for (const scale of [1, 2, 4]) {
      const at = results.filter((r) => r.scale === scale)
      check(`DPR ${dpr}, ${scale}×: all ${at.length} couriers match their stacked sheets pixel for pixel (${at.reduce((n, r) => n + r.pixels, 0)} screen pixels)`, at.every((r) => r.mismatched === 0), at.filter((r) => r.mismatched).map((r) => ({ id: r.id, mismatched: r.mismatched })))
      const withInsignia = at.filter((r) => r.symbol)
      check(`DPR ${dpr}, ${scale}×: every insignia read back from the screen is its own symbol (${withInsignia.length} couriers)`, withInsignia.every((r) => r.identified === r.symbol), withInsignia.filter((r) => r.identified !== r.symbol).map((r) => ({ id: r.id, identified: r.identified })))
      check(`DPR ${dpr}, ${scale}×: on every courier the brightest pixel is the lamp's core, inside the lamp`, at.every((r) => r.lampOk), at.filter((r) => !r.lampOk).map((r) => r.id))
      check(`DPR ${dpr}, ${scale}×: on every courier the hood void, paper tag, satchel flap and clasp, and the lantern's glass and flame are all on screen, every pixel`, at.every((r) => Object.values(r.featureOk).every(Boolean)), at.filter((r) => !Object.values(r.featureOk).every(Boolean)).map((r) => ({ id: r.id, featureOk: r.featureOk })))
    }
  }

  // ---- DPR 1.5: measured and reported ----
  const r15 = await measure(1.5)
  const summary = [1, 2, 4].map((scale) => {
    const at = r15.filter((r) => r.scale === scale && r.id.includes('-void-'))
    return { scale, devicePxPerSourcePx: scale * 1.5, mismatchedPixels: at.reduce((n, r) => n + r.mismatched, 0), ofPixels: at.reduce((n, r) => n + r.pixels, 0), insigniaIdentified: `${at.filter((r) => r.symbol && r.identified === r.symbol).length} of ${at.filter((r) => r.symbol).length}`, smallestMargin: Math.min(...at.filter((r) => r.symbol).map((r) => r.margin)), lampBrightest: `${at.filter((r) => r.lampOk).length} of ${at.length}` }
  })
  console.log('DPR 1.5 measurement:', JSON.stringify(summary))
  check('DPR 1.5 measured (reported above)', summary.length === 3, summary)

  // ---- Readability numbers, for the report ----
  const readability = {
    hoodRimOnDarkness: contrast(BODY.H, '#050607'),
    backRimOnDarkness: contrast(BODY.r, '#050607'),
    outlineOnStone: contrast(BODY.o, '#1f2427'),
    strapOnCape: contrast(BODY.t, BODY.h),
    tagOnCoat: contrast(BODY.p, BODY.c),
    pinOnCape: contrast(INSIGNIA_COLOUR, BODY.h),
    hoodRimOnStone: contrast(BODY.H, '#1f2427'),
    lampGlowOnDarkness: contrast(BODY.F, '#050607'),
    lampCoreVsInsignia: contrast(BODY.W, INSIGNIA_COLOUR),
    lampCoreVsAccents: Object.fromEntries(COLOURS.map((c) => [c, contrast(BODY.W, ACCENTS[c].A)])),
    accentOnCoat: Object.fromEntries(COLOURS.map((c) => [c, contrast(ACCENTS[c].A, BODY.c)])),
    coatOnStone: contrast(BODY.c, '#1f2427'),
  }
  console.log('Readability (contrast ratios):', JSON.stringify(readability))
  check('readability numbers reported (above)', true)
  await p.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: 900, deviceScaleFactor: 1, mobile: false })
})
