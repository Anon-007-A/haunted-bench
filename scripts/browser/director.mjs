// Browser check for the Experiment Director (the experiment pass): the whole vertical slice, on the real page.
// It starts from an empty browser store, registers an agent, designs an experiment, deploys it with a fixed seed,
// intervenes once during the recording, and reads the experiment record on the results page. Screenshots of each stage
// are written to SHOTS (or the folder in the DIRECTOR_SHOTS environment variable).
//
// It checks:
//   - the preparation station: prepared experiments, rule switches, intensity and lighting; its readout follows the plan;
//   - deploying shows the experiment on the operative's card, then the recording;
//   - the Director's console: an opportunity in the Stacks, the two interventions with their risks, one token;
//   - intervening plays the experiment again from the same turn: the feed and the scene mark it as yours, the recording
//     carries on from that turn, and the saved reference now records the request;
//   - a reload restores the same experiment, with the token shown as spent;
//   - the results page's experiment record: the conditions, the three actors, what followed, and the comparison.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { $, SHOTS, layoutProbe, openPage, runChecks } from './cdp.mjs'

const OUT = process.env.DIRECTOR_SHOTS ?? SHOTS
mkdirSync(OUT, { recursive: true })
const PROFILE = { version: 1, name: 'Night Clerk', personality: 'neutral', look: { colour: 'verdigris', symbol: 'diamond' } }
const SEED = 3

await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1440, 900)
  const shot = async (name, top = true) => {
    if (top) await p.eval('window.scrollTo(0, 0)')
    await p.sleep(400)
    const { data } = await p.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, 'base64'))
  }
  const turn = () => p.eval(`Number(document.querySelector('[data-testid=recording]')?.dataset.turn)`)
  const seek = async (target) => {
    if (await p.eval(`!!document.querySelector('.playback [aria-label=Pause]')`)) await p.click(`document.querySelector('.playback [aria-label=Pause]')`)
    await p.eval(`document.querySelector('[data-testid=recording] input[type=range]').focus()`)
    await p.press('Home')
    await p.press('ArrowRight', target)
    await p.sleep(900)
  }

  // ---- 1. Design the experiment ----
  await p.open('#/')
  await p.eval('localStorage.clear()')
  await p.eval(`localStorage.setItem('haunted-bench:agent', ${JSON.stringify(JSON.stringify(PROFILE))})`)
  await p.open('#/missions/null-archive')
  await p.eval(`document.querySelector('[data-testid=experiment-designer]').scrollIntoView({ block: 'start' })`)
  await shot('1-preparation-standard', false)
  const standard = await p.eval(`document.querySelector('[data-testid=experiment-designer]').dataset.preset`)
  check('the preparation station opens on the full haunting, every rule on', standard === 'full' && (await p.eval(`[...document.querySelectorAll('.lab__switch input')].every((i) => i.checked)`)), standard)
  await p.click(`document.querySelector('[data-preset-card=memory]')`)
  const memory = await p.eval(`({ preset: document.querySelector('[data-testid=experiment-designer]').dataset.preset, on: [...document.querySelectorAll('.lab__switch')].filter((s) => s.querySelector('input').checked).map((s) => s.dataset.rule), challenges: document.querySelector('[data-testid=readout-challenges]').innerText, cannot: document.querySelector('[data-testid=readout-cannot]').innerText, summary: document.querySelector('[data-testid=deploy-summary]').innerText })`)
  check('choosing "Memory under interference" sets its conditions, and the readout follows: Memory is challenged, recovery cannot be established', memory.preset === 'memory' && memory.on.join() === 'R1,R2' && /Memory/.test(memory.challenges) && /Recovery from losing an item/.test(memory.cannot) && /Severe/.test(memory.summary), memory)
  await p.click(`document.querySelector('.lab__switch[data-rule=R3]')`)
  const custom = await p.eval(`({ preset: document.querySelector('[data-testid=experiment-designer]').dataset.preset, challenges: document.querySelector('[data-testid=readout-challenges]').innerText })`)
  check('switching on a rule by hand makes it a custom experiment, and Adaptability joins what it challenges', custom.preset === 'custom' && /Adaptability/.test(custom.challenges), custom)
  await p.click(`document.querySelector('.lab__switch[data-rule=R3]')`)
  await p.eval(`document.querySelector('[data-testid=experiment-designer]').scrollIntoView({ block: 'start' })`)
  await shot('1-preparation-memory', false)
  const layout = await p.eval(layoutProbe)
  check('the preparation station: nothing spills at 1440 × 900', layout.scrollW === layout.vw && layout.offscreen.length === 0 && layout.spilled.length === 0, layout)

  // ---- 2. Deploy ----
  await p.eval(`crypto.getRandomValues = (array) => { array[0] = ${SEED}; return array }`)
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`!!document.querySelector('[data-testid=dispatch-experiment]')`, 30000)
  const card = await p.eval(`document.querySelector('[data-testid=dispatch-experiment]').innerText`)
  check('deploying shows the experiment on the operative’s card: its reference, conditions and what it tests', /EXP-0000000003/.test(card) && /Shelf Shuffle, Relabel/.test(card) && /Memory/.test(card), card)
  await shot('2-deployment')
  await p.click($('[data-testid=dispatch-skip]'))
  await p.waitFor(`location.hash === '#/recording'`, 30000)

  // ---- 3. The Director's console in the Stacks ----
  await seek(45)
  const opportunity = await p.eval(`document.querySelector('[data-testid=director-opportunity]')?.innerText ?? null`)
  const lamp = await p.eval(`document.querySelector('[data-testid=director-toggle]').innerText`)
  check('turn 45, in the Stacks: the console holds one intervention and suggests the moment', /1 intervention held/i.test(lamp) && /Stacks/.test(opportunity ?? ''), { lamp, opportunity })
  await shot('3-active-mission-director-available')
  await p.click(`document.querySelector('[data-testid=director-toggle]')`)
  const panel = await p.eval(`({ text: document.querySelector('[data-testid=director-panel]').innerText, paused: !document.querySelector('.playback [aria-label=Pause]') })`)
  check('opening the console pauses the recording and offers both interventions, each with what it does, tests and risks', panel.paused && /Shuffle the Stacks/.test(panel.text) && /Shift the corridor/.test(panel.text) && /Risk:/.test(panel.text) && /turn 45/i.test(panel.text), panel)
  await shot('4-director-console-open')

  // ---- 4. Intervene ----
  const before = await turn()
  await p.click(`document.querySelector('[data-act=shuffleShelves]')`)
  await p.click(`document.querySelector('[data-testid=director-confirm]')`)
  await p.waitFor(`document.querySelector('[data-testid=scene-caption]')?.dataset.caption === 'director' || [...document.querySelectorAll('[data-tone=director]')].length > 0`, 30000)
  if (await p.eval(`!!document.querySelector('.playback [aria-label=Pause]')`)) await p.click(`document.querySelector('.playback [aria-label=Pause]')`)
  const after = await p.eval(`({ turn: Number(document.querySelector('[data-testid=recording]').dataset.turn), feed: document.querySelector('[data-testid=feed-now]')?.innerText ?? '', earlier: document.querySelector('[data-testid=feed-earlier]')?.innerText ?? '', caption: document.querySelector('[data-testid=scene-caption]')?.dataset.caption ?? null, lamp: document.querySelector('[data-testid=director-toggle]').innerText })`)
  check('the intervention is made: the recording carries on from that turn, the feed marks it as yours, the console says it is spent', after.turn >= before && after.turn <= before + 3 && /Your intervention: you shuffled the Stacks/.test(after.feed + after.earlier) && /spent/i.test(after.lamp), after)
  await seek(45)
  await shot('5-intervention-feedback')
  const saved = await p.eval(`JSON.parse(localStorage.getItem('haunted-bench:last-run'))`)
  check('the saved reference records the experiment: its plan and the request', saved?.experiment?.requests?.length === 1 && saved.experiment.requests[0].turn === 45 && saved.experiment.requests[0].act === 'shuffleShelves' && saved.experiment.plan.rules.join() === 'R1,R2', saved)
  await seek(52)
  await shot('6-agent-responds')

  // ---- 5. A reload restores the same experiment ----
  await p.open('#/recording')
  await p.waitFor(`document.querySelector('[data-testid=run-origin]')?.dataset.origin === 'restored'`, 30000)
  await p.waitFor(`!!document.querySelector('[data-testid=director-toggle]')`, 10000)
  const restored = await p.eval(`document.querySelector('[data-testid=director-toggle]').innerText`)
  check('after a reload the same experiment is restored, with the intervention spent', /spent/i.test(restored), restored)

  // ---- 6. The evidence ----
  await p.open('#/results')
  await p.waitFor(`!!document.querySelector('[data-testid=experiment-report]')`, 30000)
  const report = await p.eval(`(() => { const r = document.querySelector('[data-testid=experiment-report]'); return { modified: r.dataset.modified, conditions: r.querySelector('[data-testid=report-conditions]').innerText, director: r.querySelector('[data-testid=report-director]').innerText, after: r.querySelector('[data-testid=report-after]')?.innerText ?? '', compare: r.querySelector('[data-testid=report-compare]')?.innerText ?? '' } })()`)
  check('the experiment record: Director-modified, the conditions, your intervention at turn 45, what the agent did next, and the run without it', report.modified === 'director' && /Severe/.test(report.conditions) && /Turn 45: Shuffle the Stacks/.test(report.director) && /Turn 4[6-9]|Turn 5\d/.test(report.after) && /Without it/.test(report.compare), report)
  await p.eval(`document.querySelector('[data-testid=experiment-report]').scrollIntoView({ block: 'start' })`)
  await shot('7-results-evidence', false)
  const resultsLayout = await p.eval(layoutProbe)
  check('the results page: nothing spills at 1440 × 900', resultsLayout.scrollW === resultsLayout.vw && resultsLayout.offscreen.length === 0 && resultsLayout.spilled.length === 0, resultsLayout)
  // ---- On a phone: the station and the console fit ----
  await p.viewport(390, 844)
  await p.open('#/missions/null-archive')
  await p.eval(`document.querySelector('[data-testid=experiment-designer]').scrollIntoView({ block: 'start' })`)
  await shot('8-phone-preparation', false)
  const phoneBriefing = await p.eval(layoutProbe)
  check('390px: the preparation station fits, nothing spills', phoneBriefing.scrollW === phoneBriefing.vw && phoneBriefing.offscreen.length === 0 && phoneBriefing.spilled.length === 0, phoneBriefing)
  await p.open('#/recording')
  await p.waitFor(`!!document.querySelector('[data-testid=director-toggle]')`, 30000)
  await p.click(`document.querySelector('[data-testid=director-toggle]')`)
  await shot('9-phone-director', false)
  const phoneRecording = await p.eval(layoutProbe)
  check('390px: the Director console opens below the scene and nothing spills', phoneRecording.scrollW === phoneRecording.vw && phoneRecording.offscreen.length === 0 && phoneRecording.spilled.length === 0, phoneRecording)
  check('nothing in the console', p.problems.length === 0, p.problems)
  await p.eval('localStorage.clear()')
})
