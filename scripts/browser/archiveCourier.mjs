// Browser check for the courier on the client's recording (archive integration). See cdp.mjs for how to run it.
// It starts from an empty browser store, registers an agent, runs a test with a fixed seed, and clears the store again.
//
// It checks, on the real page:
//   - the archive is drawn from the atlas, 20 × 14 tiles of 80px at 1440, 64px at 1024 and 768, 32px on phones, and is
//     seen through a camera window of at most 12 × 8 tiles that is smaller than the archive both ways;
//   - the camera follows the courier: each room it walks into is a different view, and the courier stays in the window;
//   - the grid's tracks and the courier's position share one whole-pixel tile size, on every width above 30rem;
//   - the courier stands bottom-centred on the tile the agent observed itself on, at the first, middle and last turns,
//     and follows the recording when it steps; it is never clipped and never makes the frame scroll;
//   - at 1440 × 900 the scene, the courier and the playback controls are in view, for a completed and a restored run;
//   - it matches its sprite sheets pixel for pixel, in the client's saved appearance;
//   - on phones (30rem and below) it is drawn at 1× on 32px tiles (its own size); nothing scrolls sideways;
//   - an atlas that fails to load gives the existing CSS tiles, with one warning;
//   - a restored run shows the neutral courier; a courier sheet that fails to load gives the existing AgentMark;
//   - the developer map, the developer replay and the results gain no courier.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodePng } from '../sprites/png.mjs'
import { $, layoutProbe, openPage, runChecks } from './cdp.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')
const AGENT_KEY = 'haunted-bench:agent'
const PROFILE = { version: 1, name: 'Night Clerk', personality: 'methodical', look: { colour: 'verdigris', symbol: 'diamond' } }
const SEED = 1234567
const sheet = (name) => decodePng(readFileSync(join(ROOT, `src/assets/sprites/courier/${name}.png`)))
const BODY = sheet('body-verdigris')
const PIN = sheet('insignia-diamond')
const px = (p, x, y) => p.rgba.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)

await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1440, 900)
  const turn = () => p.eval(`Number(document.querySelector('[data-testid=recording]')?.dataset.turn)`)
  const lastTurn = () => p.eval(`Number(document.querySelector('[data-testid=recording]')?.dataset.lastTurn)`)
  const slider = `document.querySelector('[data-testid=recording] input[type=range]')`
  const pause = async () => {
    if (await p.eval(`!!document.querySelector('.playback [aria-label=Pause]')`)) await p.click(`document.querySelector('.playback [aria-label=Pause]')`)
  }
  const goTo = async (target) => {
    await pause()
    const last = await lastTurn()
    await p.eval(`(${slider}).focus()`)
    if (target <= last / 2) { await p.press('Home'); await p.press('ArrowRight', target) } else { await p.press('End'); await p.press('ArrowLeft', last - target) }
    await p.sleep(200)
  }
  const ready = () => p.waitFor(`document.querySelector('[data-testid=recording-map]')?.dataset.atlas === 'ready' && [...document.querySelectorAll('[data-testid=recording-courier] .courier')].every((c) => c.dataset.courier === 'ready')`, 10000)
  /** Everything about the camera window, the world and the courier on this turn, measured on the page. */
  const measure = () =>
    p.eval(`(() => {
      const map = document.querySelector('[data-testid=recording-map]')
      const world = map.querySelector('.scene__world')
      const grid = map.querySelector('.scene__grid')
      const board = map.closest('.recording__frame')
      const courier = map.querySelector('[data-testid=recording-courier]')
      const box = courier && [...courier.querySelectorAll('.courier')].find((el) => el.offsetParent !== null)
      const marker = map.querySelector('[data-marker=agent]')
      const r = (el) => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, right: b.right, bottom: b.bottom } }
      const tracks = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').map(parseFloat) : []
      const rows = grid ? getComputedStyle(grid).gridTemplateRows.split(' ').map(parseFloat) : []
      return {
        tracks: [...new Set(tracks)], rows: [...new Set(rows)], columns: tracks.length, rowCount: rows.length,
        atlas: map.dataset.atlas, zone: map.dataset.zone ?? null, scene: r(map), world: r(world), transform: getComputedStyle(world).left + ' ' + getComputedStyle(world).top,
        controls: r(document.querySelector('[data-testid=recording] .playback')), vh: innerHeight, vw: innerWidth,
        grid: grid ? r(grid) : null, board: { ...r(board), scrollW: board.scrollWidth, clientW: board.clientWidth },
        courier: courier ? { x: Number(courier.dataset.x), y: Number(courier.dataset.y), display: getComputedStyle(courier).display, rect: box ? r(box) : null, state: box?.dataset.courier, colour: box?.dataset.colour ?? null, mark: !!box?.querySelector('.agent-mark'), scale: box ? Math.round(box.getBoundingClientRect().width / 32) : 0 } : null,
        marker: marker ? { x: Number(marker.dataset.x), y: Number(marker.dataset.y), rect: r(marker), visibility: getComputedStyle(marker.querySelector('.scene__agent-dot')).visibility } : null,
      }
    })()`)
  /** After a step or a seek: the glide and the camera's easing have come to rest. */
  const settle = () => p.sleep(800)
  // ---- A test with a fixed seed, so every run measures the same recording ----
  await p.open('#/')
  await p.eval('localStorage.clear()')
  await p.eval(`localStorage.setItem(${JSON.stringify(AGENT_KEY)}, ${JSON.stringify(JSON.stringify(PROFILE))})`)
  await p.open('#/missions/null-archive')
  await p.eval(`crypto.getRandomValues = (array) => { array[0] = ${SEED}; return array }`)
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`location.hash === '#/recording'`, 30000)
  await p.sleep(300)

  const inView = (b, m) => b.x >= 0 && b.y >= 0 && b.right <= m.vw && b.bottom <= m.vh
  const inside = (b, s) => b.x >= s.x - 0.5 && b.y >= s.y - 0.5 && b.right <= s.right + 0.5 && b.bottom <= s.bottom + 0.5
  // On opening (no scrolling yet), once the agent is on the map: everything that matters is in view.
  await goTo(1)
  await p.eval('scrollTo(0, 0)')
  await ready()
  await settle()
  const opening = await measure()
  check('1440 × 900, as the recording opens: the scene, the courier and the playback controls are all in view', inView(opening.scene, opening) && inView(opening.courier.rect, opening) && inView(opening.controls, opening), { scene: opening.scene, courier: opening.courier.rect, controls: opening.controls })

  // ---- The camera window, the courier on its tile, at three widths ----
  for (const [width, wantTile, wantScale] of [[1440, 80, 2], [1024, 64, 2], [768, 64, 2], [390, 32, 1], [375, 32, 1], [320, 32, 1]]) {
    await p.viewport(width, 900)
    await p.sleep(300)
    const last = await lastTurn()
    for (const [name, target] of [['first', 1], ['middle', Math.floor(last / 2)], ['last', last]]) {
      await goTo(target)
      await ready()
      await settle()
      const m = await measure()
      const tile = m.tracks[0]
      check(`${width}px, ${name} turn: the archive is drawn from the atlas, 20 × 14 tiles of ${wantTile}px, in whole-pixel tracks`, m.atlas === 'ready' && tile === wantTile && m.tracks.length === 1 && m.rows.length === 1 && m.rows[0] === tile && m.columns === 20 && m.rowCount === 14, { atlas: m.atlas, tracks: m.tracks, rows: m.rows })
      check(`${width}px, ${name} turn: the camera window is at most 12 × 8 tiles and smaller than the archive both ways (the archive never fits)`, m.scene.w <= 12 * tile + 0.5 && m.scene.h === 8 * tile && m.world.w === 20 * tile && m.world.h === 14 * tile && m.scene.w < m.world.w && m.scene.h < m.world.h, { scene: m.scene, world: m.world })
      const t = m.marker
      const c = m.courier
      check(`${width}px, ${name} turn: the courier is on the tile the agent observed itself on, at ${wantScale}×`, c && t && c.x === t.x && c.y === t.y && c.scale === wantScale, { courier: c && [c.x, c.y, c.scale], marker: t && [t.x, t.y] })
      const cw = 32 * wantScale
      check(`${width}px, ${name} turn: bottom-centred on that tile (feet on its bottom edge), a whole number of pixels from the archive's grid`, Math.abs(c.rect.x - (t.rect.x + (tile - cw) / 2)) < 0.01 && Math.abs(c.rect.bottom - t.rect.bottom) < 0.01 && Number.isInteger(c.rect.x - m.grid.x) && Number.isInteger(c.rect.y - m.grid.y), { courier: c.rect, tile: t.rect, grid: m.grid })
      check(`${width}px, ${name} turn: the camera keeps the courier inside its window, drawn in the client's appearance; the frame does not scroll`, inside(c.rect, m.scene) && c.state === 'ready' && c.colour === 'verdigris' && m.board.scrollW <= m.board.clientW, { courier: c.rect, scene: m.scene, board: m.board })
      check(`${width}px, ${name} turn: the dot under the courier stays hidden`, t.visibility === 'hidden', t.visibility)
      const layout = await p.eval(layoutProbe)
      check(`${width}px, ${name} turn: no horizontal overflow, nothing spills`, layout.scrollW === layout.vw && layout.offscreen.length === 0 && layout.spilled.length === 0, layout)
      if (name === 'middle' && width >= 1024) {
        // Pixel for pixel: every opaque pixel of the courier on screen is its body or pin sheet's pixel, at its scale.
        await p.eval(`document.querySelector('[data-testid=recording-courier]').scrollIntoView({ block: 'center' })`)
        await p.sleep(200)
        const r = (await measure()).courier.rect
        const box = { x: Math.round(r.x), y: Math.round(r.y) }
        const { data } = await p.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
        const shot = decodePng(Buffer.from(data, 'base64'))
        let mismatched = 0, compared = 0
        for (let y = 0; y < 48; y++) for (let x = 0; x < 32; x++) {
          const pin = px(PIN, x, y), body = px(BODY, x, y)
          const want = pin[3] === 255 ? pin : body[3] === 255 ? body : null
          if (!want) continue
          for (let dy = 0; dy < wantScale; dy++) for (let dx = 0; dx < wantScale; dx++) {
            compared += 1
            const got = px(shot, box.x + x * wantScale + dx, box.y + y * wantScale + dy)
            if (got[0] !== want[0] || got[1] !== want[1] || got[2] !== want[2]) mismatched += 1
          }
        }
        check(`${width}px: the courier matches its sprite sheets pixel for pixel at ${wantScale}× (${compared} screen pixels)`, compared > 2000 && mismatched === 0, { compared, mismatched })
      }
    }
    // It follows the recording: one step on, it is on the new observed tile, still inside the window.
    await goTo(Math.floor(last / 2))
    await p.click(`document.querySelector('.playback [aria-label="Next turn"]')`)
    await settle()
    const step = await measure()
    check(`${width}px: one step on (turn ${await turn()}), the courier is on that turn's observed tile, inside the window`, step.courier.x === step.marker.x && step.courier.y === step.marker.y && inside(step.courier.rect, step.scene), { courier: [step.courier.x, step.courier.y], marker: [step.marker.x, step.marker.y] })
  }

  // ---- The camera follows the courier from room to room ----
  // In this run the agent leaves the Index Hall for the Stacks on turn 20, and the Stacks for the Forgotten Wing on 35.
  await p.viewport(1440, 900)
  await p.sleep(300)
  const rooms = []
  for (const target of [12, 26, 44, 95]) {
    await goTo(target)
    await settle()
    const m = await measure()
    rooms.push({ turn: target, zone: m.zone, transform: m.transform, courier: m.courier.rect, scene: m.scene })
  }
  check('the camera moves with the courier: four rooms, four different views of the archive, the courier inside the window each time', new Set(rooms.map((r) => r.zone)).size === 4 && new Set(rooms.map((r) => r.transform)).size === 4 && rooms.every((r) => inside(r.courier, r.scene)), rooms.map((r) => [r.turn, r.zone, r.transform]))

  // ---- Motion: the scene is still; light, mood and the courier change only when the turn does ----
  await p.viewport(1440, 900)
  await p.sleep(200)
  for (const value of ['no-preference', 'reduce']) {
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] })
    await goTo(14)
    await p.sleep(300)
    // Turn 14 of this run is a Redactor turn: with motion allowed, its interference flickers once and its warning lamp
    // blinks; the ambient lights (tube flicker, the terminal, the vault lamp), the dust in the lantern light and the
    // glide between positions are decoration and may run. Nothing else moves.
    const moving = await p.eval(`document.querySelector('[data-testid=recording]').getAnimations({ subtree: true }).map((a) => { const t = a.effect.getComputedTiming(); return { target: String(a.effect.target?.className), iterations: t.iterations, duration: t.duration } })`)
    if (value === 'reduce') check('prefers-reduced-motion: reduce: nothing in the recording is animated', moving.length === 0, moving)
    else {
      const AMBIENT = /^(scene__glow scene__glow--(tube|green|red)|scene__motes|recording__overlay-lamp)$/
      const ONCE = /^(scene__interference|scene__apparition|scene__caption|recording__overlay-alert|recording__screen|scene( |$))/
      check('prefers-reduced-motion: no-preference: only the ambient lights and dust loop; the interference, arrival and glide run once, briefly', moving.every((m) => AMBIENT.test(m.target) || (ONCE.test(m.target) && m.iterations === 1 && m.duration <= 2000)), moving)
    }
  }
  await p.send('Emulation.setEmulatedMedia', { features: [] })

  // ---- A restored run: the neutral courier ----
  await p.viewport(1440, 900)
  await p.open('#/recording')
  await p.waitFor(`document.querySelector('[data-testid=run-origin]')?.dataset.origin === 'restored'`, 30000)
  await goTo(5)
  await ready()
  await p.eval('scrollTo(0, 0)')
  await p.sleep(200)
  const restoredView = await measure()
  const restored = restoredView.courier
  check('a restored run: the neutral courier, with no colour or symbol', restored.state === 'ready' && restored.colour === null, restored)
  check('a restored run at 1440 × 900: the scene, the courier and the playback controls are all in view', inView(restoredView.scene, restoredView) && inView(restored.rect, restoredView) && inView(restoredView.controls, restoredView), { scene: restoredView.scene, courier: restored.rect, controls: restoredView.controls })

  // ---- The developer views and the results: no courier ----
  for (const hash of ['#/dev/map', '#/dev/replay', '#/results']) {
    await p.open(hash)
    if (hash === '#/dev/replay') { await p.type($('#run-seed'), '7'); await p.click(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Run and replay')`); await p.waitFor(`document.querySelector('.replay')`) }
    await p.sleep(300)
    const found = await p.eval(`document.querySelectorAll('.recording-courier, .courier, .scene, .minimap').length`)
    check(`${hash} gains no courier, scene or field map`, found === 0, found)
  }

  // ---- A courier sheet that cannot load: the existing AgentMark ----
  // The block starts only once the app has loaded: in development the sheet's address also names the small module that
  // imports it, and blocking that would stop the app itself. The image request comes later, when the courier is drawn.
  await p.goto('about:blank')
  await p.open('#/missions/null-archive')
  const before = p.problems.length
  await p.send('Network.enable')
  await p.send('Network.setBlockedURLs', { urls: ['*sprites/courier/body-verdigris.png'] })
  await p.eval(`crypto.getRandomValues = (array) => { array[0] = ${SEED}; return array }`)
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`location.hash === '#/recording'`, 30000)
  await goTo(5)
  await p.waitFor(`document.querySelector('[data-testid=recording-courier] .courier')?.dataset.courier === 'fallback' && !!document.querySelector('[data-testid=recording-courier] .agent-mark')`, 10000)
  await p.sleep(800)
  const failed = (await measure()).courier
  check('a body sheet that cannot load: the courier is the AgentMark in the client’s colour, not a half-drawn figure', failed.state === 'fallback' && failed.mark && failed.colour === 'verdigris', failed)
  const since = p.problems.slice(before)
  const warnings = since.filter((x) => x.startsWith('console.warning'))
  check('one warning for the failed sheet, and nothing else in the console', warnings.length === 1 && warnings[0].includes('"body-verdigris"') && since.length === 1, since)
  check('nothing in the console before the deliberate failure', before === 0, p.problems.slice(0, before))
  await p.send('Network.setBlockedURLs', { urls: [] })

  // ---- An atlas that cannot load: the existing CSS tiles ----
  await p.goto('about:blank')
  await p.open('#/missions/null-archive')
  const beforeAtlas = p.problems.length
  await p.send('Network.setBlockedURLs', { urls: ['*sprites/archive/atlas.png'] })
  await p.eval(`crypto.getRandomValues = (array) => { array[0] = ${SEED}; return array }`)
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`location.hash === '#/recording'`, 30000)
  await goTo(5)
  await p.waitFor(`document.querySelector('[data-testid=recording-map]')?.dataset.atlas === 'fallback'`, 10000)
  await p.sleep(800)
  const fallback = await p.eval(`(() => { const map = document.querySelector('[data-testid=recording-map]'); return { atlas: map.dataset.atlas, grid: !!map.querySelector('.tile-grid'), sceneTiles: map.querySelectorAll('.scene__tile').length, tiles: map.querySelectorAll('.tile-grid > *').length } })()`)
  check('an atlas that cannot load: the existing CSS tiles, all 280 of them, and no half-drawn scene', fallback.atlas === 'fallback' && fallback.grid && fallback.sceneTiles === 0 && fallback.tiles === 280, fallback)
  const sinceAtlas = p.problems.slice(beforeAtlas)
  check('one warning for the failed atlas, and nothing else in the console', sinceAtlas.length === 1 && sinceAtlas[0].includes('"atlas"'), sinceAtlas)
  await p.send('Network.setBlockedURLs', { urls: [] })

  await p.eval('localStorage.clear()')
})
