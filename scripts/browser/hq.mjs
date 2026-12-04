// Browser check for visual stage V2 (HQ materials): the entrance, registration, mission selection and briefing.
// See cdp.mjs for how to run it. It starts from an empty browser store and clears it again at the end.
//
// Settings (optional): HB_TAG prefixes the screenshot names (default v2); HB_MODE=capture only takes the screenshots
// (used to photograph an older build for a before-and-after comparison, where the V2 checks would not apply).
//
// The test it runs uses a fixed seed (crypto.getRandomValues is replaced in the page before "Deploy the agent"), so the
// recording, the results and the developer tools look the same on every run: their full-page screenshots can be
// compared byte for byte with those of an older build, to show that V2 left them unchanged.
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { $, byText, layoutProbe, openPage, runChecks, SHOTS, finishMission } from './cdp.mjs'

const TAG = process.env.HB_TAG ?? 'v2'
const CAPTURE_ONLY = process.env.HB_MODE === 'capture'
const AGENT_KEY = 'haunted-bench:agent'
const PROFILE = { version: 1, name: 'Night Clerk', personality: 'methodical', look: { colour: 'verdigris', symbol: 'diamond' } }
const LONG_NAME = 'Wwwwwwwwwwwwwwwwwwwwwwww' // 24 characters, the longest allowed, with nowhere to break
const SEED = 1234567
const WIDTHS = [1440, 1024, 768, 390, 375, 320]
const HQ = [
  ['entrance', '#/'],
  ['register', '#/register'],
  ['missions', '#/missions'],
  ['briefing', '#/missions/null-archive'],
]
const OTHERS = [
  ['recording', '#/recording'],
  ['results', '#/results'],
  ['dev-map', '#/dev/map'],
  ['dev-replay', '#/dev/replay'],
  ['dev-results', '#/dev/results'],
]

// Text against the first opaque background behind it (WCAG 2 contrast ratio), lowest first.
const contrastProbe = `(() => {
  const parse = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r, g, b, a } }
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
  const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a >= 0.99) return c } return parse(getComputedStyle(document.body).backgroundColor) }
  const ratio = (a, b) => { const L1 = lum(a), L2 = lum(b); return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05) }
  const rows = []
  for (const el of document.querySelectorAll('main *')) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue
    const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden') continue
    if (el.closest('[aria-hidden=true]')) continue
    const fg = parse(cs.color); const bg = bgOf(el); if (!fg || !bg) continue
    rows.push({ c: String(el.className || el.tagName).slice(0, 40), t: el.textContent.trim().slice(0, 30), ratio: Math.round(ratio(fg, bg) * 100) / 100, fg: cs.color, bg: 'rgb(' + bg.r + ', ' + bg.g + ', ' + bg.b + ')' })
  }
  rows.sort((a, b) => a.ratio - b.ratio)
  return { count: rows.length, lowest: rows.slice(0, 3), under45: rows.filter((r) => r.ratio < 4.5) }
})()`

// The focused control: is an outline drawn, and does it stand out (3:1) from the surface it sits on?
const focusProbe = `(() => {
  const el = document.activeElement; if (!el || el === document.body) return null
  const parse = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r, g, b, a } }
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
  const t = el.matches('.option__input') ? el.nextElementSibling : el
  const bgOf = (e) => { for (e = e.parentElement; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a >= 0.99) return c } return parse(getComputedStyle(document.body).backgroundColor) }
  const cs = getComputedStyle(t); const o = parse(cs.outlineColor); const bg = bgOf(t)
  const L1 = lum(o), L2 = lum(bg)
  return { c: String(el.className || el.tagName).slice(0, 50), drawn: cs.outlineStyle !== 'none' && (cs.outlineStyle === 'auto' || parseFloat(cs.outlineWidth) >= 2), ratio: Math.round(((Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)) * 100) / 100 }
})()`

await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1440, 900)
  const hash = () => p.eval('location.hash')

  /** A screenshot of the whole page, not just the screen. */
  async function fullShot(name) {
    await p.eval('window.scrollTo(0, 0)')
    const { width, height } = await p.eval(`({ width: document.documentElement.clientWidth, height: Math.ceil(document.documentElement.scrollHeight) })`)
    const { data } = await p.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } })
    writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'))
  }

  /** Opens a page and brings it to the state photographed and measured. */
  async function show(name, hashText) {
    await p.open(hashText)
    if (name === 'recording') {
      // A restored recording is played again from its seed first (several hundred turns on the 48 x 32 archive).
      await p.waitFor(`!!document.querySelector('[data-testid=recording] [aria-label="Last turn"]:not([disabled])')`)
      await p.click($('[aria-label="Last turn"]'))
      await p.waitFor(`document.querySelector('[data-testid=recording-outcome]')`)
      await p.sleep(300)
    }
    if (name === 'dev-replay') { await p.type($('#run-seed'), '7'); await p.click(byText('button', 'Run and replay')); await p.waitFor(`document.querySelector('.replay')`) }
    if (name === 'dev-results') { await p.click(byText('button', 'Run and score')); await p.waitFor(`document.querySelector('[aria-label=Results]')`) }
    await p.eval('document.fonts.ready')
  }

  // ---- Set up: an agent, and one test with a fixed seed ----
  await p.open('#/')
  await p.eval('localStorage.clear()')
  await p.eval(`localStorage.setItem(${JSON.stringify(AGENT_KEY)}, ${JSON.stringify(JSON.stringify(PROFILE))})`)
  await p.open('#/missions/null-archive')
  await p.eval(`crypto.getRandomValues = (array) => { array[0] = ${SEED}; return array }`)
  await p.click($('[data-testid=begin-test]'))
  await finishMission(p)

  // ---- Screenshots of every page at every width ----
  for (const width of WIDTHS) {
    await p.viewport(width, 900)
    for (const [name, hashText] of [...HQ, ...OTHERS]) {
      await show(name, hashText)
      await fullShot(`${TAG}-${name}-${width}`)
    }
  }
  check(`screenshots taken: ${(HQ.length + OTHERS.length) * WIDTHS.length} full pages (${TAG}-*)`, true)
  if (CAPTURE_ONLY) return

  // ---- Layout, contrast and the materials, on each HQ page at each width ----
  for (const width of WIDTHS) {
    await p.viewport(width, 900)
    for (const [name, hashText] of HQ) {
      await show(name, hashText)
      const m = await p.eval(layoutProbe)
      check(`${name} at ${width}px: no horizontal overflow, nothing spills`, m.scrollW === m.vw && m.offscreen.length === 0 && m.spilled.length === 0, m)
      const c = await p.eval(contrastProbe)
      check(`${name} at ${width}px: all ${c.count} text elements reach 4.5:1 against their background`, c.under45.length === 0, c.under45.slice(0, 5))
    }
  }

  await p.viewport(1440, 900)
  const materials = async (sel) => p.eval(`[...document.querySelectorAll(${JSON.stringify(sel)})].length`)
  await p.open('#/')
  check('entrance: the company name is on a brass plate, the explanation on a paper document, the privacy line on a CRT panel', (await materials('.hq-plate #entrance-title')) === 1 && (await materials('.hq-paper .entrance__lede')) === 1 && (await materials('.hq-crt.entrance__fineprint')) === 1)
  await p.open('#/register')
  check('registration: the form is a paper intake document, and the preview card is on it', (await materials('.hq-paper .register__form')) === 1 && (await materials('.hq-paper [data-testid=agent-preview]')) === 1)
  await p.open('#/missions')
  check('missions: the mission is a case file (paper, a file tab, a stamp); the agent is a CRT readout', (await materials('.mission-card .hq-paper')) === 1 && (await materials('.mission-card .hq-tab')) === 1 && (await materials('.mission-card .hq-stamp')) === 1 && (await materials('.hq-crt[data-testid=registered-agent]')) === 1)
  await p.open('#/missions/null-archive')
  check('briefing: the rules are on the paper file; the agent and the start are on CRT panels', (await materials('.hq-paper [data-testid=briefing-objectives]')) === 1 && (await materials('.hq-paper [data-testid=briefing-redactor]')) === 1 && (await materials('.hq-crt[data-testid=registered-agent]')) === 1 && (await materials('.hq-crt.briefing__start')) === 1)
  for (const hashText of ['#/recording', '#/results']) {
    await p.open(hashText)
    const n = await materials('.hq-page, .hq-paper, .hq-crt, .hq-plate, .hq-tab, .hq-stamp')
    check(`${hashText}: no HQ material classes on the page`, n === 0, n)
  }

  // ---- Focus: Tab through each HQ page; every stop shows an outline that stands out from its surface ----
  for (const [name, hashText] of HQ) {
    await p.open(hashText)
    const seen = []
    for (let i = 0; i < 30; i++) {
      await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
      await p.sleep(50)
      const f = await p.eval(focusProbe)
      if (f && !seen.some((s) => s.c === f.c && s.ratio === f.ratio && s.drawn === f.drawn)) seen.push(f)
    }
    const weak = seen.filter((f) => !f.drawn || f.ratio < 3)
    check(`${name}: every kind of control reached with Tab (${seen.length}) shows an outline at 3:1 or more against its surface`, seen.length > 0 && weak.length === 0, weak.length ? weak : seen.map((f) => `${f.c} ${f.ratio}`))
  }

  // ---- Registration still works: validation, the live preview, saving ----
  await p.eval('localStorage.clear()')
  await p.open('#/register')
  await p.type($('[data-testid=name-input]'), '')
  await p.click($('[data-testid=register-submit]'))
  check('an empty name is refused, with the error shown and the field marked', (await p.eval(`!!document.querySelector('[data-testid=name-error]') && document.querySelector('[data-testid=name-input]').getAttribute('aria-invalid') === 'true' && location.hash === '#/register'`)))
  await p.type($('[data-testid=name-input]'), LONG_NAME)
  await p.click(`document.querySelector('[data-option="personality:bold"] .option__body')`)
  await p.click(`document.querySelector('[data-option="colour:rust"] .option__body')`)
  await p.click(`document.querySelector('[data-option="symbol:triangle"] .option__body')`)
  const preview = await p.eval(`(() => { const c = document.querySelector('[data-testid=agent-preview]'); return { name: c.querySelector('[data-testid=preview-name]').textContent, personality: c.dataset.personality, colour: c.dataset.colour, symbol: c.dataset.symbol, look: c.querySelector('[data-testid=preview-look]').textContent } })()`)
  check('the preview follows the form: name, personality, colour and symbol', preview.name === LONG_NAME && preview.personality === 'bold' && preview.colour === 'rust' && preview.symbol === 'triangle' && preview.look === 'Rust triangle', preview)
  for (const width of [390, 320]) {
    await p.viewport(width, 900)
    const m = await p.eval(layoutProbe)
    check(`registration at ${width}px with the longest name: no overflow, nothing spills`, m.scrollW === m.vw && m.offscreen.length === 0 && m.spilled.length === 0, m)
  }
  await p.viewport(1440, 900)
  await p.click($('[data-testid=register-submit]'))
  await p.sleep(300)
  const saved = JSON.parse((await p.eval(`localStorage.getItem(${JSON.stringify(AGENT_KEY)})`)) ?? 'null')
  check('registering saves the profile in its existing format and opens the missions', (await hash()) === '#/missions' && JSON.stringify(saved) === JSON.stringify({ version: 1, name: LONG_NAME, personality: 'bold', look: { colour: 'rust', symbol: 'triangle' } }), saved)
  for (const width of WIDTHS) {
    await p.viewport(width, 900)
    for (const hashText of ['#/missions', '#/missions/null-archive']) {
      await p.open(hashText)
      const m = await p.eval(layoutProbe)
      check(`${hashText} at ${width}px with the longest name: no overflow, nothing spills`, m.scrollW === m.vw && m.offscreen.length === 0 && m.spilled.length === 0, m)
    }
  }
  await p.viewport(320, 900)
  await p.open('#/missions')
  await p.shot(`${TAG}-missions-longname-320`)
  await p.viewport(1440, 900)

  // ---- Navigation: the way through, and the browser's back and forward ----
  await p.open('#/')
  // An agent is registered by now: since Task 5 the way in goes straight to the experiment (a new visitor's goes to
  // registration, checked in journey.mjs), and registering a different agent is the link beside it.
  await p.click($('.entrance__begin'))
  check('with an agent registered, the entrance leads to the experiment (mission selection)', (await hash()) === '#/missions')
  await p.open('#/')
  await p.click(`[...document.querySelectorAll('[data-testid=entrance-agent] a')].find((a) => a.textContent === 'Register a different one')`)
  check('"Register a different one" leads to registration', (await hash()) === '#/register')
  await p.open('#/missions')
  await p.click($('[data-testid=open-briefing]'))
  check('"Read the briefing" opens the briefing', (await hash()) === '#/missions/null-archive' && (await p.eval(`!!document.querySelector('[data-testid=briefing]')`)))
  await p.history(-1)
  check('browser back returns to the missions', (await hash()) === '#/missions' && (await p.eval(`!!document.querySelector('[data-testid=mission-select]')`)))
  await p.history(+1)
  check('browser forward returns to the briefing', (await hash()) === '#/missions/null-archive' && (await p.eval(`!!document.querySelector('[data-testid=briefing]')`)))
  await p.click($('.registered__change'))
  check('"Change agent" opens registration', (await hash()) === '#/register')
  await p.open('#/missions/null-archive')
  await p.click($('[data-testid=begin-test]'))
  await finishMission(p)
  check('"Deploy the agent" still runs the test and opens its recording', (await hash()) === '#/recording')
  await p.open('#/')
  await p.click(`[...document.querySelectorAll('.shell__footer a')].find((a) => a.textContent === 'Map inspector')`)
  check('the developer tools are still reached from the footer', (await hash()) === '#/dev/map' && (await p.eval(`!!document.querySelector('.tile-grid')`)))

  // ---- Pressed state, and reduced motion ----
  await p.open('#/missions')
  const pressedStyle = await p.eval(`(() => { const b = document.querySelector('[data-testid=open-briefing]'); const before = getComputedStyle(b).boxShadow; return { before } })()`)
  check('the brass button has a pressed state (an :active rule exists)', await p.eval(`[...document.styleSheets].some((s) => { try { return [...s.cssRules].some((r) => r.cssText.includes('.button--primary:active')) } catch { return false } })`), pressedStyle)
  const motion = async () => p.eval(`(() => { const els = [document.querySelector('[data-testid=open-briefing]'), document.querySelector('.registered__change')]; return els.map((e) => getComputedStyle(e).transitionDuration) })()`)
  const normal = await motion()
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  await p.open('#/missions')
  const reduced = await motion()
  const animations = await p.eval(`document.getAnimations().length`)
  check('with reduced motion, no transitions and no animations', reduced.every((d) => d.split(',').every((x) => parseFloat(x) === 0)) && animations === 0, { normal, reduced, animations })
  await p.send('Emulation.setEmulatedMedia', { features: [] })

  await p.eval('localStorage.clear()')
  check('no console errors, failed requests or page exceptions', p.problems.length === 0, p.problems)
})
