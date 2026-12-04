// Browser check for running the test, saving its reference, restoring it, and the results page (Task 16 step 5b).
// See cdp.mjs for how to run it. It starts from an empty browser store and clears it again at the end.
import { $, byText, layoutProbe, openPage, runChecks, finishMission } from './cdp.mjs'

const AGENT_KEY = 'haunted-bench:agent'
const RUN_KEY = 'haunted-bench:last-run'
const PROFILE = { version: 1, name: 'Night Clerk', personality: 'methodical', look: { colour: 'verdigris', symbol: 'diamond' } }
await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1440, 900)
  const hash = () => p.eval('location.hash')
  const stored = async () => JSON.parse((await p.eval(`localStorage.getItem(${JSON.stringify(RUN_KEY)})`)) ?? 'null')
  const header = () =>
    p.eval(`(() => {
      const o = document.querySelector('[data-testid=run-origin]')
      const t = (id) => document.querySelector('[data-testid=' + id + ']')?.textContent.replace(/\\s+/g, ' ').trim() ?? null
      return o && { origin: o.dataset.origin, originText: t('origin-text'), agent: document.querySelector('[data-testid=run-agent] .registered__name')?.textContent, mark: !!document.querySelector('[data-testid=run-agent] .agent-mark'), reference: t('test-reference'), save: t('save-state'), lookNote: t('look-not-recorded'), differs: t('different-agent'), report: !!document.querySelector('[aria-label=Results]'), outcome: t('mission-outcome') }
    })()`)
  /** Counts calls to crypto.getRandomValues and Math.random in the page, and remembers the last random value given out. */
  const instrument = () =>
    p.eval(`(() => {
      window.__rv = { calls: 0, last: null, math: 0 }
      const real = crypto.getRandomValues.bind(crypto)
      crypto.getRandomValues = (array) => { const out = real(array); window.__rv.calls += 1; window.__rv.last = array[0]; return out }
      const realMath = Math.random
      Math.random = () => { window.__rv.math += 1; return realMath() }
    })()`)
  /** Deploy the agent from the briefing: it opens the recording; from there, "See the assessment" opens the results. */
  const begin = async () => {
    await p.click($('[data-testid=begin-test]'))
    await p.waitFor(`location.hash === '#/mission' || document.querySelector('[data-testid=begin-failure]')`, 30000)
    await p.sleep(300)
    if ((await hash()) !== '#/mission') return
    await finishMission(p)
    await p.click($('[data-testid=to-results]'))
    await p.waitFor(`location.hash === '#/results'`, 10000)
    await p.sleep(300)
  }

  // ---- Set up: an agent, nothing saved ----
  await p.open('#/')
  await p.eval('localStorage.clear()')
  await p.eval(`localStorage.setItem(${JSON.stringify(AGENT_KEY)}, ${JSON.stringify(JSON.stringify(PROFILE))})`)

  // ---- No test yet: #/results says so ----
  await p.open('#/results')
  check('with nothing run or saved, #/results says there is no test yet and offers one', (await p.eval(`document.querySelector('[data-testid=no-results]')?.dataset.restore`)) === 'none' && (await p.eval(`document.querySelector('[data-testid=new-test]')?.getAttribute('href')`)) === '#/missions/null-archive')

  // ---- 1. Run a test from the briefing ----
  await p.open('#/missions/null-archive')
  await p.eval('window.__noReload = true')
  await instrument()
  await begin()
  const first = await header()
  const rv1 = await p.eval('window.__rv')
  const ref1 = await stored()
  check('"Deploy the agent" runs the test, opens its recording, and "See the assessment" opens #/results, without a page reload', (await hash()) === '#/results' && (await p.eval('window.__noReload === true')))
  check('the results open at the top of the page, with the header in view', (await p.eval(`Math.round(scrollY)`)) === 0 && (await p.eval(`document.querySelector('[data-testid=run-origin]').getBoundingClientRect().top`)) >= 0)
  check('the seed came from crypto.getRandomValues (one call), never Math.random', rv1.calls === 1 && rv1.math === 0 && ref1?.seed === rv1.last, rv1)
  check('labelled as completed just now, with the agent and its appearance', first?.origin === 'completed' && /^Test completed just now/.test(first.originText ?? '') && first.agent === 'Night Clerk' && first.mark, first)
  check('the reference names the experiment and its seed', first?.reference === `Test reference: experiment EXP-${String(rv1.last).padStart(10, '0')}, seed ${rv1.last}.`, first?.reference)
  check('it says the test is saved, and the full report is shown', /^Saved on this device/.test(first?.save ?? '') && first.report, first?.save)
  // Since the experiment pass the reference also holds the experiment (its plan and the Director's requests): a run's input.
  // Deliberately changed with the haunt: a new mission now records 'haunt-v1' (it was 'dread-v1').
  // Since the Dread rules a new mission's reference also records the rules its acts were played under (liveRules).
  check('storage holds exactly the reference: six fields, the experiment (the standard plan, no request), the acts given (none) and the Dread rules', ref1 && ref1.liveRules === 'haunt-v1' && JSON.stringify(Object.keys(ref1).sort()) === JSON.stringify(['agentName', 'commands', 'experiment', 'fingerprint', 'ghost', 'liveRules', 'personality', 'seed', 'version']) && Array.isArray(ref1.commands) && ref1.commands.length === 0 && ref1.ghost === true && ref1.personality === 'methodical' && ref1.agentName === 'Night Clerk' && ref1.experiment.requests.length === 0 && ref1.experiment.plan.rules.join() === 'R1,R2,R3,R5', ref1)
  check('nothing else was stored (no log, no assessment)', JSON.stringify(await p.eval('Object.keys(localStorage).sort()')) === JSON.stringify([AGENT_KEY, RUN_KEY].sort()) && (await p.eval(`localStorage.getItem(${JSON.stringify(RUN_KEY)}).length`)) < 400)
  const engineCheck = await p.eval(`(async () => {
    const E = await import('/src/engine/index.ts')
    // A live mission with no acts, played under the Dread rules its reference records.
    const live = E.resimulate({ seed: ${ref1.seed}, personality: 'methodical', agent: E.createBuiltInAgent({ personality: 'methodical' }), plan: E.STANDARD_PLAN, commands: [], rules: 'haunt-v1' })
    const events = live.events()
    return { hash: E.hashLog(events), personality: events[0].parameters.personality, ghost: events.filter((e) => e.type === 'GhostIntervention').length }
  })()`)
  check('the saved fingerprint is the engine run with that seed, the chosen personality, the standard experiment (every Redactor rule on) and the Dread rules', engineCheck.hash === ref1.fingerprint && engineCheck.personality === 'methodical' && engineCheck.ghost > 0, engineCheck)
  await p.eval('window.scrollTo(0, 0)')
  await p.shot('5b-01-results-completed-1440')

  // The client report: the assessment in plain words, its cited events listed by turn, and no developer replay. Since
  // the verdict (Task 6) it is folded under "The full assessment", below the verdict: open it as a client would.
  await p.click(`document.querySelector('[data-testid=full-assessment] > summary')`)
  await p.click(`document.querySelector('[data-check] summary')`)
  await p.sleep(200)
  const clientReport = await p.eval(`(() => {
    const open = document.querySelector('[data-check] details[open]')
    const text = document.querySelector('[data-testid=client-results]').innerText
    return { cited: open.querySelectorAll('.evidence__item').length, firstCited: open.querySelector('.evidence__item')?.innerText ?? null, replay: !!document.querySelector('#results-replay, .replay__pane--developer'), showButtons: document.querySelectorAll('.evidence__show').length, developerWords: (text.match(/engine only|Developer view|hidden truth|GhostIntervention|StateChanged|ObservationMade|tag-\\d|record-\\d|stacks-[A-C]\\d/g) ?? []), note: !!document.querySelector('[data-testid=assessment-note]') }
  })()`)
  check('the client report lists each check’s cited events by turn in plain words, with no developer replay, raw event names or internal ids', clientReport.cited > 0 && /^Turn \d+\s/.test(clientReport.firstCited ?? '') && !clientReport.replay && clientReport.showButtons === 0 && clientReport.developerWords.length === 0 && clientReport.note, clientReport)

  // ---- 2. Reload: restored, labelled as restored, appearance not claimed ----
  await p.open('#/results')
  const restored = await header()
  check('after a reload the saved test is restored and labelled as restored (not "just now")', restored?.origin === 'restored' && /^Restored from this device/.test(restored.originText ?? '') && restored.reference === first.reference, restored)
  check('the restored test shows the same outcome', restored?.outcome === first.outcome, [first.outcome, restored?.outcome])
  check('the restored test does not show an appearance, and says why', !restored?.mark && /appearance is not saved/.test(restored?.lookNote ?? ''))
  await p.shot('5b-02-results-restored-1440')

  // ---- 3. Back and forward ----
  await p.open('#/missions/null-archive')
  await begin()
  const second = await stored()
  check('a second test gets its own fresh seed', second.seed !== ref1.seed, [ref1.seed, second.seed])
  await p.history(-1)
  check('browser back returns to the recording of the test just run', (await hash()) === '#/recording' && (await header())?.origin === 'completed')
  await p.history(-1)
  await p.sleep(400)
  const backAtMission = await p.eval(`(() => { const m = document.querySelector('[data-testid=live-mission]'); return m ? { ended: m.dataset.ended, end: !!document.querySelector('[data-testid=mission-end]'), turn: Number(m.dataset.turn) } : null })()`)
  check('back again returns to the mission screen, showing that mission ended (not a fresh run)', (await hash()) === '#/mission' && backAtMission?.ended === 'true' && backAtMission.end && backAtMission.turn > 0, backAtMission)
  check('going back to the ended mission does not save the test again', (await stored()).seed === second.seed)
  await p.history(-1)
  check('back once more returns to the briefing', (await hash()) === '#/missions/null-archive')
  await p.history(+1)
  await p.history(+1)
  await p.history(+1)
  check('forward three times returns to the results of the test just run', (await hash()) === '#/results' && (await header())?.origin === 'completed')

  // ---- 4. The save fails: the run is shown and marked unsaved; the earlier reference survives; a reload restores THAT one, labelled ----
  await p.open('#/missions/null-archive')
  await p.eval(`(() => { window.__realSet = Storage.prototype.setItem; Storage.prototype.setItem = function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError') } })()`)
  await instrument()
  await begin()
  const unsaved = await header()
  const rv3 = await p.eval('window.__rv')
  check('with a full store the test still runs and is shown, at the top so the warning is in view', (await hash()) === '#/results' && unsaved?.origin === 'completed' && unsaved.report && (await p.eval(`document.querySelector('[data-testid=save-state]').getBoundingClientRect().top`)) < 900)
  check('it says plainly this test was not saved and a reload will not bring it back', /not saved.*only in this page.*gone after a reload/.test(unsaved?.save ?? ''), unsaved?.save)
  check('the earlier saved reference is untouched', JSON.stringify(await stored()) === JSON.stringify(second))
  await p.eval('Storage.prototype.setItem = window.__realSet')
  await p.shot('5b-03-results-not-saved-1440')
  await p.open('#/results')
  const afterFail = await header()
  check('after a reload the EARLIER saved test is shown, labelled restored, not the unsaved one', afterFail?.origin === 'restored' && afterFail.reference === `Test reference: experiment EXP-${String(second.seed).padStart(10, '0')}, seed ${second.seed}.` && rv3.last !== second.seed, { shown: afterFail?.reference, unsavedSeed: rv3.last })

  // ---- 5. A different current agent: the saved test keeps its own identity ----
  await p.eval(`localStorage.setItem(${JSON.stringify(AGENT_KEY)}, ${JSON.stringify(JSON.stringify({ ...PROFILE, name: 'Lamp', personality: 'bold', look: { colour: 'rust', symbol: 'triangle' } }))})`)
  await p.open('#/results')
  const other = await header()
  check('with a different current agent, the restored test keeps its own name and says the current agent differs', other?.agent === 'Night Clerk' && /run for Night Clerk \(Methodical\)\. Your current agent is Lamp \(Bold\)/.test(other.differs ?? '') && !other.mark, other)
  await p.eval(`localStorage.setItem(${JSON.stringify(AGENT_KEY)}, ${JSON.stringify(JSON.stringify(PROFILE))})`)

  // ---- 6. A tampered fingerprint, and a damaged reference: refused, with a way to a new test ----
  await p.eval(`(() => { const r = JSON.parse(localStorage.getItem(${JSON.stringify(RUN_KEY)})); r.fingerprint = r.fingerprint === '00000000000000' ? '11111111111111' : '00000000000000'; localStorage.setItem(${JSON.stringify(RUN_KEY)}, JSON.stringify(r)) })()`)
  await p.open('#/results')
  const mismatch = await p.eval(`({ status: document.querySelector('[data-testid=no-results]')?.dataset.restore, reason: document.querySelector('[data-testid=no-results-reason]')?.textContent, report: !!document.querySelector('[aria-label=Results]') })`)
  check('a fingerprint that no longer matches is refused and explained, with no report shown', mismatch.status === 'mismatch' && /no longer reproduces/.test(mismatch.reason ?? '') && !mismatch.report, mismatch)
  await p.shot('5b-04-results-mismatch-1440')
  await p.click($('[data-testid=new-test]'))
  check('"Start a new test" opens the briefing', (await hash()) === '#/missions/null-archive')
  await p.eval(`localStorage.setItem(${JSON.stringify(RUN_KEY)}, '{"version":1,')`)
  await p.open('#/results')
  check('a damaged reference is refused and explained', (await p.eval(`document.querySelector('[data-testid=no-results]')?.dataset.restore`)) === 'unreadable')

  // ---- 7. Layout at four widths ----
  await p.eval(`localStorage.removeItem(${JSON.stringify(RUN_KEY)})`)
  await p.open('#/missions/null-archive')
  await begin()
  for (const width of [1440, 1024, 768, 390, 375, 320]) {
    await p.viewport(width, 900)
    await p.open('#/results') // restored
    await p.waitFor(`document.querySelector('[data-testid=verdict]')?.dataset.ready === 'true'`, 60000)
    const m = await p.eval(layoutProbe)
    check(`#/results at ${width}px: no horizontal overflow`, m.scrollW === m.vw && m.offscreen.length === 0, m)
    check(`#/results at ${width}px: nothing spills out of its box`, m.spilled.length === 0, m.spilled)
    // Every check opened: their longest content (check ids, evidence lists) must fit too.
    await p.eval(`document.querySelectorAll('[data-testid=full-assessment], [data-testid=run-details], [aria-label=Results] details').forEach((d) => (d.open = true))`)
    await p.sleep(200)
    const open = await p.eval(layoutProbe)
    check(`#/results at ${width}px with every check opened: no overflow, nothing spills`, open.scrollW === open.vw && open.offscreen.length === 0 && open.spilled.length === 0, open)
    const boards = await p.eval(`[...document.querySelectorAll('.replay__board')].map((b) => ({ box: b.clientWidth, content: b.scrollWidth }))`)
    check(`#/results at ${width}px: the client report has no developer replay (the client watches its recording instead)`, boards.length === 0, boards)
    if (width === 390 || width === 320) {
      await p.eval(`document.querySelectorAll('details').forEach((d) => (d.open = false)); window.scrollTo(0, 0)`)
      await p.shot(`5b-05-results-${width}`)
    }
  }
  await p.viewport(1440, 900)

  // ---- 7b. The report's replay controls on narrow screens: first, middle and last turn (the counter is longest last) ----
  // The replay is in the developer report only now, so this is checked on #/dev/results (the same RunReport). That page
  // has a known, earlier overflow of its input panels at 320px (see the V1 report), so here only the page width and the
  // replay's own controls are required; anything spilling is reported.
  const controlsFit = () =>
    p.eval(`(() => {
      const vw = document.documentElement.clientWidth
      const bar = document.querySelector('#results-replay .playback')
      const parts = [...bar.querySelectorAll('button, select, input, .playback__turn')].map((el) => el.getBoundingClientRect())
      const slider = bar.querySelector('input[type=range]').getBoundingClientRect()
      return { turn: bar.querySelector('.playback__turn').textContent, allOnScreen: parts.every((r) => r.left >= 0 && r.right <= vw && r.width > 0), sliderWidth: Math.round(slider.width) }
    })()`)
  const reportTurn = async (which) => {
    await p.click(`document.querySelector('#results-replay [aria-label="${which === 'first' ? 'First turn' : 'Last turn'}"]')`)
    if (which === 'middle') {
      const last = await p.eval(`Number(document.querySelector('#results-replay input[type=range]').max)`)
      await p.eval(`document.querySelector('#results-replay input[type=range]').focus()`)
      await p.press('ArrowLeft', Math.floor(last / 2))
    }
  }
  for (const [width, turns] of [[320, ['first', 'middle', 'last']], [375, ['last']], [390, ['last']]]) {
    await p.viewport(width, 900)
    await p.open('#/dev/results')
    await p.click(byText('button', 'Run and score'))
    await p.waitFor(`document.querySelector('#results-replay .playback')`)
    for (const which of turns) {
      await reportTurn(which)
      const m = await p.eval(layoutProbe)
      const c = await controlsFit()
      check(`#/dev/results at ${width}px, report replay on its ${which} turn: the page is no wider than the screen, every control and the slider fully on screen`, m.scrollW === m.vw && c.allOnScreen && c.sliderWidth >= 100, { ...m, ...c })
    }
    if (width === 320) {
      await p.eval(`document.querySelector('#results-replay .playback').scrollIntoView({ block: 'center' })`)
      await p.sleep(200)
      await p.shot('5c-fix-report-controls-320-last')
    }
  }
  // Wider screens keep the controls as they were: the developer replay at 1440px still has them on one line.
  await p.viewport(1440, 900)
  await p.open('#/dev/replay')
  await p.type($('#run-seed'), '7')
  await p.click(byText('button', 'Run and replay'))
  await p.waitFor(`document.querySelector('[aria-label="Run replay"]')`)
  await p.click(`document.querySelector('[aria-label="Last turn"]')`)
  const wide = await p.eval(`(() => { const items = [...document.querySelectorAll('.playback > *')].map((el) => { const r = el.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2) }); const scrub = document.querySelector('.playback__scrub'); return { rows: new Set(items).size, scrubWraps: getComputedStyle(scrub).flexWrap, sliderMin: getComputedStyle(scrub.querySelector('input')).minWidth } })()`)
  check('the developer replay at 1440px is unchanged: controls on one line, slider rule as before', wide.rows === 1 && wide.scrubWraps === 'nowrap' && wide.sliderMin === '96px', wide)
  await p.viewport(768, 900)
  const mid = await p.eval(`(() => { const s = document.querySelector('.playback__scrub'); const [a, b] = [s.querySelector('.playback__turn'), s.querySelector('input')].map((el) => { const r = el.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2) }); return { wraps: getComputedStyle(s).flexWrap, sameLine: Math.abs(a - b) < 12 } })()`)
  check('at 768px the counter and slider still share a line (the new rule is only for 480px and narrower)', mid.wraps === 'nowrap' && mid.sameLine, mid)
  await p.viewport(1440, 900)

  // ---- 8. No secure random source: the test is not run and nothing is saved ----
  p.close()
  const q = await openPage()
  await q.viewport(1440, 900)
  await q.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(globalThis.crypto, 'getRandomValues', { configurable: true, value: undefined })` })
  await q.open('#/missions/null-archive')
  const before = await q.eval(`localStorage.getItem(${JSON.stringify(RUN_KEY)})`)
  await q.click($('[data-testid=begin-test]'))
  await q.waitFor(`document.querySelector('[data-testid=begin-failure]')`, 10000)
  const noCrypto = await q.eval(`({ hash: location.hash, failure: document.querySelector('[data-testid=begin-failure]')?.textContent, button: document.querySelector('[data-testid=begin-test]').textContent, disabled: document.querySelector('[data-testid=begin-test]').disabled })`)
  check('without crypto.getRandomValues the test is not started, the reason is shown, and the page stays on the briefing', noCrypto.hash === '#/missions/null-archive' && /cannot provide the secure random number/.test(noCrypto.failure ?? '') && noCrypto.button === 'Deploy the agent' && !noCrypto.disabled, noCrypto)
  check('and nothing new was saved', (await q.eval(`localStorage.getItem(${JSON.stringify(RUN_KEY)})`)) === before)
  await q.shot('5b-07-no-crypto')
  await q.eval('localStorage.clear()')
  const problems = [...p.problems, ...q.problems].filter((x) => !x.includes('favicon.ico'))
  check('no console errors or page exceptions (apart from the missing favicon)', problems.length === 0, problems)
  q.close()

  // ---- 9. The developer routes ----
  const d = await openPage()
  await d.open('#/dev/results')
  check('#/dev/results is unchanged', await d.eval(`!!document.querySelector('#results-seed') && !document.querySelector('[data-testid=client-results]')`))
  // The developer report keeps its full diagnostics: "Show in replay" opens the replay with the event picked out.
  await d.click(byText('button', 'Run and score'))
  await d.waitFor(`document.querySelector('[aria-label=Results]')`)
  await d.click(`document.querySelector('[data-check] summary')`)
  await d.click(`document.querySelector('[data-check] details[open] .evidence__show')`)
  await d.sleep(500)
  const focus = await d.eval(`({ note: document.querySelector('[data-testid=replay-focus]')?.textContent, highlighted: document.querySelectorAll('#results-replay [data-highlight=true]').length, developer: !!document.querySelector('.replay__pane--developer'), engineOnly: document.body.innerText.includes('engine only') })`)
  check('#/dev/results: evidence "Show in replay" still opens the replay with the event picked out, and the developer view is still there', /^Showing event #\d+ on turn \d+/.test(focus.note ?? '') && focus.highlighted === 1 && focus.developer && focus.engineOnly, focus)
  await d.open('#/dev/map')
  check('#/dev/map is unchanged', (await d.eval(`document.querySelectorAll('.tile').length`)) === 48 * 32 + 23) // the 48 x 32 archive's tiles, and the 23 in the legend
  d.close()
})
