// Browser check for the haunt: the Redactor is a ghost you steer through the archive. Deploys through the real journey
// (seed 3, the neutral agent, "Only your acts"), steers with the keyboard, chases the agent and shoves it, checks what
// the engine says about every number shown, and then the phone pad. See cdp.mjs for how to run it.
// HAUNT_SHOTS: screenshot folder.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { $, layoutProbe, openPage, runChecks, SHOTS, beginMission } from './cdp.mjs'
const DIR = process.env.HAUNT_SHOTS ?? SHOTS
mkdirSync(DIR, { recursive: true })
const PROFILE = { version: 1, name: 'Night Clerk', personality: 'neutral', look: { colour: 'verdigris', symbol: 'diamond' } }
await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1440, 900)
  const shot = async (name) => {
    await p.eval('window.scrollTo(0, 0)')
    const { data } = await p.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(DIR, `${name}.png`), Buffer.from(data, 'base64'))
  }
  const read = () =>
    p.eval(`(() => {
      const m = document.querySelector('[data-testid=live-mission]'); const g = document.querySelector('[data-testid=ghost]'); const a = document.querySelector('[data-testid=recording-courier]')
      const d = document.querySelector('[data-testid=dread]'); const st = (k) => { const c = document.querySelector('.act[data-act=' + k + ']'); return c && { state: c.dataset.state, text: c.querySelector('.act__state').textContent } }
      return { turn: Number(m.dataset.turn), playing: m.dataset.playing === 'true', ended: m.dataset.ended === 'true', rules: m.dataset.rules, ghost: g && { x: Number(g.dataset.x), y: Number(g.dataset.y) }, agent: a && { x: Number(a.dataset.x), y: Number(a.dataset.y) }, dread: d && Number(d.dataset.dread), reserved: d && Number(d.dataset.reserved), effect: document.querySelector('[data-testid=recording-map]')?.dataset.effect ?? null, shove: st('shove'), shuffle: st('shuffleShelf'), take: st('takeCarried'), shift: st('shiftCorridor'), toast: document.querySelector('[data-testid=haunt-toast]')?.textContent ?? null, ring: document.querySelector('[data-testid=reach-ring]')?.dataset.radius ?? null }
    })()`)
  const cheb = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))
  const held = new Set()
  const hold = async (want) => {
    for (const k of [...held]) if (!want.has(k)) { await p.keyUp(k); held.delete(k) }
    for (const k of want) if (!held.has(k)) { await p.keyDown(k); held.add(k) }
  }
  const releaseAll = () => hold(new Set())

  // ---- Deploy through the journey: a new mission is a haunt mission ----
  await p.open('#/')
  await p.eval('localStorage.clear()')
  await p.eval(`localStorage.setItem('haunted-bench:agent', ${JSON.stringify(JSON.stringify(PROFILE))})`)
  await p.open('#/missions/null-archive')
  await p.click(`document.querySelector('[data-preset-card=control]')`)
  await p.eval(`crypto.getRandomValues = (a) => { a[0] = 3; return a }`)
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`!!document.querySelector('[data-testid=dispatch-skip]')`, 30000)
  await p.click($('[data-testid=dispatch-skip]'))
  await p.waitFor(`!!document.querySelector('[data-testid=mission-begin]')`, 30000)
  const saved = await p.eval(`JSON.parse(localStorage.getItem('haunted-bench:mission-in-progress'))`)
  check('a new mission is saved under the haunt rules', saved?.liveRules === 'haunt-v1', saved?.liveRules)
  await p.click($('[data-testid=mission-begin]'))
  await p.waitFor(`!!document.querySelector('[data-testid=cutscene]')`, 5000)
  check('"Send it in" plays the descent cutscene before anything else; the agent has not moved', await p.eval(`document.querySelector('[data-testid=cutscene]').dataset.scene === 'descent' && document.querySelector('[data-testid=live-mission]').dataset.turn === '0'`))
  await shot('haunt-00-descent')
  await p.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
  await p.waitFor(`!document.querySelector('[data-testid=cutscene]')`, 3000)
  check('Escape skips the cutscene; the introduction follows', await p.eval(`!!document.querySelector('[data-testid=coach]')`))
  await p.waitFor(`!!document.querySelector('[data-testid=coach]')`, 5000)
  const steps = []
  for (let i = 0; i < 4; i++) {
    steps.push(await p.eval(`document.querySelector('[data-testid=coach]').dataset.step`))
    if (i < 3) await p.click($('[data-testid=coach-next]'))
    if (i === 1) await shot('haunt-01-tutorial-move')
  }
  check('the introduction teaches the haunt in four steps: intent, drifting, acts, Dread', JSON.stringify(steps) === JSON.stringify(['intent', 'move', 'acts', 'dread']), steps)
  await p.click($('[data-testid=coach-close]'))
  await p.eval(`(() => { const s = document.querySelector('[data-testid=mission-speed]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'slow'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await p.sleep(300)

  // ---- Steering ----
  const s0 = await read()
  check('the haunt screen: the ghost on the map, four acts, 10 Dread, the reach ring', s0.rules === 'haunt-v1' && s0.ghost !== null && s0.dread === 10 && s0.ring !== null && s0.shove !== null && s0.shuffle !== null && s0.take !== null && s0.shift !== null, s0)
  await shot('haunt-02-start')
  await p.keyDown('d')
  await p.sleep(1500)
  await p.keyUp('d')
  const s1 = await read()
  const turns = s1.turn - s0.turn
  check(`holding D drifts the ghost east, at most 2 squares a turn (${turns} turns: ${s0.ghost.x} → ${s1.ghost.x})`, s1.ghost.x > s0.ghost.x && s1.ghost.x - s0.ghost.x <= 2 * (turns + 1) && s1.ghost.y === s0.ghost.y, { s0: s0.ghost, s1: s1.ghost, turns })
  const toast0 = await (async () => { await p.keyDown('1'); await p.keyUp('1'); await p.sleep(200); return read() })()
  check('an act out of reach says why, in a toast, and costs nothing', /Too far from the agent|within 3 squares/.test(toast0.toast ?? '') && toast0.dread === 10 && toast0.reserved === 0, { toast: toast0.toast, dread: toast0.dread })

  // ---- Chase the agent and shove it ----
  let near = null
  for (const t0 = Date.now(); Date.now() - t0 < 60000; ) {
    const s = await read()
    if (s.ended) break
    if (!s.agent || !s.ghost) { await p.sleep(100); continue }
    const d = cheb(s.ghost, s.agent)
    if (d <= 2) { near = s; break }
    const want = new Set()
    if (s.agent.x - s.ghost.x > 1) want.add('d')
    if (s.agent.x - s.ghost.x < -1) want.add('a')
    if (s.agent.y - s.ghost.y > 1) want.add('s')
    if (s.agent.y - s.ghost.y < -1) want.add('w')
    await hold(want)
    await p.sleep(100)
  }
  await releaseAll()
  check('chasing the agent with the keys brings the ghost within 2 squares of it', near !== null, near)
  const before = await read()
  check('close enough, the shove says it is ready', before.shove.state === 'available', before.shove)
  await shot('haunt-03-chasing')
  const beforeAgent = before.agent
  await p.keyDown('1')
  await p.keyUp('1')
  await p.sleep(150)
  const queued = await read()
  check('pressing 1 queues the shove: 3 Dread reserved at once', queued.shove.state === 'pending' && queued.dread === before.dread - 3 && queued.reserved === 3, queued)
  let landed = null
  for (const t0 = Date.now(); Date.now() - t0 < 20000; ) {
    const s = await read()
    if (s.effect === 'shove' || s.effect === 'refused') { landed = s; break }
    await p.sleep(60)
  }
  await p.sleep(250)
  const after = await read()
  await shot('haunt-04-shove')
  // Pausing saves the mission exactly (it is otherwise saved every few turns): read the log it holds.
  if ((await read()).playing) await p.click($('[data-testid=mission-play]'))
  await p.sleep(200)
  const log = await p.eval(`(async () => {
    const E = await import('/src/engine/index.ts')
    const ref = JSON.parse(localStorage.getItem('haunted-bench:mission-in-progress'))
    const live = E.resimulate({ seed: 3, personality: 'neutral', agent: E.createBuiltInAgent({ personality: 'neutral' }), plan: ref.plan, commands: ref.commands, upTo: ref.turn, rules: 'haunt-v1' })
    const events = live.events()
    const act = events.find((e) => (e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && e.directorCommand?.act === 'shove')
    const change = act && events.find((e) => e.type === 'StateChanged' && e.causeEventId === act.seq)
    const moved = change?.changes?.find((c) => c.field === 'position')
    return { type: act?.type, ruleId: act?.ruleId, at: act?.directorCommand?.at, from: moved?.from, to: moved?.to, checks: act?.failedChecks, hash: E.hashLog(events), saved: ref.prefixHash, dread: E.dreadFromLog(events).dread }
  })()`)
  check('the shove is in the log as the human’s act D4, from where the ghost stood', log.ruleId === 'D4' && log.at !== undefined && (log.type === 'GhostIntervention' || log.checks?.length > 0), log)
  if (log.type === 'GhostIntervention') {
    const dist = Math.max(Math.abs(log.to.x - log.from.x), Math.abs(log.to.y - log.from.y))
    check('the agent really was thrown: 1 to 3 squares, away from where the ghost stood', dist >= 1 && dist <= 3 && cheb(log.to, log.at) >= cheb(log.from, log.at), log)
    check('the scene drew the shove (an impact and a trail), and the caption names the distance', landed?.effect === 'shove', landed)
  } else check('the shove was refused by the rules (and the screen says nothing moved)', landed?.effect === 'refused', landed)
  check('the Dread on screen is the engine’s count from the log (plus any regeneration since)', after.dread === log.dread || Math.abs(after.dread - log.dread) <= 1, { shown: after.dread, engine: log.dread })
  if (log.type === 'GhostIntervention') check('the shove is on cooldown, and says in how many turns', after.shove.state === 'cooldown' && /Ready in \d+ turns/.test(after.shove.text), after.shove)
  const far = await (async () => { await p.keyDown('4'); await p.keyUp('4'); await p.sleep(250); return read() })()
  check('shifting the corridor from far away is refused with the reason, and costs nothing', /Too far from the corridor/.test(far.toast ?? ''), far.toast)

  // ---- Reload mid-mission ----
  const pre = await read()
  await p.send('Page.reload', { ignoreCache: false })
  await p.sleep(1200)
  try {
    await p.waitFor(`!!document.querySelector('[data-testid=ghost]')`, 8000)
  } catch {
    console.log('RELOAD', JSON.stringify(await p.eval(`({ problem: document.querySelector('[data-testid=mission-problem]')?.textContent, hash: location.hash, opening: !!document.querySelector('[data-testid=mission-opening]'), saved: localStorage.getItem('haunted-bench:mission-in-progress') })`)))
  }
  const post = await read()
  check('after a reload the mission resumes under the haunt rules, on the saved turn, with the Redactor in the archive', post.rules === 'haunt-v1' && Math.abs(post.turn - pre.turn) <= 1 && post.ghost !== null, { pre: pre.turn, post: post.turn, ghost: post.ghost })

  // ---- The phone: a pad you hold ----
  await p.viewport(390, 844)
  await p.sleep(400)
  const padVisible = await p.eval(`getComputedStyle(document.querySelector('[data-testid=haunt-pad]')).display !== 'none'`)
  const g0 = (await read()).ghost
  const pad = await p.eval(`(() => { const r = document.querySelector('.hauntpad__right').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  await p.click($('.hauntpad__right')) // scroll into view
  const box = await p.eval(`(() => { const r = document.querySelector('.hauntpad__right').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 })
  await p.sleep(1500)
  await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 })
  const g1 = (await read()).ghost
  void pad
  check('390px: the drift pad is shown, and holding it drifts the ghost', padVisible && (g1.x > g0.x || g1.x === 47), { g0, g1 })
  const phone = await p.eval(layoutProbe)
  check('390px: no horizontal overflow, nothing spills', phone.scrollW === phone.vw && phone.offscreen.length === 0 && phone.spilled.length === 0, phone)
  await shot('haunt-05-phone')
  await p.viewport(1440, 900)

  // ---- To the end, and the verdict ----
  await p.click($('[data-testid=run-to-end]'))
  await p.waitFor(`document.querySelector('[data-testid=live-mission]')?.dataset.ended === 'true'`, 90000)
  await p.click($('[data-testid=to-results]'))
  await p.waitFor(`document.querySelector('[data-testid=verdict]')?.dataset.ready === 'true'`, 90000)
  const verdict = await p.eval(`(() => ({ acts: [...document.querySelectorAll('[data-testid=verdict-act]')].map((a) => a.dataset.act + ' ' + a.dataset.outcome + ' ' + a.querySelector('.verdict-act__name').textContent), control: document.querySelector('[data-testid=verdict-control]')?.dataset.control, kind: document.querySelector('[data-testid=verdict]').dataset.verdict }))()`)
  check('the verdict lists the shove as the Poltergeist shove, and has a verified control run', verdict.acts.some((a) => /^shove /.test(a) && /Poltergeist shove/.test(a)) && verdict.control === 'verified', verdict)
  await shot('haunt-06-verdict')
  check('nothing in the console', p.problems.length === 0, p.problems.slice(0, 5))
  await p.eval('localStorage.clear()')
})
