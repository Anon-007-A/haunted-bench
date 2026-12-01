// Browser check for the courier on the client's recording (archive integration). See cdp.mjs for how to run it.
// It starts from an empty browser store, registers an agent, runs a test with a fixed seed, and clears the store again.
//
// It checks, on the real page:
//   - the grid's tracks and the courier's position share one whole-pixel tile size, on every width above 30rem;
//   - the courier stands bottom-centred on the tile the agent observed itself on, at the first, middle and last turns,
//     and follows the recording when it steps; it is never clipped and never makes the board scroll;
//   - it matches its sprite sheets pixel for pixel, in the client's saved appearance;
//   - on phones (30rem and below) it is not shown, and the existing circle marks the agent instead;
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
  const ready = () => p.waitFor(`document.querySelector('[data-testid=recording-courier] .courier')?.dataset.courier === 'ready'`, 10000)

  /** Everything about the map and the courier on this turn, measured on the page. */
  const measure = () =>
    p.eval(`(() => {
      const map = document.querySelector('[data-testid=recording-map]')
      const grid = map.querySelector('.tile-grid')
      const board = map.closest('.replay__board')
      const courier = map.querySelector('[data-testid=recording-courier]')
      const box = courier?.querySelector('.courier')
      const marker = map.querySelector('[data-marker=agent]')
      const r = (el) => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, right: b.right, bottom: b.bottom } }
      const tracks = getComputedStyle(grid).gridTemplateColumns.split(' ').map(parseFloat)
      const rows = getComputedStyle(grid).gridTemplateRows.split(' ').map(parseFloat)
      return {
        tracks: [...new Set(tracks)], rows: [...new Set(rows)], columns: tracks.length,
        grid: r(grid), board: { ...r(board), scrollW: board.scrollWidth, clientW: board.clientWidth },
        courier: courier ? { x: Number(courier.dataset.x), y: Number(courier.dataset.y), display: getComputedStyle(courier).display, rect: r(box), state: box.dataset.courier, colour: box.dataset.colour ?? null, mark: !!box.querySelector('.agent-mark'), placeholder: !!box.querySelector('.courier__placeholder') } : null,
        marker: marker ? { x: Number(marker.dataset.x), y: Number(marker.dataset.y), rect: r(marker), visibility: getComputedStyle(marker.querySelector('.tile__marker--agent')).visibility } : null,
      }
    })()`)

  // ---- A test with a fixed seed, so every run measures the same recording ----
  await p.open('#/')
  await p.eval('localStorage.clear()')
  await p.eval(`localStorage.setItem(${JSON.stringify(AGENT_KEY)}, ${JSON.stringify(JSON.stringify(PROFILE))})`)
  await p.open('#/missions/null-archive')
  await p.eval(`crypto.getRandomValues = (array) => { array[0] = ${SEED}; return array }`)
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`location.hash === '#/recording'`, 30000)
  await p.sleep(300)

  // ---- Wide screens: the courier on the grid ----
  for (const width of [1440, 1024, 768]) {
    await p.viewport(width, 900)
    await p.sleep(300)
    const last = await lastTurn()
    for (const [name, target] of [['first', 1], ['middle', Math.floor(last / 2)], ['last', last]]) {
      await goTo(target)
      await ready()
      const m = await measure()
      const tile = m.tracks[0]
      check(`${width}px, ${name} turn (${target}): the grid's tracks are one whole-pixel tile size, and its rows the same`, m.tracks.length === 1 && Number.isInteger(tile) && m.rows.length === 1 && m.rows[0] === tile, { tracks: m.tracks, rows: m.rows })
      const t = m.marker
      const c = m.courier
      check(`${width}px, ${name} turn: the courier is on the tile the agent observed itself on (the circle's tile)`, c && t && c.x === t.x && c.y === t.y, { courier: c && [c.x, c.y], marker: t && [t.x, t.y] })
      const expectLeft = m.grid.x + 1 + c.x * tile + Math.floor((tile - 32) / 2)
      const expectBottom = m.grid.y + 1 + (c.y + 1) * tile
      check(`${width}px, ${name} turn: bottom-centred on that tile, computed from the same ${tile}px tile (feet on the tile's bottom edge, centred within half a pixel)`, c.rect.x === expectLeft && c.rect.bottom === expectBottom && Math.abs((c.rect.x + 16) - (t.rect.x + t.rect.w / 2)) <= 0.5 && c.rect.bottom === t.rect.bottom, { courier: c.rect, tile: t.rect, expectLeft, expectBottom })
      // The page may put the whole map at a fractional offset (text above it); the courier must sit a whole number of
      // pixels from the grid, so both land on the same pixels when the browser paints them.
      const offset = { x: c.rect.x - m.grid.x, y: c.rect.y - m.grid.y }
      check(`${width}px, ${name} turn: a whole number of pixels from the grid, drawn, in the client's appearance, never clipped, and the board does not scroll`, Number.isInteger(offset.x) && Number.isInteger(offset.y) && c.state === 'ready' && c.colour === 'verdigris' && c.rect.y >= m.board.y && c.rect.x >= m.board.x && c.rect.right <= m.board.right && m.board.scrollW <= m.board.clientW, { offset, rect: c.rect, board: m.board })
      check(`${width}px, ${name} turn: the circle under the courier is hidden`, t.visibility === 'hidden', t.visibility)
      const layout = await p.eval(layoutProbe)
      check(`${width}px, ${name} turn: no horizontal overflow, nothing spills`, layout.scrollW === layout.vw && layout.offscreen.length === 0 && layout.spilled.length === 0, layout)
      if (name === 'middle') {
        // Pixel for pixel: every opaque pixel of the courier on screen is its body or pin sheet's pixel.
        await p.eval(`document.querySelector('[data-testid=recording-courier]').scrollIntoView({ block: 'center' })`)
        await p.sleep(200)
        const r = (await measure()).courier.rect
        const box = { x: Math.round(r.x), y: Math.round(r.y) } // where the browser paints it: snapped to whole device pixels
        const { data } = await p.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
        const shot = decodePng(Buffer.from(data, 'base64'))
        let mismatched = 0, compared = 0
        for (let y = 0; y < 48; y++) for (let x = 0; x < 32; x++) {
          const pin = px(PIN, x, y), body = px(BODY, x, y)
          const want = pin[3] === 255 ? pin : body[3] === 255 ? body : null
          if (!want) continue
          compared += 1
          const got = px(shot, box.x + x, box.y + y)
          if (got[0] !== want[0] || got[1] !== want[1] || got[2] !== want[2]) mismatched += 1
        }
        check(`${width}px: the courier matches its sprite sheets pixel for pixel (${compared} opaque pixels)`, compared > 500 && mismatched === 0, { compared, mismatched })
      }
    }
    // It follows the recording: one step on, it is on the new observed tile.
    await goTo(Math.floor(last / 2))
    await p.click(`document.querySelector('.playback [aria-label="Next turn"]')`)
    await p.sleep(200)
    const step = await measure()
    check(`${width}px: one step on (turn ${await turn()}), the courier is on that turn's observed tile`, step.courier.x === step.marker.x && step.courier.y === step.marker.y, { courier: [step.courier.x, step.courier.y], marker: [step.marker.x, step.marker.y] })
  }

  // ---- Phones: the circle, no courier ----
  for (const width of [390, 375, 320]) {
    await p.viewport(width, 900)
    await p.sleep(300)
    await goTo(Math.floor((await lastTurn()) / 2))
    const m = await measure()
    check(`${width}px: the courier is not shown and the circle marks the agent`, m.courier.display === 'none' && m.marker.visibility === 'visible', { display: m.courier.display, circle: m.marker.visibility })
    check(`${width}px: the map fits its box`, m.board.scrollW <= m.board.clientW, m.board)
    const layout = await p.eval(layoutProbe)
    check(`${width}px: no horizontal overflow, nothing spills`, layout.scrollW === layout.vw && layout.offscreen.length === 0 && layout.spilled.length === 0, layout)
  }

  // ---- A restored run: the neutral courier ----
  await p.viewport(1440, 900)
  await p.open('#/recording')
  await p.waitFor(`document.querySelector('[data-testid=run-origin]')?.dataset.origin === 'restored'`, 30000)
  await goTo(5)
  await ready()
  const restored = (await measure()).courier
  check('a restored run: the neutral courier, with no colour or symbol', restored.state === 'ready' && restored.colour === null, restored)

  // ---- The developer views and the results: no courier ----
  for (const hash of ['#/dev/map', '#/dev/replay', '#/results']) {
    await p.open(hash)
    if (hash === '#/dev/replay') { await p.type($('#run-seed'), '7'); await p.click(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Run and replay')`); await p.waitFor(`document.querySelector('.replay')`) }
    await p.sleep(300)
    const found = await p.eval(`document.querySelectorAll('.recording-courier, .courier').length`)
    check(`${hash} gains no courier`, found === 0, found)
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

  await p.eval('localStorage.clear()')
})
