// Browser check for the courier on the client's recording (archive integration). See cdp.mjs for how to run it.
// It starts from an empty browser store, registers an agent, runs a test with a fixed seed, and clears the store again.
//
// It checks, on the real page:
//   - the archive is drawn from its sheets, 48 × 32 squares of 80px (2×) above 36rem and 40px (1×) on phones, and is
//     seen through a camera window of at most 12 × 8 squares that is much smaller than the archive both ways; only the
//     squares near the window are drawn;
//   - the camera follows the courier: each room it walks into is a different view, and the courier stays in the window;
//   - every square and the courier sit on one whole-pixel grid;
//   - the courier stands centred on the square the agent observed itself on, at the first, middle and last turns,
//     and follows the recording when it steps; it is never clipped and never makes the frame scroll;
//   - at 1440 × 900 the scene, the courier and the playback controls are in view, for a completed and a restored run;
//   - it matches its sprite sheets pixel for pixel, in the client's saved appearance;
//   - on phones it is drawn at 1× on 40px squares; nothing scrolls sideways;
//   - the Redactor, glimpsed in the Stacks, stands inside the window with the courier;
//   - a sheet that fails to load gives the existing CSS tiles, with one warning;
//   - a restored run shows the neutral courier; a courier sheet that fails to load gives the existing AgentMark;
//   - the developer map, the developer replay and the results gain no courier.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodePng } from '../sprites/png.mjs'
import { $, layoutProbe, openPage, runChecks } from './cdp.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')
const AGENT_KEY = 'haunted-bench:agent'
const PROFILE = { version: 1, name: 'Night Clerk', personality: 'neutral', look: { colour: 'verdigris', symbol: 'diamond' } }
// Seed 3 with the neutral agent: a finished test that walks through every room (see archiveScene.test.tsx).
const SEED = 3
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
      const tile = map.querySelector('.scene__tile')
      const board = map.closest('.recording__frame')
      const courier = map.querySelector('[data-testid=recording-courier]')
      const box = courier && [...courier.querySelectorAll('.courier')].find((el) => el.offsetParent !== null)
      const marker = map.querySelector('.scene__tile[data-marker=agent]')
      const apparition = map.querySelector('[data-testid=apparition]')
      const r = (el) => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, right: b.right, bottom: b.bottom } }
      const sizes = [...map.querySelectorAll('.scene__tile')].map((el) => el.getBoundingClientRect().width + 'x' + el.getBoundingClientRect().height)
      return {
        sizes: [...new Set(sizes)], drawn: map.querySelectorAll('.scene__tile').length, tile: tile ? tile.getBoundingClientRect().width : 0,
        atlas: map.dataset.atlas, zone: map.dataset.zone ?? null, scene: r(map), world: r(world), transform: getComputedStyle(world).left + ' ' + getComputedStyle(world).top,
        controls: r(document.querySelector('[data-testid=recording] .playback')), vh: innerHeight, vw: innerWidth,
        board: { ...r(board), scrollW: board.scrollWidth, clientW: board.clientWidth },
        courier: courier ? { x: Number(courier.dataset.x), y: Number(courier.dataset.y), display: getComputedStyle(courier).display, rect: box ? r(box) : null, state: box?.dataset.courier, colour: box?.dataset.colour ?? null, mark: !!box?.querySelector('.agent-mark'), scale: box ? Math.round(box.getBoundingClientRect().width / 32) : 0 } : null,
        marker: marker ? { x: Number(marker.dataset.x), y: Number(marker.dataset.y), rect: r(marker) } : null,
        apparition: apparition ? { x: Number(apparition.dataset.x), y: Number(apparition.dataset.y), rect: r(apparition), z: Number(getComputedStyle(apparition).zIndex) } : null,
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
  for (const [width, wantTile, wantScale] of [[1440, 80, 2], [1024, 80, 2], [768, 80, 2], [390, 40, 1], [375, 40, 1], [320, 40, 1]]) {
    await p.viewport(width, 900)
    await p.sleep(300)
    const last = await lastTurn()
    for (const [name, target] of [['first', 1], ['middle', Math.floor(last / 2)], ['last', last]]) {
      await goTo(target)
      await ready()
      await settle()
      const m = await measure()
      const tile = m.tile
      check(`${width}px, ${name} turn: the archive is drawn from its sheets in ${wantTile}px squares, only near the window`, m.atlas === 'ready' && tile === wantTile && m.sizes.length === 1 && m.sizes[0] === `${tile}x${tile}` && m.drawn > 0 && m.drawn <= 20 * 17, { atlas: m.atlas, sizes: m.sizes, drawn: m.drawn })
      check(`${width}px, ${name} turn: the camera window is at most 12 × 8 squares onto a 48 × 32 archive (the archive never fits)`, m.scene.w <= 12 * tile + 0.5 && m.scene.h === 8 * tile && m.world.w === 48 * tile && m.world.h === 32 * tile && m.scene.w * 3 < m.world.w && m.scene.h * 3 < m.world.h, { scene: m.scene, world: m.world })
      const t = m.marker
      const c = m.courier
      check(`${width}px, ${name} turn: the courier is on the tile the agent observed itself on, at ${wantScale}×`, c && t && c.x === t.x && c.y === t.y && c.scale === wantScale, { courier: c && [c.x, c.y, c.scale], marker: t && [t.x, t.y] })
      const cw = 32 * wantScale
      check(`${width}px, ${name} turn: centred on that square, its feet just inside its bottom edge, a whole number of pixels from the archive's grid`, Math.abs(c.rect.x - (t.rect.x + (tile - cw) / 2)) < 0.01 && Math.abs(c.rect.bottom - (t.rect.bottom - 4 * wantScale)) < 0.01 && Number.isInteger(c.rect.x - m.world.x) && Number.isInteger(c.rect.y - m.world.y) && Number.isInteger(t.rect.x - m.world.x), { courier: c.rect, tile: t.rect, world: m.world })
      check(`${width}px, ${name} turn: the camera keeps the courier inside its window, drawn in the client's appearance; the frame does not scroll`, inside(c.rect, m.scene) && c.state === 'ready' && c.colour === 'verdigris' && m.board.scrollW <= m.board.clientW, { courier: c.rect, scene: m.scene, board: m.board })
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
  // In this run the agent reaches the Index Hall on turn 21, the Stacks on 41 and the Forgotten Wing on 76.
  await p.viewport(1440, 900)
  await p.sleep(300)
  const rooms = []
  for (const target of [12, 30, 52, 80]) {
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
    await goTo(29)
    await p.sleep(300)
    // Turn 29 of this run is a Redactor turn: with motion allowed, its interference flickers once, the Redactor flickers
    // into sight once, and the warning lamp blinks; failing lights flicker and the red lamps pulse; the glide between
    // positions is decoration and may run. Nothing else moves.
    const moving = await p.eval(`document.querySelector('[data-testid=recording]').getAnimations({ subtree: true }).map((a) => { const t = a.effect.getComputedTiming(); return { target: String(a.effect.target?.className), iterations: t.iterations, duration: t.duration } })`)
    if (value === 'reduce') check('prefers-reduced-motion: reduce: nothing in the recording is animated', moving.length === 0, moving)
    else {
      const AMBIENT = /^(scene__glow scene__glow--[a-z]+( scene__glow--flicker)?|scene__apparition scene__apparition--watch|recording__overlay-lamp|director__bulb)$/
      const ONCE = /^(scene__ambient|scene__interference|scene__apparition scene__apparition--(appear|leave)|scene__caption|recording__overlay-alert|recording__screen|scene( |$))/
      check('prefers-reduced-motion: no-preference: only the ambient lights and dust loop; the interference, arrival and glide run once, briefly', moving.every((m) => AMBIENT.test(m.target) || (ONCE.test(m.target) && m.iterations === 1 && m.duration <= 2000)), moving)
    }
  }
  await p.send('Emulation.setEmulatedMedia', { features: [] })

  // ---- The Redactor in the Stacks: glimpsed down the aisle, in the window with the courier ----
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  await goTo(45)
  await settle()
  const seen = await measure()
  check('turn 45, in the Stacks: the Redactor stands in the window with the courier, above the darkness', seen.zone === 'stacks' && seen.apparition && inside(seen.apparition.rect, seen.scene) && inside(seen.courier.rect, seen.scene) && seen.apparition.z > 1000, { zone: seen.zone, apparition: seen.apparition, courier: seen.courier.rect })
  await goTo(60)
  await settle()
  const gone = await measure()
  check('turn 60: the glimpse is over, and the camera has moved on', gone.apparition === null && gone.transform !== seen.transform, { apparition: gone.apparition, before: seen.transform, after: gone.transform })
  await p.send('Emulation.setEmulatedMedia', { features: [] })
  // ---- Spectator tools: moments, the discovered map, inspecting a square ----
  await goTo(10)
  // Choose the option as a person would (the value is set and a change event fires, as the browser does).
  await p.eval(`(() => { const s = document.querySelector('[data-testid=moments]'); const o = [...s.options].find((x) => x.textContent.includes('The Stacks')); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await settle()
  const jumped = await measure()
  check('choosing a moment ("The Stacks") jumps the recording there, paused, with the courier in the Stacks', jumped.zone === 'stacks' && !(await p.eval(`!!document.querySelector('.playback [aria-label=Pause]')`)), { zone: jumped.zone, turn: await turn() })
  const beforeNext = await turn()
  await p.click(`document.querySelector('[data-testid=next-moment]')`)
  await settle()
  check('"Next moment" moves forward to a later turn', (await turn()) > beforeNext, { from: beforeNext, to: await turn() })
  await p.click(`document.querySelector('[data-testid=map-toggle]')`)
  await p.sleep(200)
  const mapview = await p.eval(`(() => { const m = document.querySelector('[data-testid=mapview]'); const s = document.querySelector('[data-testid=recording-map]').getBoundingClientRect(); if (!m) return null; const b = m.getBoundingClientRect(); return { inside: b.left >= s.left && b.right <= s.right && b.top >= s.top && b.bottom <= s.bottom, cells: m.querySelectorAll('.minimap__cell').length, pressed: document.querySelector('[data-testid=map-toggle]').getAttribute('aria-pressed') } })()`)
  check('"Discovered map" shows the whole field map over the scene, inside it, and the toggle says it is on', mapview && mapview.inside && mapview.cells === 48 * 32 && mapview.pressed === 'true', mapview)
  await p.click(`document.querySelector('[data-testid=map-toggle]')`)
  await p.sleep(200)
  check('pressed again, the map is hidden', !(await p.eval(`!!document.querySelector('[data-testid=mapview]')`)))
  await p.click(`document.querySelector('.scene__tile[data-marker=agent]')`)
  await p.sleep(200)
  const card = await p.eval(`(() => { const c = document.querySelector('[data-testid=inspection]'); return c && { text: c.innerText, outlined: !!document.querySelector('.scene__tile[data-inspected][data-marker=agent]') } })()`)
  check('clicking the courier’s square opens an inspection card about it, and outlines the square', card && /The courier is standing here/.test(card.text) && card.outlined, card)
  await p.click(`document.querySelector('.recording__inspect-close')`)
  await p.sleep(150)
  check('the card closes', !(await p.eval(`!!document.querySelector('[data-testid=inspection]')`)))
  const layoutTools = await p.eval(layoutProbe)
  check('with the spectator tools, nothing spills at 1440 × 900', layoutTools.scrollW === layoutTools.vw && layoutTools.offscreen.length === 0 && layoutTools.spilled.length === 0, layoutTools)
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

  // ---- A sheet of the archive that cannot load: the existing CSS tiles ----
  await p.goto('about:blank')
  await p.open('#/missions/null-archive')
  const beforeAtlas = p.problems.length
  await p.send('Network.setBlockedURLs', { urls: ['*sprites/archive/ground.png'] })
  await p.eval(`crypto.getRandomValues = (array) => { array[0] = ${SEED}; return array }`)
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`location.hash === '#/recording'`, 30000)
  await goTo(5)
  await p.waitFor(`document.querySelector('[data-testid=recording-map]')?.dataset.atlas === 'fallback'`, 10000)
  await p.sleep(800)
  const fallback = await p.eval(`(() => { const map = document.querySelector('[data-testid=recording-map]'); return { atlas: map.dataset.atlas, grid: !!map.querySelector('.tile-grid'), sceneTiles: map.querySelectorAll('.scene__tile').length, tiles: map.querySelectorAll('.tile-grid > *').length } })()`)
  check('a ground sheet that cannot load: the existing CSS tiles, all 1536 of them, and no half-drawn scene', fallback.atlas === 'fallback' && fallback.grid && fallback.sceneTiles === 0 && fallback.tiles === 1536, fallback)
  const sinceAtlas = p.problems.slice(beforeAtlas)
  check('one warning for the failed sheet, and nothing else in the console', sinceAtlas.length === 1 && sinceAtlas[0].includes('"ground"'), sinceAtlas)
  await p.send('Network.setBlockedURLs', { urls: [] })

  await p.eval('localStorage.clear()')
})
