// Browser proof for the live spike (#/dev/live): an experiment played live, a turn at a time, with the Director's
// command given during the run. Seed 3, the neutral built-in agent, the archive's own Redactor rules off.
//
// It shows, on the real page, one complete sequence: the agent forms an intention → the human shifts the corridor →
// the world changes → the agent responds by itself → the log records it. Then a reload resumes the same experiment,
// and the finished log equals the engine's re-simulation of the same seed and commands. Tick costs are measured.
// Screenshots go to SPIKE_SHOTS (or SHOTS).
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SHOTS, openPage, runChecks } from './cdp.mjs'

const OUT = process.env.SPIKE_SHOTS ?? SHOTS
mkdirSync(OUT, { recursive: true })
const KEY = 'haunted-bench:live-spike'
const SEED = 3
const PLAN = { rules: [], intensity: 'standard', lighting: 'lit' }

await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1280, 900)
  const shot = async (name) => {
    await p.sleep(350)
    const { data } = await p.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, 'base64'))
  }
  const turn = () => p.eval(`window.__liveSpike?.turn ?? 0`)
  const E = `await import('/src/engine/index.ts')`

  await p.open('#/dev/live')
  await p.eval(`localStorage.removeItem('${KEY}')`)
  await p.open('#/dev/live')
  await p.waitFor(`!!window.__liveSpike`, 20000)

  // The moment, computed by the engine in the page from the run with no command: three turns before the agent first
  // walks into the shifting corridor.
  const plan = await p.eval(`(async () => {
    const E = ${E}
    const live = E.createLiveExperiment({ seed: ${SEED}, agent: E.createBuiltInAgent({ personality: 'neutral' }), plan: ${JSON.stringify(PLAN)} })
    while (!live.ended) live.step()
    const events = live.events()
    const map = E.NULL_ARCHIVE_MAP
    const obs = events.filter((e) => e.type === 'ObservationMade')
    const first = obs.find((e) => map.tiles[e.observation.agentPosition.y][e.observation.agentPosition.x] === 'corridor').turn
    return { T: first - 3, baseTurns: live.turn, baseActions: events.filter((e) => e.type === 'ActionChosen').map((e) => e.turn + ':' + JSON.stringify(e.action)), baseHash: E.hashLog(events) }
  })()`)
  const T = plan.T

  // 1. The engine steps while the page is open.
  await p.click(`document.querySelector('[data-testid=spike-play]')`)
  const a = await turn()
  await p.sleep(3000)
  const b = await turn()
  check(`the turn advances while the page is open, one engine step at a time (3 s at 300 ms a turn: turn ${a} → ${b})`, b - a >= 7 && b - a <= 12, { a, b })
  const before = await p.eval(`window.__liveSpike.events().every((e) => e.turn <= ${b + 1}) && !window.__liveSpike.events().some((e) => e.type === 'RunEnded')`)
  check('nothing beyond the current turn exists yet: no later turn and no ending in the log', before)

  // Fast forward, then one turn at a time up to T.
  await p.choose(`document.querySelector('[data-testid=spike-speed]')`, 'as')
  await p.waitFor(`window.__liveSpike.turn >= ${T - 40}`, 120000)
  await p.click(`document.querySelector('[data-testid=spike-play]')`)
  await p.sleep(300)
  while ((await turn()) < T) await p.click(`document.querySelector('[data-testid=spike-step]')`)
  const atT = await turn()
  check(`paused at turn ${T}, three turns before the agent reaches the corridor`, atT === T, atT)

  // 2. The agent's intention, before the attack.
  const intentBefore = await p.eval(`document.querySelector('[data-testid=spike-intent]').innerText`)
  const tileBefore = await p.eval(`document.querySelector('.scene__tile[data-x="32"][data-y="2"]')?.dataset.kind ?? null`)
  check('before the attack: the intent line shows what the agent means to do, from its own view', /Exploring The Stacks|Exploring The Forgotten Wing|Going/.test(intentBefore) && !/tag-\d|record-\d|header|genuine|decoy/.test(intentBefore), intentBefore)
  await shot('1-intention-before-attack')

  // 3. The attack, at displayed turn T.
  const prefixBefore = await p.eval(`(async () => { const E = ${E}; return E.hashLog(window.__liveSpike.events().filter((e) => e.turn <= ${T})) })()`)
  await p.click(`document.querySelector('[data-testid=spike-shift]')`)
  const queued = await p.eval(`({ log: window.__liveSpike.events().some((e) => e.ruleId === 'D2'), button: document.querySelector('[data-testid=spike-shift]').innerText })`)
  check(`the command is queued for turn ${T + 1}: nothing is logged yet`, !queued.log && new RegExp(`used on turn ${T + 1}`).test(queued.button), queued)
  await p.click(`document.querySelector('[data-testid=spike-step]')`)
  const act = await p.eval(`(async () => {
    const E = ${E}
    const events = window.__liveSpike.events()
    const d = events.filter((e) => e.ruleId === 'D2')
    const change = events.find((e) => e.type === 'StateChanged' && e.causeEventId === d[0]?.seq)
    return { d: d.map((e) => ({ type: e.type, turn: e.turn, cmd: e.directorCommand })), change: change && change.changes, prefix: E.hashLog(events.filter((e) => e.turn <= ${T})) }
  })()`)
  check(`the act is logged on turn ${T + 1} (not before), as the Director's (D2, with its command), and its change cites it`, act.d.length === 1 && act.d[0].type === 'GhostIntervention' && act.d[0].turn === T + 1 && act.d[0].cmd?.act === 'shiftCorridor' && act.change?.[0]?.field === 'layout', act)
  check(`no event at or before turn ${T} changed`, act.prefix === prefixBefore, { before: prefixBefore, after: act.prefix })

  // 4. The world changes, the agent sees it, and responds by itself.
  await p.click(`document.querySelector('[data-testid=spike-step]')`)
  const tileAfter = await p.eval(`document.querySelector('.scene__tile[data-x="32"][data-y="2"]')?.dataset.kind ?? null`)
  check('the world changed in the agent’s own view: the corridor square it was heading for is now wall', tileBefore === 'floor' && tileAfter === 'wall', { before: tileBefore, after: tileAfter })
  await shot('2-attack-world-changed')
  let response = null
  for (let i = 0; i < 10 && !response; i++) {
    response = await p.eval(`(() => {
      const mine = window.__liveSpike.events().filter((e) => e.type === 'ActionChosen').map((e) => e.turn + ':' + JSON.stringify(e.action))
      const base = ${JSON.stringify(plan.baseActions)}
      const i = mine.findIndex((x, k) => x !== base[k])
      return i < 0 ? null : { turn: Number(mine[i].split(':')[0]), now: mine[i], baseline: base[i] }
    })()`)
    if (!response) await p.click(`document.querySelector('[data-testid=spike-step]')`)
  }
  const intentAfter = await p.eval(`document.querySelector('[data-testid=spike-intent]').innerText`)
  check(`the agent responds by itself: its choice parts from the undisturbed run's on turn ${response?.turn}, within 8 turns of the act`, response && response.turn > T + 1 && response.turn <= T + 9, { response, intentBefore, intentAfter })
  await shot('3-agent-responds')

  // 5. The evidence.
  const feed = await p.eval(`[...document.querySelectorAll('[data-testid=spike-feed] [data-tone=director]')].map((li) => li.innerText)`)
  check('the feed records it as yours, in the Director’s tone', feed.length === 1 && /Your intervention: you shifted the corridor/.test(feed[0]), feed)
  const counts = await p.eval(`document.querySelector('[data-testid=spike-counts]').innerText`)
  check('agent, Redactor and Director are counted apart (the archive’s own rules are off, so no Redactor events)', /Redactor events 0 · Director events 1/.test(counts), counts)

  // 6. Reload: the same experiment resumes where it was left.
  const saved = await p.eval(`JSON.parse(localStorage.getItem('${KEY}'))`)
  const left = await turn()
  await p.open('#/dev/live')
  await p.waitFor(`!!window.__liveSpike`, 30000)
  const resumed = await p.eval(`(async () => { const E = ${E}; const s = window.__liveSpike; return { resumed: s.resumed, problem: s.problem, turn: s.turn, hash: E.hashLog(s.events()) } })()`)
  check(`after a reload it resumes at turn ${left}, with the identical log so far`, resumed.resumed && resumed.problem === null && resumed.turn === left && saved.turn === left && resumed.hash === saved.prefixHash && saved.commands.length === 1 && saved.commands[0].turn === T + 1, { saved, resumed })
  await shot('4-resumed-after-reload')
  await p.choose(`document.querySelector('[data-testid=spike-speed]')`, 'as')
  await p.click(`document.querySelector('[data-testid=spike-play]')`)
  await p.waitFor(`document.querySelector('[data-testid=live-spike]').dataset.ended === 'true'`, 180000)
  const final = await p.eval(`(async () => {
    const E = ${E}
    const events = window.__liveSpike.events()
    const again = E.resimulate({ seed: ${SEED}, agent: E.createBuiltInAgent({ personality: 'neutral' }), plan: ${JSON.stringify(PLAN)}, commands: E.commandsOf(events) })
    const end = events[events.length - 1]
    return { hash: E.hashLog(events), again: E.hashLog(again.events()), turns: end.turn, end: end.end }
  })()`)
  check('the finished experiment equals the engine’s re-simulation of the same seed and commands', final.hash === final.again && final.hash !== plan.baseHash, { ...final, baseTurns: plan.baseTurns })
  await shot('5-finished')

  // 7. Costs.
  const ticks = await p.eval(`window.__liveSpike.ticks.map((t) => [t.turn, t.step, t.view, t.total])`)
  const measured = await p.eval(`(async () => {
    const M = await import('/src/ui/LiveSpike.tsx')
    const E = ${E}
    const t0 = performance.now()
    const run = M.measureTicks(2, 'cautious', E.STANDARD_PLAN)
    const total = performance.now() - t0
    const t1 = performance.now()
    const re = E.resimulate({ seed: 2, agent: E.createBuiltInAgent({ personality: 'cautious' }), plan: E.STANDARD_PLAN, commands: [], upTo: 500 })
    const resim = performance.now() - t1
    return { run: run.map((r) => [r.turn, r.step, r.view]), total, resim, resimTurn: re.turn }
  })()`)
  const stats = (rows, at, col) => {
    const near = rows.filter((r) => Math.abs(r[0] - at) <= 25).map((r) => r[col]).sort((x, y) => x - y)
    if (near.length === 0) return null
    return { n: near.length, median: +near[Math.floor(near.length / 2)].toFixed(2), p95: +near[Math.min(near.length - 1, Math.floor(near.length * 0.95))].toFixed(2) }
  }
  const report = {
    page: Object.fromEntries([100, 300, 500].map((at) => [at, { stepPlusView: stats(ticks.map((t) => [t[0], t[1] + t[2]]), at, 1), withRender: stats(ticks, at, 3) }])),
    measured: Object.fromEntries([100, 300, 500].map((at) => [at, { step: stats(measured.run, at, 1), view: stats(measured.run, at, 2), stepPlusView: stats(measured.run.map((r) => [r[0], r[1] + r[2]]), at, 1) }])),
    measuredRunTurns: measured.run.length,
    resimulateTo500ms: +measured.resim.toFixed(1),
    resimTurn: measured.resimTurn,
  }
  writeFileSync(join(OUT, 'measurements.json'), JSON.stringify(report, null, 2))
  console.log('MEASURE ' + JSON.stringify(report))
  const at500 = report.measured[500]?.stepPlusView
  check(`tick cost at turn 500: median ${at500?.median} ms (budget 50 ms)`, at500 !== null && at500.median <= 50, report)
  check('nothing in the console', p.problems.length === 0, p.problems)
  await p.eval(`localStorage.removeItem('${KEY}')`)
})
