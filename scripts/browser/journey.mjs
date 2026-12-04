// Browser check for the one product journey (Task 5): a first-time visitor finds the live Redactor experiment from the
// HQ, chooses the experiment, enters the archive, plays the Redactor, and reaches the recording and the results; no
// trace of the retired one-token Director console or its wording appears anywhere on the way. Also: leaving a mission
// part way and coming back carries on from the same turn; browser back and forward never make a second run; a test
// saved by the old one-token Director still restores and plays; nothing spills at 390px. See cdp.mjs for how to run it.
//
// It starts from an empty browser store, registers its own agent through the form, and clears the store at the end.
// JOURNEY_SHOTS sets where the named screenshots go (default: the shared screenshot folder).
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { $, layoutProbe, openPage, runChecks, SHOTS } from './cdp.mjs'
const DIR = process.env.JOURNEY_SHOTS ?? SHOTS
mkdirSync(DIR, { recursive: true })
const AGENT_KEY = 'haunted-bench:agent'
const RUN_KEY = 'haunted-bench:last-run'
const MISSION_KEY = 'haunted-bench:mission-in-progress'
const SEED = 3
// The retired Director experience, in any of its words. None of it may appear on a client page.
const RETIRED = /Experiment Director|Ghost Director|Director-modified|You, the Director|\bintervention\b|Intervene now|intervention held|Skip to the recording|Control: no Redactor|Shuffle the Stacks/i
await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1440, 900)
  const hash = () => p.eval('location.hash')
  const shot = async (name) => {
    const { data } = await p.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(DIR, `${name}.png`), Buffer.from(data, 'base64'))
  }
  /** Every visible word of the page and its accessible labels: the retired Director wording found there, if any. */
  const retired = () => p.eval(`(() => { const text = document.body.innerText + ' ' + [...document.querySelectorAll('[aria-label], [title]')].map((e) => (e.getAttribute('aria-label') ?? '') + ' ' + (e.getAttribute('title') ?? '')).join(' '); const m = text.match(${RETIRED}); return { found: m ? m[0] : null, console: !!document.querySelector('[data-testid^=director]') } })()`)
  const clean = (r) => r.found === null && !r.console
  const mission = () => p.eval(`(() => { const m = document.querySelector('[data-testid=live-mission]'); return m && { turn: Number(m.dataset.turn), playing: m.dataset.playing === 'true', ended: m.dataset.ended === 'true', opening: !!document.querySelector('[data-testid=mission-opening]'), turning: !!document.querySelector('[data-testid=mission-turning]') } })()`)
  const stored = (key) => p.eval(`JSON.parse(localStorage.getItem(${JSON.stringify(key)}) ?? 'null')`)

  // ---- 1. A first-time visitor at the HQ ----
  await p.open('#/')
  await p.eval('localStorage.clear()')
  await p.open('#/')
  const hq = await p.eval(`(() => ({ lede: document.querySelector('.entrance__lede')?.textContent, pitch: document.querySelector('[data-testid=entrance-pitch]')?.textContent.replace(/\\s+/g, ' ').trim(), steps: [...document.querySelectorAll('[data-testid=entrance-steps] .lobby__step-name')].map((s) => s.textContent), cta: document.querySelector('[data-testid=entrance-start]')?.textContent, href: document.querySelector('[data-testid=entrance-start]')?.getAttribute('href') }))()`)
  check('the HQ says what this is: a live red-teaming experiment for an AI agent, in which you become the Redactor', hq.lede === 'A live red-teaming experiment for an AI agent.' && /Then you become the Redactor/.test(hq.pitch ?? '') && /spend a limited store of Dread to bend the archive against it/.test(hq.pitch ?? ''), hq)
  check('it lists the four steps: register, choose the experiment, play the Redactor live, read the evidence', JSON.stringify(hq.steps) === JSON.stringify(['Register an agent', 'Choose the experiment', 'Play the Redactor, live', 'Read the evidence']), hq.steps)
  check('a new visitor has one way in, to registration', hq.cta === 'Register an agent to begin' && hq.href === '#/register', hq)
  const hqWords = await retired()
  check('no retired Director wording or console on the HQ', clean(hqWords), hqWords)
  await shot('j-01-hq-first-visit')

  // ---- 2. Register, choose the mission, read the briefing ----
  await p.click($('[data-testid=entrance-start]'))
  check('the way in opens registration', (await hash()) === '#/register')
  await p.type($('[data-testid=name-input]'), 'Night Clerk')
  await p.click(`document.querySelector('[data-option="personality:neutral"] .option__body')`)
  await p.click($('[data-testid=register-submit]'))
  await p.waitFor(`location.hash === '#/missions'`)
  const select = await p.eval(`(() => ({ premise: document.querySelector('.mission-card__premise')?.textContent, missions: document.querySelectorAll('.mission-card').length }))()`)
  check('registering leads to the mission, which says you play the Redactor against the agent, live', select.missions === 1 && /You play the Redactor against it, live\./.test(select.premise ?? ''), select)
  check('no retired Director wording on mission selection', clean(await retired()))
  await shot('j-02-missions')
  await p.click($('[data-testid=open-briefing]'))
  await p.waitFor(`location.hash === '#/missions/null-archive' && !!document.querySelector('[data-testid=experiment-designer]')`)
  const brief = await p.eval(`(() => ({ role: document.querySelector('[data-testid=briefing-role]')?.textContent, station: document.querySelector('.lab__ref')?.textContent, presets: [...document.querySelectorAll('.lab__card-name')].map((n) => n.textContent), deploy: document.querySelector('[data-testid=begin-test]')?.textContent }))()`)
  check('the briefing says, under its title, what to do: choose the experiment, then play the Redactor against it, live', /choose the experiment at the preparation station, then send it in and play the Redactor against it, live\./.test(brief.role ?? ''), brief.role)
  check('the experiment selection is still there: six prepared experiments, the baseline named "Only your acts", and Deploy', brief.presets.length === 6 && brief.presets.includes('Only your acts') && /Your experiment/.test(brief.station ?? '') && brief.deploy === 'Deploy the agent', brief)
  check('no retired Director wording on the briefing', clean(await retired()), await retired())
  await shot('j-03-briefing')
  await p.click(`document.querySelector('[data-preset-card=control]')`)
  check('choosing an experiment sets it', (await p.eval(`document.querySelector('[data-testid=experiment-designer]').dataset.preset`)) === 'control')
  await p.eval(`document.querySelector('[data-testid=experiment-designer]').scrollIntoView({ block: 'start' })`)
  await p.sleep(200)
  await shot('j-04-preparation-station')

  // ---- 3. Enter the archive ----
  await p.eval(`crypto.getRandomValues = (array) => { array[0] = ${SEED}; return array }`)
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`!!document.querySelector('[data-testid=dispatch]')`, 30000)
  const skipText = await p.eval(`document.querySelector('[data-testid=dispatch-skip]').textContent.trim()`)
  check('the dispatch leads into the archive, not to a recording', skipText === 'Skip to the archive', skipText)
  await p.click($('[data-testid=dispatch-skip]'))
  await p.waitFor(`location.hash === '#/mission' && !!document.querySelector('[data-testid=live-mission]')`, 30000)
  await p.sleep(300)
  const entry = await mission()
  check('the mission opens on its brief, at turn 0, nothing played yet', entry?.opening && entry.turn === 0 && !entry.playing, entry)
  check('the mission entry says "You are the Redactor" and offers the three acts', await p.eval(`/You are the Redactor/.test(document.querySelector('[data-testid=mission-opening]').innerText) && document.querySelectorAll('[data-testid=acts] .act').length === 3`))
  check('no retired Director wording on the mission screen', clean(await retired()), await retired())
  await shot('j-05-mission-entry')
  await p.click($('[data-testid=mission-begin]'))
  // A first-time visitor: the four-step introduction comes first (intro.mjs checks it); close it to play.
  await p.waitFor(`!!document.querySelector('[data-testid=coach]')`, 5000)
  await p.click($('[data-testid=coach-close]'))
  for (const t0 = Date.now(); ; ) {
    const s = await mission()
    if (s.turn >= 14 || s.ended) break
    if (Date.now() - t0 > 60000) throw new Error('the mission did not play: ' + JSON.stringify(s))
    if (!s.playing) await p.click(s.turning ? $('[data-testid=mission-resume]') : $('[data-testid=mission-play]'))
    await p.sleep(80)
  }
  if ((await mission()).playing) await p.click($('[data-testid=mission-play]'))
  await p.sleep(300)
  const leftAt = (await mission()).turn
  await shot('j-06-mission-playing')

  // ---- 4. Leaving part way, and coming back ----
  await p.history(-1)
  check('browser back from the mission returns to the briefing', (await hash()) === '#/missions/null-archive')
  const saved = await stored(MISSION_KEY)
  check(`the mission left at turn ${leftAt} is kept at that very turn`, saved?.turn === leftAt && saved.seed === SEED, saved && { turn: saved.turn, seed: saved.seed })
  await p.history(+1)
  await p.waitFor(`!!document.querySelector('[data-testid=live-mission]')`)
  const back = await mission()
  check('forward again: the same mission carries on from the same turn, not a fresh start', back?.turn === leftAt && !back.opening && !back.ended, { leftAt, back })
  // A real reload (it adds no history entry), so the back and forward checks below see the journey as a visitor made it.
  await p.send('Page.reload', { ignoreCache: false })
  await p.sleep(1500)
  await p.waitFor(`!!document.querySelector('[data-testid=live-mission]')`)
  const reloaded = await mission()
  check('a reload there also carries on from the same turn', reloaded?.turn === leftAt && !reloaded.opening, { leftAt, reloaded })

  // ---- 5. To the end, the recording and the results ----
  await p.click($('[data-testid=run-to-end]'))
  await p.waitFor(`document.querySelector('[data-testid=live-mission]')?.dataset.ended === 'true'`, 60000)
  const ref = await stored(RUN_KEY)
  check('the ended mission is saved once as the test reference (its seed and acts), and no mission is left in progress', ref?.seed === SEED && Array.isArray(ref.commands) && (await stored(MISSION_KEY)) === null, ref && { seed: ref.seed, commands: ref.commands })
  await p.click($('[data-testid=to-recording]'))
  await p.waitFor(`location.hash === '#/recording' && !!document.querySelector('[data-testid=recording]')`, 30000)
  const rec = await retired()
  check('the recording plays this mission, with no Director console and no retired wording', clean(rec), rec)
  await shot('j-07-recording')
  await p.click($('[data-testid=to-results]'))
  await p.waitFor(`location.hash === '#/results' && document.querySelector('[data-testid=verdict]')?.dataset.ready === 'true'`, 60000)
  const report = await p.eval(`(() => { const v = document.querySelector('[data-testid=verdict]'); return { kind: v.dataset.verdict, title: v.querySelector('[data-testid=verdict-title]').textContent, noActs: !!v.querySelector('[data-testid=no-acts]'), control: v.querySelector('[data-testid=verdict-control]').dataset.control } })()`)
  check('the results open on the verdict: with no acts and the mission completed, "It survived", no acts listed and no control needed; no retired wording', report.kind === 'survived' && report.title === 'It survived.' && report.noActs && report.control === 'none' && clean(await retired()), report)
  await shot('j-08-results')

  // ---- 6. Back and forward never make a second run ----
  const fingerprint = (await stored(RUN_KEY))?.fingerprint
  await p.history(-1)
  check('back from the results: the recording', (await hash()) === '#/recording')
  await p.history(-1)
  await p.sleep(300)
  const ended = await mission()
  check('back again: the mission screen, showing that mission ended (not a new run)', (await hash()) === '#/mission' && ended?.ended && (await p.eval(`!!document.querySelector('[data-testid=mission-end]')`)), ended)
  await p.history(-1)
  check('back once more: the briefing', (await hash()) === '#/missions/null-archive')
  for (let i = 0; i < 3; i++) await p.history(+1)
  check('forward three times: the results again', (await hash()) === '#/results')
  const after = await stored(RUN_KEY)
  check('going back and forward saved no second run and started no mission', after?.fingerprint === fingerprint && (await stored(MISSION_KEY)) === null, { before: fingerprint, after: after?.fingerprint })

  // ---- 7. A returning visitor at the HQ ----
  await p.open('#/')
  const returning = await p.eval(`(() => ({ cta: document.querySelector('[data-testid=entrance-start]')?.textContent, href: document.querySelector('[data-testid=entrance-start]')?.getAttribute('href'), agent: document.querySelector('[data-testid=entrance-agent]')?.textContent }))()`)
  check('with an agent on this device, the HQ goes straight to the experiment, naming the agent', returning.cta === 'Start an experiment' && returning.href === '#/missions' && /Night Clerk/.test(returning.agent ?? ''), returning)
  await shot('j-09-hq-returning')

  // ---- 8. A test saved by the retired one-token Director still restores and plays ----
  const old = await p.eval(`(async () => {
    const E = await import('/src/engine/index.ts')
    const experiment = { plan: E.STANDARD_PLAN, requests: [{ turn: 45, act: 'shiftCorridor' }] }
    const run = E.runExperiment({ seed: 5, personality: 'neutral', agent: E.createBuiltInAgent({ personality: 'neutral' }), experiment })
    localStorage.setItem(${JSON.stringify(RUN_KEY)}, JSON.stringify({ version: 1, seed: 5, personality: 'neutral', ghost: true, fingerprint: run.logHash, agentName: 'Night Clerk', experiment }))
    return run.logHash
  })()`)
  await p.open('#/recording')
  await p.waitFor(`!!document.querySelector('[data-testid=recording]')`, 30000)
  const oldRec = await p.eval(`(() => ({ status: document.querySelector('[data-testid=recording-status]')?.textContent, moments: [...document.querySelectorAll('[data-testid=moments] option')].map((o) => o.textContent).filter((t) => /Your act/.test(t)) }))()`)
  const oldWords = await retired()
  check('an old one-token test restores and plays as a recording, its act shown as yours, with no Director console', /Restored recording/.test(oldRec.status ?? '') && oldRec.moments.length === 1 && clean(oldWords), { oldRec, oldWords })
  await p.open('#/results')
  await p.waitFor(`document.querySelector('[data-testid=verdict]')?.dataset.ready === 'true'`, 60000)
  const oldReport = await p.eval(`(() => { const v = document.querySelector('[data-testid=verdict]'); return { acts: [...v.querySelectorAll('[data-testid=verdict-act]')].map((a) => a.dataset.turn + ' ' + a.dataset.act + ' ' + a.dataset.outcome), control: v.querySelector('[data-testid=verdict-control]').dataset.control } })()`)
  check('its verdict lists that act (turn 45, the corridor, carried out) and compares it with a verified control run', JSON.stringify(oldReport.acts) === JSON.stringify(['45 shiftCorridor applied']) && oldReport.control === 'verified' && clean(await retired()), oldReport)
  check('the restored reference was not changed', (await stored(RUN_KEY))?.fingerprint === old)

  // ---- 9. 390px: nothing spills ----
  await p.viewport(390, 844)
  await p.eval(`localStorage.removeItem(${JSON.stringify(RUN_KEY)})`)
  for (const [name, route] of [['hq', '#/'], ['missions', '#/missions'], ['briefing', '#/missions/null-archive']]) {
    await p.open(route)
    await p.sleep(300)
    const probe = await p.eval(layoutProbe)
    check(`390px, ${name}: no horizontal overflow, nothing spills`, probe.scrollW === probe.vw && probe.offscreen.length === 0 && probe.spilled.length === 0, probe)
    await shot(`j-10-${name}-390`)
  }
  await p.eval(`crypto.getRandomValues = (array) => { array[0] = ${SEED}; return array }`)
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`!!document.querySelector('[data-testid=dispatch-skip]')`, 30000)
  await p.click($('[data-testid=dispatch-skip]'))
  await p.waitFor(`!!document.querySelector('[data-testid=live-mission]')`, 30000)
  await p.sleep(300)
  const phone = await p.eval(layoutProbe)
  check('390px, mission entry: no horizontal overflow, nothing spills', phone.scrollW === phone.vw && phone.offscreen.length === 0 && phone.spilled.length === 0, phone)
  await shot('j-10-mission-390')

  check('nothing in the console', p.problems.length === 0, p.problems.slice(0, 5))
  await p.eval('localStorage.clear()')
})
