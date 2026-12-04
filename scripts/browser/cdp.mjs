// A small Chrome DevTools Protocol driver for the browser checks in this folder. Node's built-in WebSocket and fetch
// only: no dependencies.
//
// How to run a check (from the project folder):
//   1. Start the app:     npx vite --port 5179 --strictPort
//   2. Start Chrome:      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new \
//                           --remote-debugging-port=9333 --user-data-dir=/tmp/hb-chrome-check --no-first-run about:blank
//   3. Run a check:       node scripts/browser/missions.mjs
// Settings (optional): HB_URL (default http://localhost:5179/), HB_CDP_PORT (default 9333), HB_SHOTS (screenshot folder,
// default <system temp>/haunted-bench-shots). A check prints each result and exits with code 1 if anything failed.
//
// If the app or Chrome is not reachable, or stops during a run, the check says so plainly, prints its summary and
// exits with code 1: it never ends on a bare stack trace.
//
// Clicks are real mouse events at the element's position and typing is real key input, so what is checked is what a
// person could do.
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const BASE_URL = process.env.HB_URL ?? 'http://localhost:5179/'
const CDP_PORT = Number(process.env.HB_CDP_PORT ?? 9333)
export const SHOTS = process.env.HB_SHOTS ?? join(tmpdir(), 'haunted-bench-shots')
mkdirSync(SHOTS, { recursive: true })

const START_APP = 'npx vite --port 5179 --strictPort'
const START_CHROME = `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --remote-debugging-port=${CDP_PORT} --user-data-dir=/tmp/hb-chrome-check --no-first-run about:blank`

/** A problem with the setup (the app or Chrome is not there), as opposed to a failed check. */
export class EnvironmentError extends Error {}

const reason = (error) => (error?.cause?.code ?? error?.cause?.message ?? error?.message ?? String(error))

/** Rejects after `ms` with `message`, unless the promise settles first. */
function withTimeout(promise, ms, message) {
  let timer
  return Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(message)), ms)))]).finally(() => clearTimeout(timer))
}

/** Checks that the app is being served and Chrome is listening, before any check runs. */
export async function preflight() {
  try {
    const response = await withTimeout(fetch(BASE_URL), 10000, 'no answer within 10 s')
    const text = await response.text()
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    if (!text.includes('id="root"')) throw new Error('the page there is not the Haunted Bench app')
  } catch (error) {
    throw new EnvironmentError(`The app is not reachable at ${BASE_URL} (${reason(error)}). Start it with: ${START_APP}`)
  }
  try {
    const response = await withTimeout(fetch(`http://127.0.0.1:${CDP_PORT}/json/version`), 10000, 'no answer within 10 s')
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
  } catch (error) {
    throw new EnvironmentError(`Chrome is not listening for automation on port ${CDP_PORT} (${reason(error)}). Start it with: ${START_CHROME}`)
  }
}

/** Every page opened and not yet closed, so a stopped check can still close them (an open connection keeps Node running). */
const openPages = new Set()

export async function openPage() {
  let target
  try {
    target = await (await withTimeout(fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' }), 10000, 'no answer within 10 s')).json()
  } catch (error) {
    throw new EnvironmentError(`Could not open a Chrome tab on port ${CDP_PORT} (${reason(error)}). Is Chrome still running?`)
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = reject
  })
  let id = 0
  const pending = new Map()
  const listeners = []
  const problems = []
  ws.onclose = () => {
    for (const { reject } of pending.values()) reject(new EnvironmentError('Lost the connection to Chrome during the check. Was Chrome closed?'))
    pending.clear()
  }
  ws.onmessage = (msg) => {
    const data = JSON.parse(msg.data)
    if (data.id && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id)
      pending.delete(data.id)
      if (data.error) reject(new Error(`${data.error.message} ${data.error.data ?? ''}`))
      else resolve(data.result)
    } else if (data.method) {
      if (data.method === 'Runtime.exceptionThrown') problems.push(`exception: ${data.params.exceptionDetails.exception?.description ?? data.params.exceptionDetails.text}`)
      if (data.method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(data.params.type)) problems.push(`console.${data.params.type}: ${data.params.args.map((a) => a.value ?? a.description).join(' ')}`)
      if (data.method === 'Log.entryAdded' && ['error', 'warning'].includes(data.params.entry.level)) problems.push(`log.${data.params.entry.level}: ${data.params.entry.text} ${data.params.entry.url ?? ''}`)
      for (const listener of listeners) listener(data)
    }
  }
  const send = (method, params = {}, timeout = 60000) => {
    if (ws.readyState !== WebSocket.OPEN) return Promise.reject(new EnvironmentError('The connection to Chrome is closed.'))
    const n = ++id
    const answer = new Promise((resolve, reject) => {
      pending.set(n, { resolve, reject })
      ws.send(JSON.stringify({ id: n, method, params }))
    })
    return withTimeout(answer, timeout, `Chrome did not answer ${method} within ${timeout / 1000} s.`).finally(() => pending.delete(n))
  }
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Log.enable')

  const page = {
    send,
    problems,
    async viewport(width, height = 900) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    },
    async goto(url) {
      const loaded = new Promise((resolve) => listeners.push((d) => d.method === 'Page.loadEventFired' && resolve()))
      const navigation = await send('Page.navigate', { url })
      // A page that cannot be reached loads Chrome's error page instead: say so, rather than fail later on that page.
      if (navigation.errorText) throw new EnvironmentError(`Could not load ${url} (${navigation.errorText}). Is the app still being served at ${BASE_URL}?`)
      await withTimeout(loaded, 30000, `${url} did not finish loading within 30 s.`)
      await page.sleep(300)
    },
    /** A fresh page load of an app address (about:blank in between, so a hash-only change still reloads). */
    async open(hash) {
      await page.goto('about:blank')
      await page.goto(BASE_URL + hash)
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    async eval(expression) {
      const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (res.exceptionDetails) throw new Error(`eval failed: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text}\n${expression.slice(0, 200)}`)
      return res.result.value
    },
    async waitFor(expression, timeout = 30000) {
      const end = Date.now() + timeout
      while (Date.now() < end) {
        if (await page.eval(`!!(${expression})`)) return
        await page.sleep(100)
      }
      throw new Error(`timed out waiting for: ${expression}`)
    },
    /** A real mouse click at the centre of the element (scrolled into view first). */
    async click(selectorExpr) {
      const box = await page.eval(`(() => { const el = ${selectorExpr}; if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height } })()`)
      if (!box) throw new Error(`no element: ${selectorExpr}`)
      if (box.w === 0 || box.h === 0) throw new Error(`element not visible: ${selectorExpr}`)
      await page.sleep(80)
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 })
      await page.sleep(250)
    },
    /** Focus, select all, delete, and type with real key input; checks the field ends up holding exactly the text. */
    async type(selectorExpr, text) {
      await page.click(selectorExpr)
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, commands: ['selectAll'] })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 })
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
      if (text) await send('Input.insertText', { text })
      await page.sleep(150)
      const now = await page.eval(`(${selectorExpr}).value`)
      if (now !== text) throw new Error(`typing failed: field holds ${JSON.stringify(now.slice(0, 60))}, wanted ${JSON.stringify(text.slice(0, 60))}`)
    },
    /** A real key press on whatever has focus (for example ArrowRight, Home or End on a slider). */
    async press(key, times = 1) {
      const codes = { ArrowRight: 39, ArrowLeft: 37, Home: 36, End: 35, Enter: 13, ' ': 32 }
      for (let i = 0; i < times; i++) {
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key, windowsVirtualKeyCode: codes[key] ?? 0 })
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: codes[key] ?? 0 })
      }
      await page.sleep(150)
    },
    /** A key held down (and, with keyUp, released): for steering. Letters, digits, space and the arrows. */
    async keyDown(key) {
      const codes = { w: 87, a: 65, s: 83, d: 68, f: 70, ' ': 32, '1': 49, '2': 50, '3': 51, '4': 52, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Escape: 27 }
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key.length === 1 ? (/[0-9]/.test(key) ? 'Digit' + key : 'Key' + key.toUpperCase()) : key, windowsVirtualKeyCode: codes[key] ?? 0 })
    },
    async keyUp(key) {
      const codes = { w: 87, a: 65, s: 83, d: 68, f: 70, ' ': 32, '1': 49, '2': 50, '3': 51, '4': 52, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Escape: 27 }
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key.length === 1 ? (/[0-9]/.test(key) ? 'Digit' + key : 'Key' + key.toUpperCase()) : key, windowsVirtualKeyCode: codes[key] ?? 0 })
    },
    /** Chooses an option of a native <select> with the keyboard: focus it, then type the start of the option's text. */
    async choose(selectorExpr, optionText) {
      await page.eval(`(${selectorExpr}).focus()`)
      for (const ch of optionText) {
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch })
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch })
      }
      await page.sleep(700) // the browser's type-to-select buffer clears after a pause, so later choices start fresh
    },
    /** The browser's own back (-1) or forward (+1). */
    async history(delta) {
      const { currentIndex, entries } = await send('Page.getNavigationHistory')
      await send('Page.navigateToHistoryEntry', { entryId: entries[currentIndex + delta].id })
      await page.sleep(400)
    },
    async shot(name) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' })
      const file = join(SHOTS, `${name}.png`)
      writeFileSync(file, Buffer.from(data, 'base64'))
      return file
    },
    close() {
      openPages.delete(page)
      ws.close()
    },
  }
  openPages.add(page)
  return page
}

export const $ = (css) => `document.querySelector(${JSON.stringify(css)})`
export const byText = (tag, text) => `[...document.querySelectorAll(${JSON.stringify(tag)})].find((el) => el.textContent.trim() === ${JSON.stringify(text)})`

/** Collects pass/fail results; `finish` prints a summary and sets the exit code. */
export function checker() {
  const failures = []
  let count = 0
  let stopped = null
  return {
    check(name, ok, detail) {
      count += 1
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`)
      if (!ok) failures.push(name)
    },
    /** The script could not go on: report why as a failure. Setup problems get their message; anything else its stack. */
    stop(error) {
      stopped = error instanceof EnvironmentError ? error.message : (error?.stack ?? String(error))
      console.log(`FAIL the check stopped early: ${stopped}`)
      failures.push('the check stopped early')
    },
    finish() {
      console.log(`\n${count - (failures.length - (stopped ? 1 : 0))} of ${count} checks passed${stopped ? ', then the check STOPPED EARLY (see the FAIL above); the remaining checks did not run' : ''}. Screenshots: ${SHOTS}`)
      if (failures.length > 0) {
        console.log(`Failed: ${failures.join('; ')}`)
        process.exitCode = 1
      }
    },
  }
}

/** Runs a check script: setup first, then `body(check)`. Any error becomes a reported failure; the summary always prints. */
export async function runChecks(body) {
  const results = checker()
  try {
    await preflight()
    await body(results.check)
  } catch (error) {
    results.stop(error)
  } finally {
    for (const page of [...openPages]) page.close()
  }
  results.finish()
}

/** Layout measures of the page: horizontal overflow, and elements that spill out of their box. */
export const layoutProbe = `(() => {
  const vw = document.documentElement.clientWidth
  // Inside a box that scrolls or clips sideways (the recording's scene frame on a 320px phone, a sprite sheet cropped to
  // one frame), content past the box's edge is scrolled to or cut off; it is not page overflow (scrollW, below, still
  // catches any page overflow).
  const inScroller = (el) => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(a).overflowX)) return true; return false }
  const offscreen = [...document.querySelectorAll('body *')].filter((el) => !inScroller(el)).filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > vw + 1 || r.left < -1) }).map((el) => el.className || el.tagName).slice(0, 5)
  const spilled = [...document.querySelectorAll('main *')].filter((el) => { const p = el.parentElement; if (!p || getComputedStyle(p).overflow !== 'visible') return false; const r = el.getBoundingClientRect(), q = p.getBoundingClientRect(); return r.width > 0 && q.width > 0 && r.right > q.right + 1 }).map((el) => el.className || el.tagName).slice(0, 5)
  return { vw, scrollW: document.documentElement.scrollWidth, offscreen, spilled }
})()`

/**
 * Since the mission screen (Task 4), "Deploy the agent" opens #/mission, where the agent plays a turn at a time. For
 * checks that need a completed recording: let it run to the end without acting, then open its recording.
 */
export async function finishMission(p) {
  await p.waitFor(`location.hash === '#/mission' && !!document.querySelector('[data-testid=run-to-end]')`, 60000)
  await p.click(`document.querySelector('[data-testid=run-to-end]')`)
  await p.waitFor(`document.querySelector('[data-testid=live-mission]')?.dataset.ended === 'true'`, 60000)
  await p.click(`document.querySelector('[data-testid=to-recording]')`)
  await p.waitFor(`location.hash === '#/recording' && !!document.querySelector('[data-testid=recording]')`, 30000)
}

/**
 * "Send it in". Under the haunt rules the descent cutscene plays first (it is skippable); this clicks the begin button
 * and skips that scene, so what follows (the introduction, or play) is where the caller expects to be.
 * Deliberately changed with the story layer: the descent is a new step between the click and the introduction.
 */
export async function beginMission(p) {
  await p.click($('[data-testid=mission-begin]'))
  await p.waitFor(`!!document.querySelector('[data-testid=cutscene],[data-testid=coach]') || document.querySelector('[data-testid=live-mission]')?.dataset.playing === 'true'`, 8000)
  if (await p.eval(`!!document.querySelector('[data-testid=cutscene]')`)) {
    await p.click($('[data-testid=cutscene-skip]'))
    await p.waitFor(`!document.querySelector('[data-testid=cutscene]')`, 5000)
  }
}
