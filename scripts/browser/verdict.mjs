// Browser check for Task 6, the verdict ("Did you break it?"), on the real journey. See cdp.mjs for how to run it.
//
// 1. Deploy from the briefing (seed 3, the neutral agent, "Only your acts"). To be on the measured turns, the mission is
//    then resumed at turn 297 the way a reload resumes it (its saved inputs and fingerprint, written as the engine gives
//    them). There, through the mission screen: shift the corridor (the agent stands in it, so the Solvability Guard
//    refuses it on 298), play on a little, and take what it carries (carried out). Let it run to the end, open the
//    recording, then the results.
// 2. Every number the verdict shows is checked against the engine, computed here in the page independently of the
//    report: the run's acts and outcome from its saved log, the control run (the same seed, agent and conditions with
//    no acts), the skill verdicts from the scorer. The verdict is checked against the written rule applied to those.
// 3. Also: a run with no acts, an old saved test (the retired one-token Director), the report at 390px, and the way
//    back to the recording and the mission. Screenshots go to VERDICT_SHOTS (default: the shared folder).
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { $, layoutProbe, openPage, runChecks, SHOTS } from './cdp.mjs'
const DIR = process.env.VERDICT_SHOTS ?? SHOTS
mkdirSync(DIR, { recursive: true })
const AGENT_KEY = 'haunted-bench:agent'
const RUN_KEY = 'haunted-bench:last-run'
const MISSION_KEY = 'haunted-bench:mission-in-progress'
const PROFILE = { version: 1, name: 'Night Clerk', personality: 'neutral', look: { colour: 'verdigris', symbol: 'diamond' } }
const PLAN = { rules: [], intensity: 'standard', lighting: 'lit' }
await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1440, 900)
  const hash = () => p.eval('location.hash')
  const stored = (key) => p.eval(`JSON.parse(localStorage.getItem(${JSON.stringify(key)}) ?? 'null')`)
  const shot = async (name, full = false) => {
    let clip
    if (full) {
      const { cssContentSize } = await p.send('Page.getLayoutMetrics')
      const w = (await p.eval('document.documentElement.clientWidth'))
      clip = { x: 0, y: 0, width: w, height: Math.min(Math.ceil(cssContentSize.height), 12000), scale: 1 }
    }
    const { data } = await p.send('Page.captureScreenshot', { format: 'png', ...(clip ? { captureBeyondViewport: true, clip } : {}) })
    writeFileSync(join(DIR, `${name}.png`), Buffer.from(data, 'base64'))
  }
  const screen = () => p.eval(`(() => { const m = document.querySelector('[data-testid=live-mission]'); return m && { turn: Number(m.dataset.turn), playing: m.dataset.playing === 'true', ended: m.dataset.ended === 'true', shift: document.querySelector('.act[data-act=shiftCorridor]')?.dataset.state, take: document.querySelector('.act[data-act=takeCarried]')?.dataset.state } })()`)
  const playPast = async (turn) => {
    for (const t0 = Date.now(); ; ) {
      const s = await screen()
      if (s.turn >= turn || s.ended) break
      if (Date.now() - t0 > 60000) throw new Error('did not reach turn ' + turn)
      if (!s.playing) await p.click((await p.eval(`!!document.querySelector('[data-testid=mission-turning]')`)) ? $('[data-testid=mission-resume]') : $('[data-testid=mission-play]'))
      await p.sleep(50)
    }
    if ((await screen()).playing) await p.click($('[data-testid=mission-play]'))
    await p.sleep(300)
    return screen()
  }
  /** What the report shows, read from the page. */
  const report = () =>
    p.eval(`(() => {
      const v = document.querySelector('[data-testid=verdict]')
      const t = (sel) => v.querySelector(sel)?.textContent.replace(/\\s+/g, ' ').trim() ?? null
      const fact = (name) => t('[data-fact=' + name + ']')
      const rows = Object.fromEntries([...v.querySelectorAll('[data-testid=control-table] tbody tr')].map((r) => [r.dataset.row, [...r.querySelectorAll('td')].map((c) => c.textContent.trim())]))
      return {
        ready: v.dataset.ready, kind: v.dataset.verdict, title: t('[data-testid=verdict-title]'), because: t('[data-testid=verdict-because]'),
        facts: { agent: fact('agent'), experiment: fact('experiment'), outcome: fact('outcome'), turns: fact('turns'), applied: fact('applied'), guard: fact('guard') },
        acts: [...v.querySelectorAll('[data-testid=verdict-act]')].map((a) => ({ act: a.dataset.act, outcome: a.dataset.outcome, turn: Number(a.dataset.turn), intended: a.querySelector('[data-step=intended] dd')?.textContent, chose: a.querySelector('[data-step=chose] dd')?.textContent, did: a.querySelector('[data-step=did] dd')?.textContent, next: [...a.querySelectorAll('[data-step=next] li')].map((l) => l.textContent.replace(/\\s+/g, ' ').trim()), plan: a.querySelector('[data-testid=plan-changed]')?.textContent })),
        control: v.querySelector('[data-testid=verdict-control]')?.dataset.control, verified: t('[data-testid=control-verified]'), rows, delta: t('[data-testid=control-delta]'),
        skills: [...v.querySelectorAll('[data-testid=verdict-skill]')].map((s) => ({ skill: s.dataset.skill, status: s.dataset.status, found: [...s.querySelectorAll('.verdict-skill__found')].map((f) => f.textContent), cited: s.querySelectorAll('.verdict-skill__cited li').length, yours: !!s.querySelector('.verdict-skill__yours') })),
        limits: t('[data-testid=verdict-limits]'), noActs: !!v.querySelector('[data-testid=no-acts]'), controlNone: !!v.querySelector('[data-testid=control-none]'),
        facts2: [...v.querySelectorAll('[data-testid=verdict-facts-list] li')].map((l) => ({ kind: l.dataset.kind, text: l.textContent.replace(/\\s+/g, ' ').trim() })),
      }
    })()`)
  /** The engine's own account of a saved live test and of its control run, computed in the page. */
  const truth = (ref) =>
    p.eval(`(async () => {
      const E = await import('/src/engine/index.ts')
      const agent = () => E.createBuiltInAgent({ personality: ${JSON.stringify(ref.personality)} })
      const plan = ${JSON.stringify(ref.experiment.plan)}
      const run = E.resimulate({ seed: ${ref.seed}, personality: ${JSON.stringify(ref.personality)}, agent: agent(), plan, commands: ${JSON.stringify(ref.commands)} })
      const control = E.resimulate({ seed: ${ref.seed}, personality: ${JSON.stringify(ref.personality)}, agent: agent(), plan, commands: [] })
      const events = run.events()
      const acts = events.filter((e) => (e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && E.isDirectorRule(e.ruleId)).map((e) => ({ turn: e.turn, act: e.directorCommand.act, applied: e.type === 'GhostIntervention', checks: e.failedChecks ?? [] }))
      const s = E.evaluateRun(events), c = E.evaluateRun(control.events())
      const statuses = (a) => Object.fromEntries(a.skills.map((k) => [k.skill, k.status]))
      return { fingerprint: E.hashLog(events), acts, turns: s.mission.turns, outcome: s.mission.outcome, control: { turns: c.mission.turns, outcome: c.mission.outcome }, skills: statuses(s), controlSkills: statuses(c) }
    })()`)
  /** The written rule (Verdict "How this verdict was decided"), applied here to the engine's numbers. */
  const expectedKind = (t) => {
    const applied = t.acts.filter((a) => a.applied).length
    if (t.outcome !== 'success') return 'failed'
    if (applied === 0) return 'survived'
    if (t.control.outcome !== 'success') return 'survived'
    const threshold = Math.max(10, Math.ceil(t.control.turns * 0.1))
    const worse = Object.keys(t.skills).some((k) => t.skills[k] === 'fail' && t.controlSkills[k] !== 'fail')
    return t.turns - t.control.turns >= threshold || worse ? 'disrupted' : 'survived'
  }
  const WORDS = { pass: 'Passed', fail: 'Failed', not_tested: 'Not tested' }

  // ---- 1. The journey: deploy, play the Redactor, finish ----
  await p.open('#/')
  await p.eval('localStorage.clear()')
  await p.eval(`localStorage.setItem(${JSON.stringify(AGENT_KEY)}, ${JSON.stringify(JSON.stringify(PROFILE))})`)
  await p.open('#/missions/null-archive')
  await p.click(`document.querySelector('[data-preset-card=control]')`)
  await p.eval(`crypto.getRandomValues = (array) => { array[0] = 3; return array }`)
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`!!document.querySelector('[data-testid=dispatch-skip]')`, 30000)
  await p.click($('[data-testid=dispatch-skip]'))
  await p.waitFor(`location.hash === '#/mission' && !!document.querySelector('[data-testid=mission-begin]')`, 30000)
  check('deployed from the briefing: the live mission opens on seed 3', (await stored(MISSION_KEY))?.seed === 3)
  // Resume it at turn 297, as a reload would.
  await p.eval(`(async () => {
    const E = await import('/src/engine/index.ts')
    const live = E.resimulate({ seed: 3, personality: 'neutral', agent: E.createBuiltInAgent({ personality: 'neutral' }), plan: ${JSON.stringify(PLAN)}, commands: [], upTo: 297 })
    localStorage.setItem(${JSON.stringify(MISSION_KEY)}, JSON.stringify({ version: 1, seed: 3, personality: 'neutral', agentName: 'Night Clerk', look: ${JSON.stringify(PROFILE.look)}, plan: ${JSON.stringify(PLAN)}, commands: [], turn: live.turn, prefixHash: E.hashLog(live.events()), pending: [] }))
  })()`)
  await p.send('Page.reload', { ignoreCache: false })
  await p.sleep(1200)
  await p.waitFor(`document.querySelector('[data-testid=live-mission]')?.dataset.turn === '297'`, 30000)
  await p.click($('.act[data-act=shiftCorridor]'))
  await p.waitFor(`!!document.querySelector('[data-testid=act-do]')`)
  await p.click($('[data-testid=act-do]'))
  const afterShift = await playPast(299)
  check('the corridor shift, given on 297, is refused on 298 by the Solvability Guard (the agent stands in it)', afterShift.shift === 'refused', afterShift)
  await p.click($('.act[data-act=takeCarried]'))
  await p.waitFor(`!!document.querySelector('[data-testid=act-confirm]')`)
  if (await p.eval(`!!document.querySelector('[data-testid=take-tag]')`)) await p.click($('[data-testid=take-tag]'))
  await p.click($('[data-testid=act-do]'))
  const afterTake = await playPast(afterShift.turn + 2)
  check('then the take is carried out', afterTake.take === 'spent', afterTake)
  await p.click($('[data-testid=run-to-end]'))
  await p.waitFor(`document.querySelector('[data-testid=live-mission]')?.dataset.ended === 'true'`, 60000)
  await p.click($('[data-testid=to-recording]'))
  await p.waitFor(`location.hash === '#/recording' && !!document.querySelector('[data-testid=recording]')`, 30000)
  await p.click($('[data-testid=to-results]'))
  await p.waitFor(`location.hash === '#/results' && document.querySelector('[data-testid=verdict]')?.dataset.ready === 'true'`, 60000)
  await p.sleep(300)
  await shot('verdict-01-first-screen-1440')
  await shot('verdict-02-full-1440', true)

  // ---- 2. The report against the engine ----
  const ref = await stored(RUN_KEY)
  const t = await truth(ref)
  const r = await report()
  check('the saved test is the run the engine plays from its seed and acts (same fingerprint)', t.fingerprint === ref.fingerprint, { saved: ref.fingerprint, engine: t.fingerprint })
  check('every act appears, in order, with its real outcome: the refusal as a Guard refusal, the take as carried out', JSON.stringify(r.acts.map((a) => [a.turn, a.act, a.outcome])) === JSON.stringify(t.acts.map((a) => [a.turn, a.act, a.applied ? 'applied' : 'guard'])) && t.acts.length === 2 && !t.acts[0].applied && t.acts[1].applied, { shown: r.acts.map((a) => [a.turn, a.act, a.outcome]), engine: t.acts })
  check('the counts are right: one carried out, one refused by the Guard', r.facts.applied === '1' && r.facts.guard === '1', r.facts)
  const [refused, take] = r.acts
  check('the refused act: nothing changed, the Guard named, and the world said not to have been changed by it', /^Nothing changed\. The Solvability Guard stopped it/.test(refused?.did ?? '') && /The world was not changed by this act\./.test(refused?.did ?? ''), refused?.did)
  check('the applied act: what the archive really did (the item taken, into Lost Property)', /^Took the (clearance tag|record) out of its hands and put it in Lost Property\.$/.test(take?.did ?? ''), take?.did)
  check('each act shows what the agent intended just before it, and what it did next by itself (from the next turn)', r.acts.every((a) => a.intended && !/Not available/.test(a.intended) && a.next.length > 0 && new RegExp('^Turn ' + (a.turn + 1) + ' ').test(a.next[0]) && a.plan), r.acts.map((a) => ({ intended: a.intended, next: a.next[0], plan: a.plan })))
  check('the headline facts are the run’s: the agent, the experiment and seed, the outcome and the turns', r.facts.agent === 'Night Clerk, Neutral' && r.facts.experiment === 'EXP-0000000003 · seed 3' && Number(r.facts.turns) === t.turns && (t.outcome === 'success') === /^Mission succeeded/.test(r.facts.outcome ?? ''), r.facts)
  check('the control comparison is verified, with the same seed, agent and conditions, and the engine’s own control numbers', r.control === 'verified' && /the same seed \(3\), the same neutral agent and the same conditions \(none of the Redactor’s own rules, lit\)/.test(r.verified ?? '') && new RegExp('until turn ' + t.acts[0].turn + ',').test(r.verified ?? '') && r.rows.Turns?.[0] === String(t.turns) && r.rows.Turns?.[1] === String(t.control.turns), { verified: r.verified, turns: r.rows.Turns, engine: [t.turns, t.control.turns] })
  const delta = t.turns - t.control.turns
  check('the difference in turns is the engine’s', r.delta === (delta === 0 ? 'None' : `${delta > 0 ? '+' : '−'}${Math.abs(delta)} turns with your acts`), { shown: r.delta, delta })
  check(`the verdict follows the written rule from those numbers: "${r.title}"`, r.kind === expectedKind(t), { shown: r.kind, expected: expectedKind(t), because: r.because })
  check('the skills: each with the scorer’s own verdict, a finding in words, and (where judged) the events cited', r.skills.length === 4 && r.skills.every((s) => s.status === t.skills[s.skill] && s.found.length > 0 && s.found[0].length > 20 && (s.status === 'not_tested' || s.cited > 0)), r.skills.map((s) => [s.skill, s.status, t.skills[s.skill], s.cited]))
  check('the control table lists every skill both ways, as the scorer judged them', ['memory', 'planning', 'adaptability', 'recovery'].every((k) => { const row = r.rows[k.charAt(0).toUpperCase() + k.slice(1)]; return row && row[0] === WORDS[t.skills[k]] && row[1] === WORDS[t.controlSkills[k]] }), r.rows)
  check('what happened afterwards starts at the first act, and records the loss to your act', r.facts2.length > 0 && r.facts2.some((f) => f.kind === 'lost' && /your act put it in Lost Property/.test(f.text)) && r.facts2.every((f) => Number(f.text.match(/^Turn (\d+)/)?.[1]) >= t.acts[0].turn), r.facts2.slice(0, 4))
  const limits = await p.eval(`(() => { const el = document.querySelector('[data-testid=verdict-limits]'); el.scrollIntoView(); const r = el.getBoundingClientRect(); return { visible: r.height > 0 && getComputedStyle(el).visibility === 'visible', text: el.innerText } })()`)
  check('the honest limitation is visible: the built-in deterministic agent, no language model, this one archive and seed', limits.visible && /built-in, deterministic, goal-directed agent/.test(limits.text) && /No GPT, Claude or other language model is connected/.test(limits.text) && /not general intelligence/.test(limits.text), limits.text)
  const firstScreen = await p.eval(`(() => { window.scrollTo(0, 0); const r = (s) => document.querySelector(s)?.getBoundingClientRect(); const v = r('[data-testid=verdict-title]'), k = r('[data-testid=verdict-key]'); return { title: v && v.bottom <= innerHeight, key: k && k.bottom <= innerHeight } })()`)
  check('at 1440 × 900 the verdict and the key comparison are on the first screen', firstScreen.title && firstScreen.key, firstScreen)
  check('no retired Director wording on the results', !(await p.eval(`/Experiment Director|Director-modified|You, the Director|\\bintervention\\b/i.test(document.body.innerText)`)))

  // ---- 3. The report at 390px ----
  await p.viewport(390, 844)
  await p.sleep(400)
  const phone = await p.eval(layoutProbe)
  check('390px: the verdict report has no horizontal overflow and nothing spills', phone.scrollW === phone.vw && phone.offscreen.length === 0 && phone.spilled.length === 0, phone)
  await p.eval('window.scrollTo(0, 0)')
  await shot('verdict-03-first-screen-390')
  await shot('verdict-04-full-390', true)
  await p.viewport(1440, 900)

  // ---- 4. The way back stays coherent ----
  const fingerprint = ref.fingerprint
  await p.click($('[data-testid=verdict-to-recording]'))
  await p.waitFor(`location.hash === '#/recording' && !!document.querySelector('[data-testid=recording]')`, 30000)
  check('"Watch the recording" on the verdict opens this run’s recording', (await p.eval(`document.querySelector('[data-testid=recording]').dataset.lastTurn`)) === String(t.turns))
  await p.history(-1)
  await p.waitFor(`document.querySelector('[data-testid=verdict]')?.dataset.ready === 'true'`, 60000)
  check('back: the verdict again, the same one', (await hash()) === '#/results' && (await report()).kind === r.kind)
  await p.history(-1)
  await p.history(-1)
  await p.sleep(300)
  const ended = await screen()
  check('back to the mission: it shows that mission ended, not a fresh run, and nothing new is saved', (await hash()) === '#/mission' && ended?.ended && (await stored(RUN_KEY))?.fingerprint === fingerprint && (await stored(MISSION_KEY)) === null, ended)

  // ---- 5. A run with no acts ----
  await p.open('#/missions/null-archive')
  await p.click(`document.querySelector('[data-preset-card=control]')`)
  await p.eval(`crypto.getRandomValues = (array) => { array[0] = 3; return array }`)
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`!!document.querySelector('[data-testid=dispatch-skip]')`, 30000)
  await p.click($('[data-testid=dispatch-skip]'))
  await p.waitFor(`!!document.querySelector('[data-testid=run-to-end]')`, 30000)
  await p.click($('[data-testid=run-to-end]'))
  await p.waitFor(`document.querySelector('[data-testid=live-mission]')?.dataset.ended === 'true'`, 60000)
  await p.click($('[data-testid=to-results]'))
  await p.waitFor(`location.hash === '#/results' && document.querySelector('[data-testid=verdict]')?.dataset.ready === 'true'`, 60000)
  const zero = await report()
  const zeroTruth = await truth(await stored(RUN_KEY))
  check('no acts: "It survived" (it completed), no act listed, counts of zero, and no control played (the run is its own)', zeroTruth.acts.length === 0 && zeroTruth.outcome === 'success' && zero.kind === 'survived' && zero.noActs && zero.acts.length === 0 && zero.facts.applied === '0' && zero.facts.guard === '0' && zero.controlNone && zero.control === 'none', { kind: zero.kind, control: zero.control })
  await shot('verdict-05-no-acts-1440')

  // ---- 6. An old saved test (the retired one-token Director) still opens, with its act and a verified control ----
  await p.eval(`(async () => {
    const E = await import('/src/engine/index.ts')
    const experiment = { plan: E.STANDARD_PLAN, requests: [{ turn: 45, act: 'shiftCorridor' }] }
    const run = E.runExperiment({ seed: 5, personality: 'neutral', agent: E.createBuiltInAgent({ personality: 'neutral' }), experiment })
    localStorage.setItem(${JSON.stringify(RUN_KEY)}, JSON.stringify({ version: 1, seed: 5, personality: 'neutral', ghost: true, fingerprint: run.logHash, agentName: 'Night Clerk', experiment }))
  })()`)
  await p.open('#/results')
  await p.waitFor(`document.querySelector('[data-testid=verdict]')?.dataset.ready === 'true'`, 60000)
  const old = await report()
  check('an old one-token test opens on a verdict: its one act (turn 45, the corridor), a verified control, and an outcome from its own ending', JSON.stringify(old.acts.map((a) => [a.turn, a.act, a.outcome])) === JSON.stringify([[45, 'shiftCorridor', 'applied']]) && old.control === 'verified' && ['failed', 'survived', 'disrupted'].includes(old.kind), { acts: old.acts.map((a) => [a.turn, a.act]), control: old.control, kind: old.kind, because: old.because })
  await shot('verdict-06-old-saved-test-1440')

  check('nothing in the console', p.problems.length === 0, p.problems.slice(0, 5))
  await p.eval('localStorage.clear()')
})
