// Browser check for visual stage V1 (tokens and typography). See cdp.mjs for how to run it.
// It starts from an empty browser store and clears it again at the end. HB_TAG (optional) prefixes the screenshot names,
// so a run against an older build can be kept beside this one.
//
// What it checks, on every client page and the developer tools, at 1440, 1024, 768, 390, 375 and 320px:
//   - no horizontal overflow and nothing spilling out of its box (client pages; the developer map scrolls sideways
//     inside its own box by design, so there only the page width is checked);
//   - the two self-hosted fonts are the ones in use: Courier Prime for documents, IBM Plex Mono for technical text;
//   - capitals: no element is set in capitals by CSS except the file references;
//   - contrast: every piece of text against the background behind it, reported with the lowest ratios;
//   - focus: every control reached with Tab shows a visible outline;
//   - the favicon loads, and no request fails (nothing is filtered out of the console check).
import { $, byText, BASE_URL, layoutProbe, openPage, runChecks } from './cdp.mjs'

const TAG = process.env.HB_TAG ?? 'v1'
const AGENT_KEY = 'haunted-bench:agent'
const PROFILE = { version: 1, name: 'Night Clerk', personality: 'methodical', look: { colour: 'verdigris', symbol: 'diamond' } }
const WIDTHS = [1440, 1024, 768, 390, 375, 320]
const CLIENT = [
  ['entrance', '#/'],
  ['register', '#/register'],
  ['missions', '#/missions'],
  ['briefing', '#/missions/null-archive'],
  ['recording', '#/recording'],
  ['results', '#/results'],
]

// Every text-bearing element: its colour against the first opaque background behind it (WCAG 2 contrast ratio).
const contrastProbe = `(() => {
  const parse = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r, g, b, a } }
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
  const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a >= 0.99) return c } return parse(getComputedStyle(document.body).backgroundColor) }
  const rows = []
  for (const el of document.querySelectorAll('body *')) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue
    const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || Number(cs.opacity) < 0.99) continue
    if (el.closest('.tile-grid, .agent-cell, .legend__swatch, [aria-hidden=true]')) continue // map glyphs are art, drawn on tile colours (a later stage)
    const fg = parse(cs.color); const bg = bgOf(el); if (!fg || !bg) continue
    const L1 = lum(fg), L2 = lum(bg); const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)
    rows.push({ c: String(el.className || el.tagName).slice(0, 40), t: el.textContent.trim().slice(0, 30), ratio: Math.round(ratio * 100) / 100, size: cs.fontSize, fg: cs.color, bg: 'rgb(' + bg.r + ', ' + bg.g + ', ' + bg.b + ')' })
  }
  rows.sort((a, b) => a.ratio - b.ratio)
  return { count: rows.length, lowest: rows.slice(0, 4), under45: rows.filter((r) => r.ratio < 4.5) }
})()`

const typeProbe = `(() => {
  // Text inside a file reference (its status, for example) inherits the reference's capitals: counted as the reference.
  const all = [...document.querySelectorAll('body *')].filter((el) => el.getBoundingClientRect().width > 0 && !el.parentElement.closest('.mission-card__ref, .case-strip__ref'))
  const caps = [...new Set(all.filter((el) => getComputedStyle(el).textTransform === 'uppercase').map((el) => String(el.className || el.tagName)))]
  const spaced = [...new Set(all.filter((el) => { const cs = getComputedStyle(el); return el.childNodes.length && parseFloat(cs.letterSpacing) > parseFloat(cs.fontSize) * 0.1 }).map((el) => String(el.className || el.tagName)))]
  const family = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).fontFamily.split(',')[0].replace(/["']/g, '').trim() : null }
  return { caps, spaced, family }
})()`

await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1440, 900)

  // ---- The favicon ----
  const icon = await fetch(new URL('favicon.svg', BASE_URL))
  const iconText = await icon.text()
  check('the favicon is served (200, SVG)', icon.status === 200 && /<svg/.test(iconText), icon.status)
  await p.open('#/')
  check('the page links the favicon', (await p.eval(`document.querySelector('link[rel=icon]')?.getAttribute('href')`)) === '/favicon.svg')
  check('the favicon is a valid image in the browser', await p.eval(`new Promise((ok) => { const i = new Image(); i.onload = () => ok(i.naturalWidth > 0); i.onerror = () => ok(false); i.src = '/favicon.svg' })`))

  // ---- Set up: an agent, and one finished test (so the recording and results pages have something to show) ----
  await p.eval('localStorage.clear()')
  await p.eval(`localStorage.setItem(${JSON.stringify(AGENT_KEY)}, ${JSON.stringify(JSON.stringify(PROFILE))})`)
  await p.open('#/missions/null-archive')
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`location.hash === '#/recording'`, 30000)

  // ---- Fonts in use ----
  const fonts = async () => p.eval(`document.fonts.ready.then(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/["']/g, '') + ' ' + f.weight).sort())`)
  const loaded = new Set()
  const sources = new Set()
  const fontRequests = async () => { for (const n of await p.eval(`performance.getEntriesByType('resource').map((r) => r.name).filter((n) => /\\.(ttf|woff2?|otf)(\\?|$)/.test(n))`)) sources.add(n) }
  for (const [, hash] of CLIENT) {
    await p.open(hash)
    for (const f of await fonts()) loaded.add(f)
    await fontRequests()
  }
  const fam = async (sel) => (await p.eval(typeProbe.replace('return { caps, spaced, family }', `return family(${JSON.stringify(sel)})`)))
  await p.open('#/missions/null-archive')
  check('body text and headings are Courier Prime', (await fam('body')) === 'Courier Prime' && (await fam('.briefing__title')) === 'Courier Prime' && (await fam('.briefing__text')) === 'Courier Prime')
  check('file references are IBM Plex Mono', (await fam('.mission-card__ref')) === 'IBM Plex Mono')
  await p.open('#/register')
  check('form inputs are IBM Plex Mono, labels Courier Prime', (await fam('.field__input')) === 'IBM Plex Mono' && (await fam('.field__label')) === 'Courier Prime')
  await p.open('#/recording')
  // A restored recording is played again from its seed first (several hundred turns on the 48 x 32 archive).
  await p.waitFor(`!!document.querySelector('[data-testid=recording] [aria-label="Last turn"]:not([disabled])')`)
  await p.click($('[aria-label="Last turn"]')) // turn 0 has no feed lines yet
  check('the recording feed, its facts and the playback controls are IBM Plex Mono', (await fam('.feed-turn__lines')) === 'IBM Plex Mono' && (await fam('.facts')) === 'IBM Plex Mono' && (await fam('.playback button')) === 'IBM Plex Mono', [await fam('.feed-turn__lines'), await fam('.facts'), await fam('.playback button')])
  await p.open('#/results')
  await p.eval(`document.querySelectorAll('[aria-label=Results] details').forEach((d) => (d.open = true))`)
  check('evidence, check ids and pills are IBM Plex Mono; skill names Courier Prime', (await fam('.evidence__item')) === 'IBM Plex Mono' && (await fam('.check__ids')) === 'IBM Plex Mono' && (await fam('.pill')) === 'IBM Plex Mono' && (await fam('.skill__name')) === 'Courier Prime')
  // The event list is in the developer report only (the client results have no developer replay).
  await p.open('#/dev/results')
  await p.click(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Run and score')`)
  await p.waitFor(`document.querySelector('.event')`)
  check("the developer report's event list is IBM Plex Mono", (await fam('.event')) === 'IBM Plex Mono', await fam('.event'))
  await p.open('#/dev/map')
  for (const f of await fonts()) loaded.add(f)
  await fontRequests()
  check('the developer tools are IBM Plex Mono', (await fam('.dev-map')) === 'IBM Plex Mono' && (await fam('.panel-block__title')) === 'IBM Plex Mono')
  check('all four font files load from this app (Courier Prime and IBM Plex Mono, 400 and 700)', ['Courier Prime 400', 'Courier Prime 700', 'IBM Plex Mono 400', 'IBM Plex Mono 700'].every((f) => loaded.has(f)), [...loaded])
  check('every font is fetched from the app itself (all four files), none from another host', sources.size === 4 && [...sources].every((n) => n.startsWith(new URL(BASE_URL).origin)), [...sources])

  // ---- Each page at each width: layout, capitals, contrast, screenshots ----
  const pages = [...CLIENT, ['dev-map', '#/dev/map'], ['dev-replay', '#/dev/replay'], ['dev-results', '#/dev/results']]
  const lowest = []
  for (const width of WIDTHS) {
    await p.viewport(width, 900)
    for (const [name, hash] of pages) {
      await p.open(hash)
      if (name === 'dev-replay') { await p.type($('#run-seed'), '7'); await p.click(byText('button', 'Run and replay')); await p.waitFor(`document.querySelector('.replay')`) }
      if (name === 'dev-results') { await p.click(byText('button', 'Run and score')); await p.waitFor(`document.querySelector('[aria-label=Results]')`) }
      if (name === 'recording') { await p.click($('[aria-label="Last turn"]')) } // the longest state: the ending shown
      const m = await p.eval(layoutProbe)
      if (name.startsWith('dev-')) check(`${name} at ${width}px: the page is no wider than the screen`, m.scrollW === m.vw, m)
      else check(`${name} at ${width}px: no horizontal overflow, nothing spills`, m.scrollW === m.vw && m.offscreen.length === 0 && m.spilled.length === 0, m)
      if (width === 1440 || width === 320) {
        const t = await p.eval(typeProbe)
        check(`${name} at ${width}px: capitals by CSS only on file references; wide letter-spacing only on the company name and file references`, t.caps.every((c) => /mission-card__ref|case-strip__ref/.test(c)) && t.spaced.every((c) => /shell__brand|entrance__title|dev-map__title|mission-card__ref|case-strip__ref/.test(c)), t)
        const c = await p.eval(contrastProbe)
        lowest.push(...c.lowest.map((r) => ({ page: name, width, ...r })))
        check(`${name} at ${width}px: all ${c.count} text elements reach 4.5:1 against their background`, c.under45.length === 0, c.under45.slice(0, 6))
      }
      await p.eval('window.scrollTo(0, 0)')
      await p.shot(`${TAG}-${name}-${width}`)
    }
  }
  const worst = lowest.sort((a, b) => a.ratio - b.ratio).filter((r, i, all) => all.findIndex((s) => s.c === r.c && s.fg === r.fg && s.bg === r.bg) === i).slice(0, 8)
  console.log('lowest contrast pairs seen:', JSON.stringify(worst, null, 1))

  // ---- Focus: Tab through each client page; every focused control shows an outline ----
  await p.viewport(1440, 900)
  for (const [name, hash] of [...CLIENT, ['dev-map', '#/dev/map'], ['dev-replay', '#/dev/replay']]) {
    await p.open(hash)
    const seen = []
    for (let i = 0; i < 25; i++) {
      await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
      await p.sleep(60)
      const f = await p.eval(`(() => { const el = document.activeElement; if (!el || el === document.body) return null; const t = el.matches('.option__input') ? el.nextElementSibling : el; const cs = getComputedStyle(t); return { c: String(el.className || el.tagName) + (el.id ? '#' + el.id : ''), outline: cs.outlineStyle !== 'none' && (cs.outlineStyle === 'auto' || parseFloat(cs.outlineWidth) >= 2), style: cs.outlineStyle, colour: cs.outlineColor } })()`)
      if (f) seen.push(f)
    }
    const missing = seen.filter((f) => !f.outline)
    check(`${name}: every control reached with Tab (${seen.length} stops) shows an outline (2px, or the browser's own ring)`, seen.length > 0 && missing.length === 0, missing.slice(0, 5))
  }

  await p.eval('localStorage.clear()')
  check('no console errors, failed requests or page exceptions (nothing filtered, so a missing favicon would show here)', p.problems.length === 0, p.problems)
})
