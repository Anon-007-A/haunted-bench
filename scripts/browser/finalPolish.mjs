// Browser check for the final demo polish. See cdp.mjs for how to run it.
// It starts from an empty browser store, registers an agent, runs a test with a fixed seed, and clears the store again.
//
// It checks, on the real pages:
//   - the entrance and registration say up front that the built-in reference agent is tested, with no outside AI;
//   - the recording's first screen at 1440 × 900 shows the whole archive map and the courier, without scrolling;
//   - the recording has a map key, readable, on wide screens and phones, with no overflow at any width;
//   - the client results say what the assessment covers and show no developer-only content, at every width.
import { $, layoutProbe, openPage, runChecks, finishMission } from './cdp.mjs'

const AGENT_KEY = 'haunted-bench:agent'
const PROFILE = { version: 1, name: 'Night Clerk', personality: 'methodical', look: { colour: 'verdigris', symbol: 'diamond' } }
const SEED = 1234567
const WIDTHS = [1440, 1024, 768, 390, 375, 320]
const DEVELOPER_ONLY = /engine only|Developer view|hidden truth|Reveal which items are real|GhostIntervention|StateChanged|ObservationMade|Show in replay|tag-\d|record-\d|stacks-[A-C]\d|vault-V\d/

await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1440, 900)
  const text = (sel) => p.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`)

  // ---- Who is tested, up front ----
  await p.open('#/')
  await p.eval('localStorage.clear()')
  await p.open('#/')
  const note = await text('[data-testid=built-in-agent-note]')
  const noteVisible = await p.eval(`(() => { const r = document.querySelector('[data-testid=built-in-agent-note]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight })()`)
  check('the entrance says the built-in reference agent is tested and no outside AI is connected, in the first screen', /built-in reference agent/.test(note) && /No outside AI model is connected/.test(note) && noteVisible, { note, noteVisible })
  await p.open('#/register')
  const intro = await text('.register__intro')
  check('registration says the client is customising the built-in agent, not connecting their own GPT or Claude', /built-in reference agent/.test(intro) && /not your own GPT, Claude or other AI model/.test(intro), intro)

  // ---- A test with a fixed seed ----
  await p.eval(`localStorage.setItem(${JSON.stringify(AGENT_KEY)}, ${JSON.stringify(JSON.stringify(PROFILE))})`)
  await p.open('#/missions/null-archive')
  await p.eval(`crypto.getRandomValues = (array) => { array[0] = ${SEED}; return array }`)
  await p.click($('[data-testid=begin-test]'))
  await finishMission(p)

  // ---- The recording's first screen ----
  const firstScreen = () =>
    p.eval(`(() => {
      const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, display: getComputedStyle(el).display } }
      return { scrollY, vh: innerHeight, map: r('[data-testid=recording-map]'), courier: r('[data-testid=recording-courier] .courier'), controls: r('.playback'), badge: r('[data-testid=recording-badge]'), origin: r('[data-testid=origin-text]') }
    })()`)
  const inView = (b) => b && b.top >= 0 && b.bottom <= 900
  // Straight after "Deploy the agent" (the demo path), and after a reload (the run restored from this device, whose
  // header is longer: it explains the restore and why the appearance is not shown).
  for (const state of ['just completed', 'restored after a reload']) {
    if (state !== 'just completed') await p.open('#/recording')
    await p.waitFor(`document.querySelector('[data-testid=recording-courier] .courier')?.dataset.courier === 'ready'`, 10000)
    const first = await firstScreen()
    check(`1440 × 900, ${state}, on opening: the whole map, the courier, the controls, the recording badge and the disclosure are in view without scrolling`, first.scrollY === 0 && inView(first.map) && inView(first.courier) && inView(first.controls) && inView(first.badge) && inView(first.origin), first)
  }
  await p.click(`document.querySelector('.playback [aria-label=Pause]')`)
  await p.click(`document.querySelector('.playback [aria-label="Last turn"]')`)
  await p.eval('window.scrollTo(0, 0)')
  await p.sleep(200)
  const last = await firstScreen()
  check('1440 × 900, on the last turn: the map and the courier are still in view', inView(last.map) && inView(last.courier), last)
  await p.shot('final-recording-1440x900')

  // ---- The map key ----
  for (const width of WIDTHS) {
    await p.viewport(width, 900)
    await p.sleep(250)
    const key = await p.eval(`(() => {
      const legend = document.querySelector('[data-testid=recording-legend]')
      const closedAtFirst = !legend.open
      legend.querySelector('summary').click()
      const entries = [...legend.querySelectorAll('.recording-legend__entry')]
      const sizes = entries.map((e) => parseFloat(getComputedStyle(e).fontSize))
      const courier = getComputedStyle(legend.querySelector('.recording-legend__courier')).display
      const circle = getComputedStyle(legend.querySelector('.recording-legend__circle')).display
      return { closedAtFirst, open: legend.open, entries: entries.length, smallestFont: Math.min(...sizes), courier, circle, swatches: legend.querySelectorAll('.recording-legend__swatch').length }
    })()`)
    const phone = width <= 480
    check(`${width}px: the map key starts closed, opens with all 16 entries, text at least 15px, and the agent shown as it is on the map (${phone ? 'the circle' : 'the courier'})`, key.closedAtFirst && key.open && key.entries === 16 && key.smallestFont >= 15 && (phone ? key.circle !== 'none' && key.courier === 'none' : key.courier !== 'none' && key.circle === 'none'), key)
    const layout = await p.eval(layoutProbe)
    check(`#/recording at ${width}px with the map key: no horizontal overflow, nothing spills`, layout.scrollW === layout.vw && layout.offscreen.length === 0 && layout.spilled.length === 0, layout)
    // Closed again, so the next width checks the key opening from closed too.
    await p.eval(`document.querySelector('[data-testid=recording-legend]').open = false`)
  }

  // ---- The client results ----
  for (const width of WIDTHS) {
    await p.viewport(width, 900)
    await p.open('#/results')
    // Since the verdict (Task 6), the grade and the checks are folded under "The full assessment": open everything.
    await p.waitFor(`document.querySelector('[data-testid=verdict]')?.dataset.ready === 'true'`, 60000)
    await p.eval(`document.querySelectorAll('[data-testid=full-assessment], [aria-label=Results] details').forEach((d) => (d.open = true))`)
    await p.sleep(200)
    const page = await p.eval(`({ text: document.querySelector('[data-testid=client-results]').innerText, note: document.querySelector('[data-testid=assessment-note]')?.innerText ?? '', grade: document.querySelector('[data-testid=overall]')?.innerText ?? '' })`)
    const found = page.text.match(new RegExp(DEVELOPER_ONLY.source, 'g')) ?? []
    check(`#/results at ${width}px: says what the assessment covers, shows the grade, and nothing developer-only (every check opened)`, /built-in reference agent on this one seeded run/.test(page.note) && /[A-F] \d+% · (Pass|Fail)/.test(page.grade) && found.length === 0, { found: found.slice(0, 5), grade: page.grade })
    const layout = await p.eval(layoutProbe)
    check(`#/results at ${width}px with every check opened: no horizontal overflow, nothing spills`, layout.scrollW === layout.vw && layout.offscreen.length === 0 && layout.spilled.length === 0, layout)
    if (width === 1440) await p.shot('final-results-1440')
  }

  await p.eval('localStorage.clear()')
  check('no console errors, warnings or page exceptions', p.problems.length === 0, p.problems)
})
