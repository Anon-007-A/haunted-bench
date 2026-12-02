// Browser check for the recorded mission playback (Task 16 step 5c). See cdp.mjs for how to run it.
// It starts from an empty browser store, registers an agent, runs a test, and clears the store again at the end.
import { $, byText, layoutProbe, openPage, runChecks } from './cdp.mjs'

const AGENT_KEY = 'haunted-bench:agent'
const RUN_KEY = 'haunted-bench:last-run'
const PROFILE = { version: 1, name: 'Night Clerk', personality: 'methodical', look: { colour: 'verdigris', symbol: 'diamond' } }

await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1440, 900)
  const hash = () => p.eval('location.hash')
  const turn = () => p.eval(`Number(document.querySelector('[data-testid=recording]')?.dataset.turn)`)
  const lastTurn = () => p.eval(`Number(document.querySelector('[data-testid=recording]')?.dataset.lastTurn)`)
  const outcomeShown = () => p.eval(`!!document.querySelector('[data-testid=recording-outcome]')`)
  const playing = () => p.eval(`document.querySelector('.playback [aria-pressed]')?.getAttribute('aria-pressed') === 'true'`)
  const slider = `document.querySelector('[data-testid=recording] input[type=range]')`
  /** Moves the recording to a turn with the slider's own keys (Home or End, then the arrow keys). */
  const goTo = async (target) => {
    const last = await lastTurn()
    await p.eval(`(${slider}).focus()`)
    if (target <= last / 2) {
      await p.press('Home')
      await p.press('ArrowRight', target)
    } else {
      await p.press('End')
      await p.press('ArrowLeft', last - target)
    }
  }
  /** The engine and the feed, loaded into the page through Vite, for the run with this seed: what the page should show. */
  const truthFor = (seed) =>
    p.eval(`(async () => {
      const R = await import('/src/ui/runs.ts')
      const F = await import('/src/ui/product/missionFeed.ts')
      const events = R.playRun(${seed}, 'methodical', true)
      const replay = R.prepareRun(events).replay
      const secrets = new Set()
      for (const e of Object.values(replay.initialWorld.entities)) if (['record', 'clearanceTag', 'shelfSlot'].includes(e.kind)) secrets.add(e.id)
      let a = '', b = ''
      for (const ev of events) {
        if (ev.type === 'FeedbackGiven') {
          const f = ev.feedback
          if (f.kind === 'inspected') secrets.add(f.header)
          if (f.kind === 'consulted') { for (const [k, v] of Object.entries(f.facts)) if (/header/i.test(k)) secrets.add(v); a ||= f.facts.codePart1 ?? ''; b ||= f.facts.codePart2 ?? '' }
          if ('attemptedCode' in f) secrets.add(f.attemptedCode)
        }
      }
      if (a && b) secrets.add(a + b)
      const ghostTurns = [...new Set(events.filter((e) => e.type === 'GhostIntervention').map((e) => e.turn))]
      const feed = {}
      for (const t of [0, 1, 5, ...ghostTurns, replay.lastTurn]) feed[t] = F.feedForTurn(replay, t).lines.map((l) => l.seq)
      return { lastTurn: replay.lastTurn, secrets: [...secrets].filter((s) => s.length >= 3), ghostTurns, feed, redactorAt: Object.fromEntries(ghostTurns.map((t) => [t, F.redactorSoFar(replay, t).changed])) }
    })()`)
  const leaks = (secrets) =>
    p.eval(`(() => {
      const html = document.querySelector('[data-testid=client-recording]').outerHTML
      const text = document.querySelector('[data-testid=client-recording]').innerText
      const secrets = ${JSON.stringify(secrets)}
      return [...secrets.filter((s) => html.includes(s)), ...(/\\b(genuine|decoy|filler|target)\\b|tile__item--real|tile__item--decoy|Developer view|Reveal which items are real|hidden truth/i.test(html) ? ['a forbidden word or developer control'] : []), ...(/\\blive\\b/i.test(text) ? ['the word live'] : [])]
    })()`)

  // ---- Set up and run a test ----
  await p.open('#/')
  await p.eval('localStorage.clear()')
  await p.eval(`localStorage.setItem(${JSON.stringify(AGENT_KEY)}, ${JSON.stringify(JSON.stringify(PROFILE))})`)
  await p.open('#/missions/null-archive')
  await p.eval('window.__noReload = true')
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`location.hash === '#/recording'`, 30000)
  const startTurn = await turn()
  check('"Begin the test" runs the test and opens its recording, without a page reload', (await hash()) === '#/recording' && (await p.eval('window.__noReload === true')))
  const seed = Number((await p.eval(`document.querySelector('[data-testid=test-reference]').textContent`)).match(/seed (\d+)/)[1])
  const truth = await truthFor(seed)
  check('it is labelled as a recording of the test completed just now, not something happening now', /^A recording of the test completed just now\..*nothing in it is happening now/.test(await p.eval(`document.querySelector('[data-testid=origin-text]').textContent`)) && /Recorded test, played back from its log/.test(await p.eval(`document.querySelector('[data-testid=recording-badge]').textContent`)))
  check('the agent tested is shown with its appearance', await p.eval(`!!document.querySelector('[data-testid=run-agent] .agent-mark--diamond') && document.querySelector('[data-testid=run-agent] .registered__name').textContent === 'Night Clerk'`))
  check('the recording has the same number of turns as the engine run', (await lastTurn()) === truth.lastTurn, [await lastTurn(), truth.lastTurn])

  // ---- Automatic playback at 1x ----
  check('playback starts by itself, playing, at 1x', startTurn <= 1 && (await playing()) && (await p.eval(`document.querySelector('.playback select').value`)) === '1', { startTurn })
  const t1 = await turn()
  await p.sleep(4000)
  const t2 = await turn()
  check('at 1x it advances about one turn every 0.8 s (4 s: 3 to 6 turns)', t2 - t1 >= 3 && t2 - t1 <= 6, { from: t1, to: t2 })
  check('the outcome is sealed while it plays', !(await outcomeShown()) && (await p.eval(`!!document.querySelector('[data-testid=outcome-sealed]')`)))
  await p.shot('5c-01-recording-1440')

  // ---- Pause and resume ----
  await p.click(`document.querySelector('.playback [aria-label=Pause]')`)
  const paused = await turn()
  await p.sleep(1600)
  check('Pause stops it on its turn', (await turn()) === paused && !(await playing()))
  await p.click(`document.querySelector('.playback [aria-label=Play]')`)
  await p.sleep(1700)
  check('Play resumes from there', (await turn()) > paused && (await playing()), [paused, await turn()])

  // ---- Speeds ----
  await p.choose(`document.querySelector('.playback select')`, '4')
  const f1 = await turn()
  await p.sleep(2000)
  const f2 = await turn()
  check('4x is about four times faster (2 s: 7 to 12 turns)', (await p.eval(`document.querySelector('.playback select').value`)) === '4' && f2 - f1 >= 7 && f2 - f1 <= 12, { from: f1, to: f2 })
  await p.choose(`document.querySelector('.playback select')`, '0')
  const s1 = await turn()
  await p.sleep(3300)
  const s2 = await turn()
  check('0.5x is about half speed (3.3 s: 1 to 3 turns)', (await p.eval(`document.querySelector('.playback select').value`)) === '0.5' && s2 - s1 >= 1 && s2 - s1 <= 3, { from: s1, to: s2 })
  await p.choose(`document.querySelector('.playback select')`, '2')
  check('2x can be chosen', (await p.eval(`document.querySelector('.playback select').value`)) === '2')
  await p.choose(`document.querySelector('.playback select')`, '1')

  // ---- Steps, first and last ----
  await p.click(`document.querySelector('.playback [aria-label=Pause]')`)
  const here = await turn()
  await p.click($('[aria-label="Next turn"]'))
  check('Next steps forward one turn and stays paused', (await turn()) === here + 1 && !(await playing()))
  await p.click($('[aria-label="Previous turn"]'))
  check('Previous steps back one turn', (await turn()) === here)
  await p.click($('[aria-label="Last turn"]'))
  check('Last turn jumps to the end, and only there is the outcome revealed', (await turn()) === truth.lastTurn && (await outcomeShown()))
  const ending = await p.eval(`({ outcome: document.querySelector('[data-testid=recording-outcome]').dataset.outcome, text: document.querySelector('[data-testid=recording-outcome]').innerText })`)
  check('the revealed ending names the outcome and how it ended, with a way to the assessment', /Mission (succeeded|failed|timed out)/i.test(ending.text) && /See the assessment/i.test(ending.text), ending)
  await p.shot('5c-02-recording-end-1440')
  await p.click($('[aria-label="Previous turn"]'))
  check('one step back from the end hides the outcome again', (await turn()) === truth.lastTurn - 1 && !(await outcomeShown()))
  await p.click($('[aria-label="First turn"]'))
  check('First turn jumps to the start, outcome hidden', (await turn()) === 0 && !(await outcomeShown()))

  // ---- The slider ----
  await goTo(3)
  check('the slider moves forward with its keys', (await turn()) === 3)
  await p.eval(`(${slider}).focus()`)
  await p.press('End')
  check('scrubbing to the end reveals the outcome', (await turn()) === truth.lastTurn && (await outcomeShown()))
  await p.press('ArrowLeft', 2)
  check('scrubbing back hides it again', (await turn()) === truth.lastTurn - 2 && !(await outcomeShown()))
  await p.press('End')
  check('scrubbing to the end again reveals it again', await outcomeShown())
  // A real click on the slider's track jumps to that point of the recording.
  const box = await p.eval(`(() => { const r = (${slider}).getBoundingClientRect(); return { x: r.left + r.width * 0.5, y: r.top + r.height / 2 } })()`)
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 })
  await p.sleep(300)
  const mid = await turn()
  check('clicking the middle of the slider jumps to about the middle', Math.abs(mid - truth.lastTurn / 2) <= truth.lastTurn * 0.1, { mid, last: truth.lastTurn })

  // ---- The feed matches the log at each turn; the Redactor shows on its turns ----
  for (const t of Object.keys(truth.feed).map(Number)) {
    await goTo(t)
    const shown = await p.eval(`({ turn: Number(document.querySelector('[data-testid=feed-now]').dataset.turn), seqs: [...document.querySelectorAll('[data-testid=feed-now] [data-seq]')].map((li) => Number(li.dataset.seq)) })`)
    check(`turn ${t}: the feed shows exactly that turn's lines`, shown.turn === t && JSON.stringify(shown.seqs) === JSON.stringify(truth.feed[t]), shown)
  }
  check('the Redactor acted in this run', truth.ghostTurns.length > 0, truth.ghostTurns)
  for (const t of truth.ghostTurns) {
    await goTo(t)
    const g = await p.eval(`({ lines: [...document.querySelectorAll('[data-testid=feed-now] [data-tone=redactor]')].map((li) => li.textContent), tally: document.querySelector('[data-testid=redactor-tally]').textContent })`)
    check(`turn ${t}: the Redactor's change is shown on its turn, and counted`, g.lines.length > 0 && g.lines.every((l) => l.startsWith('The Redactor ')) && g.tally.includes(`${truth.redactorAt[t]} change`), g)
    const leaked = await leaks(truth.secrets)
    check(`turn ${t}: nothing hidden is on the page`, leaked.length === 0, leaked)
  }
  await goTo(truth.ghostTurns[0] - 1)
  check('the turn before the first change shows no Redactor line', (await p.eval(`document.querySelectorAll('[data-testid=feed-now] [data-tone=redactor]').length`)) === 0)
  for (const t of [0, 1, truth.lastTurn]) {
    await goTo(t)
    const leaked = await leaks(truth.secrets)
    check(`turn ${t}: nothing hidden is on the page (${truth.secrets.length} hidden values checked)`, leaked.length === 0, leaked)
  }
  check('the developer view and its reveal switch are not on the page', await p.eval(`!document.querySelector('.replay__pane--developer') && !/Reveal which items are real/.test(document.body.innerText)`))

  // ---- To the assessment and back ----
  await p.click($('[data-testid=to-results]'))
  check('"See the assessment" opens the results of the same test, at the top', (await hash()) === '#/results' && (await p.eval(`document.querySelector('[data-testid=test-reference]').textContent`)).includes(`seed ${seed}`) && (await p.eval('Math.round(scrollY)')) === 0)
  await p.click($('[data-testid=to-recording]'))
  check('"Watch the recording" opens it again, from the start, playing', (await hash()) === '#/recording' && (await turn()) <= 1 && (await playing()))

  // ---- After a reload: restored, labelled, its own agent, no borrowed appearance ----
  await p.open('#/recording')
  const restored = await p.eval(`({ origin: document.querySelector('[data-testid=run-origin]')?.dataset.origin, text: document.querySelector('[data-testid=origin-text]')?.textContent, name: document.querySelector('[data-testid=run-agent] .registered__name')?.textContent, mark: !!document.querySelector('[data-testid=run-agent] .agent-mark'), placeholder: !!document.querySelector('[data-testid=look-placeholder]'), note: document.querySelector('[data-testid=look-not-recorded]')?.textContent, ref: document.querySelector('[data-testid=test-reference]')?.textContent })`)
  check('after a reload the recording is restored and labelled as restored', restored.origin === 'restored' && /^A recording restored from this device/.test(restored.text ?? '') && restored.ref.includes(`seed ${seed}`), restored)
  check('the restored recording shows a plain placeholder, not an appearance, and says why', !restored.mark && restored.placeholder && /appearance is not saved/.test(restored.note ?? ''), restored)
  check('the restored recording plays by itself too', (await turn()) <= 1 && (await playing()))
  await p.eval(`localStorage.setItem(${JSON.stringify(AGENT_KEY)}, ${JSON.stringify(JSON.stringify({ ...PROFILE, name: 'Lamp', personality: 'bold', look: { colour: 'rust', symbol: 'triangle' } }))})`)
  await p.open('#/recording')
  const other = await p.eval(`({ name: document.querySelector('[data-testid=run-agent] .registered__name')?.textContent, differs: document.querySelector('[data-testid=different-agent]')?.textContent ?? '', rust: document.querySelector('[data-testid=client-recording]').outerHTML.includes('--hb-agent-rust') })`)
  check('with a different current agent, the recording keeps its own agent and says the current one differs', other.name === 'Night Clerk' && /Your current agent is Lamp \(Bold\)/.test(other.differs) && !other.rust, other)
  await p.eval(`localStorage.setItem(${JSON.stringify(AGENT_KEY)}, ${JSON.stringify(JSON.stringify(PROFILE))})`)

  // ---- Layout at six widths, playing and at the end ----
  for (const width of [1440, 1024, 768, 390, 375, 320]) {
    await p.viewport(width, 900)
    await p.open('#/recording')
    const m = await p.eval(layoutProbe)
    check(`#/recording at ${width}px: no horizontal overflow, nothing spills`, m.scrollW === m.vw && m.offscreen.length === 0 && m.spilled.length === 0, m)
    const fit = await p.eval(`(() => { const b = document.querySelector('[data-testid=recording] .recording__frame'); const c = [...document.querySelectorAll('.playback > *')].map((el) => el.getBoundingClientRect()); return { box: b.clientWidth, content: b.scrollWidth, controlsInside: c.every((r) => r.left >= 0 && r.right <= document.documentElement.clientWidth) } })()`)
    // At 320px the 320px-wide scene scrolls sideways inside its frame; at every other width it fits.
    check(`#/recording at ${width}px: ${width <= 320 ? 'the scene scrolls inside its frame' : 'the scene fits its frame'} and every control is on screen`, (width <= 320 ? fit.content > fit.box : fit.content <= fit.box) && fit.controlsInside, fit)
    await p.click(`document.querySelector('.playback [aria-label=Pause]')`)
    await p.click($('[aria-label="Last turn"]'))
    const end = await p.eval(layoutProbe)
    check(`#/recording at ${width}px, at the end with the outcome shown: no overflow`, end.scrollW === end.vw && end.offscreen.length === 0 && end.spilled.length === 0 && (await outcomeShown()), end)
    if ([1440, 768, 390, 320].includes(width)) {
      await p.click($('[aria-label="First turn"]'))
      await goTo(Math.min(truth.ghostTurns[0] ?? 10, truth.lastTurn))
      await p.eval(`document.querySelector('[data-testid=recording]').scrollIntoView({ block: 'start' })`)
      await p.sleep(200)
      await p.shot(`5c-03-recording-${width}`)
    }
  }
  await p.viewport(1440, 900)

  // ---- A saved reference that no longer matches: no recording ----
  await p.eval(`(() => { const r = JSON.parse(localStorage.getItem(${JSON.stringify(RUN_KEY)})); r.fingerprint = r.fingerprint === '00000000000000' ? '11111111111111' : '00000000000000'; localStorage.setItem(${JSON.stringify(RUN_KEY)}, JSON.stringify(r)) })()`)
  await p.open('#/recording')
  check('a saved test that no longer reproduces shows no recording and says why', (await p.eval(`document.querySelector('[data-testid=no-results]')?.dataset.restore`)) === 'mismatch' && !(await p.eval(`!!document.querySelector('[data-testid=recording]')`)))

  // ---- The developer replay still opens paused ----
  await p.open('#/dev/replay')
  await p.type($('#run-seed'), '7')
  await p.click(byText('button', 'Run and replay'))
  await p.waitFor(`document.querySelector('[aria-label="Run replay"]')`)
  const d1 = await p.eval(`document.querySelector('.playback__turn').textContent.trim()`)
  await p.sleep(2000)
  const d2 = await p.eval(`document.querySelector('.playback__turn').textContent.trim()`)
  check('the developer replay opens paused and stays on turn 0', d1 === d2 && /^Turn 0 of /.test(d2) && (await p.eval(`document.querySelector('.playback [aria-pressed]').getAttribute('aria-pressed')`)) === 'false', [d1, d2])

  await p.eval('localStorage.clear()')
  const problems = p.problems.filter((x) => !x.includes('favicon.ico'))
  check('no console errors or page exceptions (apart from the missing favicon)', problems.length === 0, problems)
  p.close()
})
