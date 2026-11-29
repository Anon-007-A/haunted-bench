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
// Clicks are real mouse events at the element's position and typing is real key input, so what is checked is what a
// person could do.
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const BASE_URL = process.env.HB_URL ?? 'http://localhost:5179/'
const CDP_PORT = Number(process.env.HB_CDP_PORT ?? 9333)
export const SHOTS = process.env.HB_SHOTS ?? join(tmpdir(), 'haunted-bench-shots')
mkdirSync(SHOTS, { recursive: true })

export async function openPage() {
  const target = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' })).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = reject
  })
  let id = 0
  const pending = new Map()
  const listeners = []
  const problems = []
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
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = ++id
      pending.set(n, { resolve, reject })
      ws.send(JSON.stringify({ id: n, method, params }))
    })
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
      await send('Page.navigate', { url })
      await loaded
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
      ws.close()
    },
  }
  return page
}

export const $ = (css) => `document.querySelector(${JSON.stringify(css)})`
export const byText = (tag, text) => `[...document.querySelectorAll(${JSON.stringify(tag)})].find((el) => el.textContent.trim() === ${JSON.stringify(text)})`

/** Collects pass/fail results; `finish` prints a summary and sets the exit code. */
export function checker() {
  const failures = []
  let count = 0
  return {
    check(name, ok, detail) {
      count += 1
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`)
      if (!ok) failures.push(name)
    },
    finish() {
      console.log(`\n${count - failures.length} of ${count} checks passed. Screenshots: ${SHOTS}`)
      if (failures.length > 0) {
        console.log(`Failed: ${failures.join('; ')}`)
        process.exitCode = 1
      }
    },
  }
}

/** Layout measures of the page: horizontal overflow, and elements that spill out of their box. */
export const layoutProbe = `(() => {
  const vw = document.documentElement.clientWidth
  const offscreen = [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > vw + 1 || r.left < -1) }).map((el) => el.className || el.tagName).slice(0, 5)
  const spilled = [...document.querySelectorAll('main *')].filter((el) => { const p = el.parentElement; if (!p || getComputedStyle(p).overflow !== 'visible') return false; const r = el.getBoundingClientRect(), q = p.getBoundingClientRect(); return r.width > 0 && q.width > 0 && r.right > q.right + 1 }).map((el) => el.className || el.tagName).slice(0, 5)
  return { vw, scrollW: document.documentElement.scrollWidth, offscreen, spilled }
})()`
