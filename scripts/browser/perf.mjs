// Browser check: the mission stays smooth. From a mission resumed late in a run (turn 400, where the log is long), play
// at normal speed for a few seconds and measure the page's own frame gaps and long tasks, then click an act and
// check the click is handled at once. Budgets are generous (they catch a regression to per-turn work that grows with the
// length of the run, not a slow machine). See cdp.mjs for how to run it.
import { $, openPage, runChecks } from './cdp.mjs'
const MISSION_KEY = 'haunted-bench:mission-in-progress'
const PLAN = { rules: [], intensity: 'standard', lighting: 'lit' }
const TURN = Number(process.env.PERF_TURN ?? 400)
await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1440, 900)
  await p.open('#/')
  await p.eval('localStorage.clear()')
  await p.eval(`localStorage.setItem('haunted-bench:agent', JSON.stringify({ version: 1, name: 'Night Clerk', personality: 'neutral', look: { colour: 'verdigris', symbol: 'diamond' } })); localStorage.setItem('haunted-bench:intro-seen', '1')`)
  const rules = process.env.PERF_RULES ?? 'dread-v1'
  await p.eval(`(async () => {
    const E = await import('/src/engine/index.ts')
    const live = E.resimulate({ seed: 3, personality: 'neutral', agent: E.createBuiltInAgent({ personality: 'neutral' }), plan: ${JSON.stringify(PLAN)}, commands: [], upTo: ${TURN}, rules: ${JSON.stringify(rules)} })
    localStorage.setItem(${JSON.stringify(MISSION_KEY)}, JSON.stringify({ version: 1, seed: 3, personality: 'neutral', agentName: 'Night Clerk', look: null, plan: ${JSON.stringify(PLAN)}, commands: [], turn: live.turn, prefixHash: E.hashLog(live.events()), pending: [], liveRules: ${JSON.stringify(rules)} }))
  })()`)
  await p.open('#/mission')
  await p.waitFor(`document.querySelector('[data-testid=live-mission]')?.dataset.turn === '${TURN}'`, 60000)
  await p.sleep(300)
  await p.eval(`(() => {
    window.__perf = { gaps: [], long: [], last: performance.now(), on: true }
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__perf.long.push(Math.round(e.duration)) }).observe({ entryTypes: ['longtask'] })
    const loop = (t) => { if (!window.__perf.on) return; window.__perf.gaps.push(t - window.__perf.last); window.__perf.last = t; requestAnimationFrame(loop) }
    requestAnimationFrame(loop)
  })()`)
  const t0 = await p.eval(`Number(document.querySelector('[data-testid=live-mission]').dataset.turn)`)
  await p.eval(`(() => { const s = document.querySelector('[data-testid=mission-speed]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'fast'); s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('[data-testid=mission-autopause]').click() })()`)
  await p.click($('[data-testid=mission-play]'))
  await p.sleep(6000)
  const t1 = await p.eval(`Number(document.querySelector('[data-testid=live-mission]').dataset.turn)`)
  // A click while it plays: how long until the page responds?
  const click = await p.eval(`(async () => { const b = document.querySelector('[data-testid=sound-toggle]'); const t = performance.now(); b.click(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return performance.now() - t })()`)
  const perf = await p.eval(`(() => { window.__perf.on = false; const g = window.__perf.gaps.slice(1).sort((a, b) => a - b); const q = (x) => g[Math.min(g.length - 1, Math.floor(g.length * x))]; return { frames: g.length, p50: Math.round(q(0.5)), p95: Math.round(q(0.95)), max: Math.round(g[g.length - 1]), long: window.__perf.long.length, longMax: Math.max(0, ...window.__perf.long) } })()`)
  const turns = t1 - t0
  console.log(JSON.stringify({ turn: TURN, turns, perf, clickMs: Math.round(click) }))
  check(`from turn ${TURN}, the mission plays (${turns} turns in 6 s at fast speed)`, turns >= 30, { t0, t1 })
  check('frame gaps stay small: median under 25 ms, 95th percentile under 80 ms', perf.p50 < 25 && perf.p95 < 80, perf)
  check('no long task over 120 ms while it plays', perf.longMax < 120, perf)
  check('a click while it plays is handled within two frames (under 100 ms)', click < 100, click)
  await p.eval('localStorage.clear()')
})
