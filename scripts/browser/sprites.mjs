// Browser check for the sprite pipeline spike (visual stage V3), on the development page /sprite-spike.html.
// See cdp.mjs for how to run it (the app must be served by `npx vite`, which also serves the spike page).
//
// It checks, in a real page with React really subscribing and re-rendering:
//   - the switch from the CSS tile to the picture when a held-back sprite is released (six tiles, one preload);
//   - that a failed request (the check blocks the file's address), a missing file the development server answers with
//     its HTML page, and data that is not an image all leave CSS tiles, with exactly one warning each;
//   - that removing tiles removes their subscriptions, and that putting them back reuses the cached result;
//   - crispness: at device pixel ratios 1 and 2, every screen pixel of every sprite tile equals the nearest-neighbour
//     enlargement of its source file, exactly (no smoothing, no blur, no colour that is not in the file);
//   - at device pixel ratio 1.5 the same comparison is measured and reported, not required (see the report).
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodePng } from '../sprites/png.mjs'
import { BASE_URL, openPage, runChecks } from './cdp.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')
const PAGE = new URL('sprite-spike.html', BASE_URL).href
const SOURCE = Object.fromEntries(['floor', 'wall', 'door'].map((key) => [key, decodePng(readFileSync(join(ROOT, `src/assets/sprites/placeholder/${key}.png`)))]))
const WIDTH = 1200
const HEIGHT = 1500

const tilesProbe = (selector) => `[...document.querySelectorAll(${JSON.stringify(selector)})].map((el) => {
  const r = el.getBoundingClientRect()
  return { key: el.dataset.spriteKey, sprite: el.dataset.sprite, x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height, rendering: getComputedStyle(el).imageRendering }
})`

await runChecks(async (check) => {
  const p = await openPage()
  const setDpr = (dpr) => p.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: dpr, mobile: false })
  // A real network failure for the "missing" sprite. (Vite's development server answers any unknown path with its HTML
  // page and status 200, so it never gives a 404; the "notAnImage" case covers that answer.)
  await p.send('Network.enable')
  await p.send('Network.setBlockedURLs', { urls: ['*sprite-spike-missing-tile.png'] })
  const load = async () => {
    await p.goto('about:blank')
    await p.goto(PAGE)
    await p.waitFor(`window.__spriteSpike`)
  }
  const spike = (expr) => p.eval(`window.__spriteSpike.${expr}`)
  const states = (testid) => p.eval(`[...document.querySelectorAll('[data-testid=${testid}] [data-sprite]')].map((el) => el.dataset.sprite)`)

  // ---- The loading-to-ready switch, with loading held back ----
  await setDpr(1)
  await load()
  await p.eval('window.__noReload = true')
  await p.waitFor(`['floor', 'wall', 'door'].every((k) => window.__spriteSpike.loaders.shared.getStatus(k) === 'ready')`, 10000)
  await p.sleep(500) // time enough for a decode that was not held back
  const before = { tiles: await states('held'), images: await spike('loaders.held.imagesCreated()'), listeners: await spike(`loaders.held.listenerCount('floor')`), status: await spike(`loaders.held.getStatus('floor')`) }
  check('held: all six tiles show the CSS tile while their sprite is held back', before.tiles.length === 6 && before.tiles.every((s) => s === 'fallback') && before.status === 'loading', before)
  check('held: the six tiles share one preload (one image created), with six live subscriptions', before.images === 1 && before.listeners === 6, before)
  const cssTile = await p.eval(`(() => { const el = document.querySelector('[data-testid=held] [data-sprite]'); return { tag: el.tagName, cls: el.className, size: el.getBoundingClientRect().width, bg: getComputedStyle(el).backgroundColor } })()`)
  check('held: the fallback is the existing CSS floor tile, at the sprite size (32px at 2×)', cssTile.tag === 'DIV' && cssTile.cls === 'tile tile--floor' && cssTile.size === 32, cssTile)
  await spike('release()')
  await p.waitFor(`[...document.querySelectorAll('[data-testid=held] [data-sprite]')].every((el) => el.dataset.sprite === 'ready')`, 10000)
  const after = { tiles: await states('held'), images: await spike('loaders.held.imagesCreated()'), tags: await p.eval(`[...document.querySelectorAll('[data-testid=held] [data-sprite]')].map((el) => el.tagName).join()`), reload: !(await p.eval('window.__noReload === true')) }
  check('held, after release: all six switch to the picture, still from one image, without a reload', after.tiles.every((s) => s === 'ready') && after.tags === 'IMG,IMG,IMG,IMG,IMG,IMG' && after.images === 1 && !after.reload, after)

  // ---- Failures ----
  await p.waitFor(`['missing', 'notAnImage', 'corrupt'].every((k) => window.__spriteSpike.loaders.failure.getStatus(k) === 'failed')`, 10000)
  await p.sleep(300)
  const failures = await p.eval(`['failure-missing', 'failure-corrupt', 'no-sprite', 'failure-not-an-image'].map((id) => { const el = document.querySelector('[data-testid=' + id + '] [data-sprite]'); return { id, sprite: el.dataset.sprite, tag: el.tagName, cls: el.className } })`)
  check('a failed request (blocked) leaves the CSS door tile', failures[0].sprite === 'fallback' && failures[0].cls === 'tile tile--door', failures[0])
  check("a missing file answered with the server's HTML page leaves the CSS floor tile", failures[3].sprite === 'fallback' && failures[3].cls === 'tile tile--floor', failures[3])
  check('data that is not an image leaves the CSS wall tile', failures[1].sprite === 'fallback' && failures[1].cls === 'tile tile--wall', failures[1])
  check('a tile kind with no sprite (shelf) is its CSS tile', failures[2].sprite === 'fallback' && failures[2].cls === 'tile tile--shelf', failures[2])
  const warnings = p.problems.filter((x) => x.startsWith('console.warning'))
  check('exactly one warning for each failed sprite, though onerror and decode() both report every failure', warnings.length === 3 && ['missing', 'notAnImage', 'corrupt'].every((k) => warnings.filter((w) => w.includes(`"${k}"`)).length === 1), warnings)

  // ---- Unmounting cleans up; remounting reuses the cached result ----
  await p.waitFor(`[...document.querySelectorAll('[data-testid=mount-group] [data-sprite]')].every((el) => el.dataset.sprite === 'ready')`, 10000)
  const mounted = { listeners: await spike('loaders.mount.listenerCount()'), images: await spike('loaders.mount.imagesCreated()') }
  check('mounted: four tiles, four subscriptions, three images (floor, wall, door)', mounted.listeners === 4 && mounted.images === 3, mounted)
  await p.click(`document.querySelector('[data-testid=toggle-mount]')`)
  const removed = { group: await p.eval(`!!document.querySelector('[data-testid=mount-group]')`), listeners: await spike('loaders.mount.listenerCount()') }
  check('removed: the tiles are gone and every subscription with them', !removed.group && removed.listeners === 0, removed)
  await p.click(`document.querySelector('[data-testid=toggle-mount]')`)
  const back = { tiles: await states('mount-group'), listeners: await spike('loaders.mount.listenerCount()'), images: await spike('loaders.mount.imagesCreated()') }
  check('put back: drawn from the cached pictures at once, with no new image', back.tiles.length === 4 && back.tiles.every((s) => s === 'ready') && back.listeners === 4 && back.images === 3, back)

  // ---- Requests ----
  // Image requests only: in development Vite also serves each imported PNG as a small JavaScript module (?import) that
  // exports its address; those are script requests, made once, and are not image fetches.
  const requests = await p.eval(`performance.getEntriesByType('resource').filter((r) => /sprites\\/placeholder\\/(floor|wall|door)\\.png/.test(r.name)).map((r) => ({ name: r.name, by: r.initiatorType }))`)
  const perFile = Object.fromEntries(['floor', 'wall', 'door'].map((k) => [k, requests.filter((r) => r.by === 'img' && r.name.endsWith(`/${k}.png`)).length]))
  check('each placeholder image is fetched once, though three loaders (shared, held, mounting) use it', Object.values(perFile).every((n) => n === 1), { perFile, requests })
  // What happened on the network: the blocked file got no response at all (status 0), while the unknown path completed
  // with the server's HTML page. (Chrome logs nothing to the console for a request blocked through DevTools.)
  const network = await p.eval(`(() => {
    const entries = performance.getEntriesByType('resource')
    const of = (part) => entries.filter((r) => r.name.includes(part)).map((r) => ({ status: r.responseStatus, type: r.initiatorType }))
    return { blocked: of('sprite-spike-missing-tile.png'), unknown: of('sprite-spike-unknown-tile.png') }
  })()`)
  check("the blocked file got no response (status 0), and the unknown path came back as the server's 200 HTML page", network.blocked.length === 1 && network.blocked[0].status === 0 && network.unknown.length === 1 && network.unknown[0].status === 200, network)
  const consoleErrors = p.problems.filter((x) => x.startsWith('log.error'))
  check('no request failed with an error in the console', consoleErrors.length === 0, consoleErrors)
  const unexpected = p.problems.filter((x) => !warnings.includes(x) && !consoleErrors.includes(x))
  check('nothing else in the console: no React warnings, no errors, no exceptions', unexpected.length === 0, unexpected)

  // ---- Crispness ----
  /** Compares each sprite tile on screen with its source file, scaled by nearest neighbour. */
  async function measure(dpr) {
    await setDpr(dpr)
    await load()
    await spike('release()')
    await p.waitFor(`[...document.querySelectorAll('[data-testid^=scale-] [data-sprite], [data-testid=patch] [data-sprite], [data-testid=held] [data-sprite]')].every((el) => el.dataset.sprite === 'ready')`, 10000)
    await p.eval('document.fonts.ready')
    await p.sleep(200)
    const tiles = [
      ...(await p.eval(tilesProbe('[data-testid^=scale-] [data-sprite]'))),
      ...(await p.eval(tilesProbe('[data-testid=patch] [data-sprite]'))),
      ...(await p.eval(tilesProbe('[data-testid=held] [data-sprite]'))),
    ]
    const { data } = await p.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    const shot = decodePng(Buffer.from(data, 'base64'))
    const results = []
    for (const t of tiles) {
      const src = SOURCE[t.key]
      const scale = t.w / 16
      const devX = t.x * dpr, devY = t.y * dpr, devW = t.w * dpr, devH = t.h * dpr
      const aligned = Number.isInteger(t.x) && Number.isInteger(t.y) && Number.isInteger(devX) && Number.isInteger(devY) && Number.isInteger(devW)
      let mismatched = 0
      const foreign = new Set()
      const palette = new Set()
      for (let i = 0; i < 256; i++) palette.add(src.rgba.slice(i * 4, i * 4 + 3).join())
      const x0 = Math.round(devX), y0 = Math.round(devY), w = Math.round(devW), h = Math.round(devH)
      // How wide one source pixel is drawn: on the door's second row, the frame (v) and the plank seams (k) are single
      // source pixels between wood, so the widths of their runs on screen are the drawn widths of single source pixels.
      // At a whole device scale they are all equal; uneven widths mean some source pixels are drawn wider than others.
      const runWidths = new Set()
      if (t.key === 'door') {
        const row = y0 + Math.floor((1.5 * h) / 16)
        const colourAt = (X) => shot.rgba.slice((row * shot.width + x0 + X) * 4, (row * shot.width + x0 + X) * 4 + 3).join()
        const wood = src.rgba.slice((1 * 16 + 1) * 4, (1 * 16 + 1) * 4 + 3).join()
        let run = 0
        for (let X = 0; X <= w; X++) {
          const c = X < w ? colourAt(X) : wood
          if (c !== wood) run += 1
          else if (run > 0) { runWidths.add(run); run = 0 }
        }
      }
      for (let Y = 0; Y < h; Y++) {
        for (let X = 0; X < w; X++) {
          const sx = Math.min(15, Math.floor((X * 16) / w))
          const sy = Math.min(15, Math.floor((Y * 16) / h))
          const want = src.rgba.slice((sy * 16 + sx) * 4, (sy * 16 + sx) * 4 + 3).join()
          const got = shot.rgba.slice(((y0 + Y) * shot.width + x0 + X) * 4, ((y0 + Y) * shot.width + x0 + X) * 4 + 3).join()
          if (got !== want) mismatched += 1
          if (!palette.has(got)) foreign.add(got)
        }
      }
      results.push({ key: t.key, scale, aligned, pixels: w * h, mismatched, foreignColours: foreign.size, rendering: t.rendering, devicePxPerSourcePx: (scale * dpr), runWidths: [...runWidths].sort((a, b) => a - b) })
    }
    return results
  }

  for (const dpr of [1, 2]) {
    const results = await measure(dpr)
    const scales = results.slice(0, 12)
    check(`DPR ${dpr}: 12 scale tiles (floor, wall, door at 1×–4×), 24 patch tiles and 6 held tiles were measured`, scales.length === 12 && results.length === 42, results.length)
    check(`DPR ${dpr}: every tile sits on whole CSS and device pixels`, results.every((r) => r.aligned), results.filter((r) => !r.aligned))
    check(`DPR ${dpr}: every tile is drawn with image-rendering: pixelated`, results.every((r) => r.rendering === 'pixelated'), [...new Set(results.map((r) => r.rendering))])
    for (const s of [1, 2, 3, 4]) {
      const at = scales.filter((r) => r.scale === s)
      check(`DPR ${dpr}, ${s}×: floor, wall and door match their files pixel for pixel (${at.reduce((n, r) => n + r.pixels, 0)} screen pixels, no smoothing, no foreign colours)`, at.length === 3 && at.every((r) => r.mismatched === 0 && r.foreignColours === 0), at)
    }
    const doors = scales.filter((r) => r.key === 'door')
    check(`DPR ${dpr}: every single source pixel is drawn exactly scale × ${dpr} device pixels wide (door frame and seams)`, doors.length === 4 && doors.every((r) => r.runWidths.length === 1 && r.runWidths[0] === r.devicePxPerSourcePx), doors.map((r) => ({ scale: r.scale, runWidths: r.runWidths })))
    const patch = results.slice(12)
    check(`DPR ${dpr}: the map patch and the released held tiles match their files pixel for pixel`, patch.every((r) => r.mismatched === 0 && r.foreignColours === 0), patch.filter((r) => r.mismatched || r.foreignColours))
  }

  // ---- DPR 1.5: measured and reported, not required ----
  const r15 = await measure(1.5)
  const summary = [1, 2, 3, 4].map((s) => {
    const at = r15.slice(0, 12).filter((r) => r.scale === s)
    return { scale: s, devicePxPerSourcePx: s * 1.5, mismatchedPixels: at.reduce((n, r) => n + r.mismatched, 0), ofPixels: at.reduce((n, r) => n + r.pixels, 0), foreignColours: Math.max(...at.map((r) => r.foreignColours)), runWidths: [...new Set(at.flatMap((r) => r.runWidths))].sort((a, b) => a - b), aligned: at.every((r) => r.aligned) }
  })
  console.log('DPR 1.5 measurement:', JSON.stringify(summary))
  check('DPR 1.5 measured (reported above: mismatches against a strict nearest-neighbour grid, foreign colours, and run widths)', summary.length === 4, summary)
  await setDpr(1)
})
