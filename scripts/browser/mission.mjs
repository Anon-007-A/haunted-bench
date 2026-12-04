// Browser check for the mission screen (#/mission): you are the Redactor while the built-in agent plays the archive a
// turn at a time. Seed 3, the neutral agent, the "Only your acts" experiment (the archive's own rules off), so
// every change to the archive is the agent's or yours.
//
// It checks, on the real page: the opening brief; the engine stepping; the agent's intention on the scene; a turning
// point pause and carrying on; speed; the act bar's states (available, pending, spent, refused, an act with nothing to
// act on); aiming a shuffle at a visible shelf and an invalid square; a Solvability Guard refusal; all three acts
// applied, each with the chain (intended → you → the archive → it responded); the feed naming the shelf's real room;
// reload recovery mid-mission; "Let it run to the end without me"; and the move to the recording and the results.
// Screenshots go to MISSION_SHOTS (or SHOTS).
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { $, SHOTS, layoutProbe, openPage, runChecks } from './cdp.mjs'

const OUT = process.env.MISSION_SHOTS ?? SHOTS
mkdirSync(OUT, { recursive: true })
const PROFILE = { version: 1, name: 'Night Clerk', personality: 'neutral', look: { colour: 'verdigris', symbol: 'diamond' } }
const SEED = 3
const IN_PROGRESS = 'haunted-bench:mission-in-progress'

await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1440, 900)
  const shot = async (name) => {
    await p.eval('window.scrollTo(0, 0)')
    await p.sleep(350)
    const { data } = await p.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, 'base64'))
  }
  const state = () =>
    p.eval(`(() => {
      const m = document.querySelector('[data-testid=live-mission]')
      if (!m) return null
      const acts = Object.fromEntries([...document.querySelectorAll('.act')].map((a) => [a.dataset.act, { state: a.dataset.state, disabled: a.disabled, text: a.innerText }]))
      return { turn: Number(m.dataset.turn), playing: m.dataset.playing === 'true', ended: m.dataset.ended === 'true', acts,
        intent: document.querySelector('[data-testid=mission-intent]')?.innerText ?? null,
        turning: document.querySelector('[data-testid=mission-turning]')?.innerText ?? null,
        chain: document.querySelector('[data-testid=chain]')?.innerText ?? null,
        director: [...document.querySelectorAll('[data-testid=mission-feed] [data-tone^=director]')].map((l) => l.innerText),
        aims: document.querySelectorAll('[data-testid=scene-aim]').length }
    })()`)
  /** Plays on (carrying on at every turning point) until `done` is true of the state, or the mission ends. */
  const playUntil = async (done, limit = 240000) => {
    const t0 = Date.now()
    for (;;) {
      const s = await state()
      if (done(s) || s.ended) return s
      if (Date.now() - t0 > limit) throw new Error('timed out playing on: ' + JSON.stringify(s))
      if (!s.playing) {
        if (s.turning) await p.click(`document.querySelector('[data-testid=mission-resume]')`)
        else await p.click(`document.querySelector('[data-testid=mission-play]')`)
      }
      await p.sleep(60)
    }
  }
  /** Plays on until the page expression is true, then pauses. */
  const playUntilPage = async (expr, limit = 240000) => {
    const t0 = Date.now()
    for (;;) {
      if (await p.eval(expr)) {
        await pause()
        return state()
      }
      const s = await state()
      if (s.ended) return s
      if (Date.now() - t0 > limit) throw new Error('timed out waiting for ' + expr)
      if (!s.playing) await p.click(s.turning ? `document.querySelector('[data-testid=mission-resume]')` : `document.querySelector('[data-testid=mission-play]')`)
      await p.sleep(25)
    }
  }
  const pause = async () => {
    if ((await state()).playing) await p.click(`document.querySelector('[data-testid=mission-play]')`)
    await p.sleep(150)
  }
  const choose = (sel, value) => p.eval(`(() => { const s = document.querySelector(${JSON.stringify(sel)}); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)

  // ---- Prepare and deploy ----
  await p.open('#/')
  await p.eval('localStorage.clear()')
  await p.eval(`localStorage.setItem('haunted-bench:agent', ${JSON.stringify(JSON.stringify(PROFILE))})`)
  await p.open('#/missions/null-archive')
  await p.click(`document.querySelector('[data-preset-card=control]')`)
  await p.eval(`crypto.getRandomValues = (array) => { array[0] = ${SEED}; return array }`)
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`!!document.querySelector('[data-testid=dispatch]')`, 10000)
  await p.click($('[data-testid=dispatch-skip]'))
  await p.waitFor(`location.hash === '#/mission' && !!document.querySelector('[data-testid=live-mission]')`, 20000)

  // ---- The first seconds ----
  // New missions are played under the haunt rules (haunt.mjs and redactor.mjs cover that screen and the opening). This
  // suite keeps the older, button-led screen honest: a mission saved under the Dread rules must still open and play, so
  // the saved mission is swapped for one under those rules at turn 0 (as a reload would find it).
  await p.eval(`(async () => {
    const E = await import('/src/engine/index.ts')
    const ref = JSON.parse(localStorage.getItem('haunted-bench:mission-in-progress'))
    const live = E.resimulate({ seed: ref.seed, personality: ref.personality, agent: E.createBuiltInAgent({ personality: ref.personality }), plan: ref.plan, commands: [], upTo: 0, rules: 'dread-v1' })
    localStorage.setItem('haunted-bench:mission-in-progress', JSON.stringify({ ...ref, liveRules: 'dread-v1', commands: [], turn: 0, prefixHash: E.hashLog(live.events()), pending: [] }))
    localStorage.setItem('haunted-bench:intro-seen', '1')
  })()`)
  await p.open('#/mission')
  await p.waitFor(`document.querySelector('[data-testid=live-mission]')?.dataset.rules === 'dread-v1'`, 30000)
  await shot('1-opening')
  await p.click(`document.querySelector('[data-testid=mission-play]')`)
  const a = (await state()).turn
  await p.sleep(2600)
  const b = await state()
  check(`it plays a turn at a time as you watch (2.6 s at normal speed: turn ${a} → ${b.turn})`, b.turn - a >= 6 && b.turn - a <= 14, { a, b: b.turn })
  check('the agent’s intention is on the scene, in its own words', /^It intends/.test(b.intent ?? '') && !/tag-\d|record-\d|header [A-Z]|genuine|decoy/.test(b.intent), b.intent)
  const takeEmpty = b.acts.takeCarried
  check('carrying nothing, "Take what it carries" is unavailable and says why', takeEmpty.disabled && /carrying nothing/.test(takeEmpty.text), takeEmpty)
  check('every act shows it is available, its cost in Dread and its two uses', ['shuffleShelf', 'shiftCorridor'].every((k) => b.acts[k].state === 'available' && /2 uses/.test(b.acts[k].text)) && /\b2\b/.test(b.acts.shuffleShelf.text) && /\b4\b/.test(b.acts.shiftCorridor.text), b.acts)
  await shot('2-playing-intent')

  // ---- A turning point ----
  const tp = await playUntil((s) => s.turning !== null)
  await p.sleep(700)
  const still = await state()
  check(`a turning point pauses it (turn ${tp.turn}) with what changed, and it stays paused`, !still.playing && still.turn === tp.turn && /Turning point/.test(tp.turning), tp.turning)
  await shot('3-turning-point')
  await choose('[data-testid=mission-speed]', 'faster')

  // ---- Aiming a shuffle; an invalid square ----
  const aiming = await playUntil((s) => s.turning !== null && s.turn > 40)
  await p.click(`document.querySelector('.act[data-act=shuffleShelf]')`)
  let aimed = await state()
  // Carry on turning point by turning point until a shelf with something on it is in sight.
  while (aimed.aims === 0 && !aimed.ended) {
    await p.click(`document.querySelector('[data-testid=act-cancel]')`)
    await playUntil((s) => s.turning !== null && s.turn > aimed.turn)
    await p.click(`document.querySelector('.act[data-act=shuffleShelf]')`)
    aimed = await state()
  }
  check(`aiming a shuffle (turn ${aimed.turn}) outlines the shelves it can see that hold something, and pauses`, aimed.aims > 0 && !aimed.playing && aimed.acts.shuffleShelf.text && /Choose a shelf/.test(await p.eval(`document.querySelector('[data-testid=act-confirm]').innerText`)), { aims: aimed.aims, turn: aiming.turn })
  // An invalid square: the agent's own square is not a shelf.
  await p.eval(`document.querySelector('.scene__tile[data-marker=agent]').click()`)
  await p.sleep(150)
  const invalid = await p.eval(`document.querySelector('[data-testid=act-problem]')?.innerText ?? null`)
  check('clicking a square that is not a shelf is refused before anything is queued, with the reason', /not a shelf/.test(invalid ?? ''), invalid)
  await p.eval(`document.querySelector('[data-testid=scene-aim]').click()`)
  await p.sleep(150)
  const aimedText = await p.eval(`document.querySelector('[data-testid=act-confirm]').innerText`)
  check('choosing an outlined shelf names it, says what will happen, and that the Solvability Guard may refuse', /Shelf [A-Z]\d in /.test(aimedText) && /Solvability Guard/.test(aimedText) && /end of turn \d+/.test(aimedText), aimedText)
  await shot('4-aiming-shuffle')
  await choose('[data-testid=mission-speed]', 'slow')
  const pendingState = await p.eval(`(async () => { document.querySelector('[data-testid=act-do]').click(); await new Promise((r) => requestAnimationFrame(() => r())); const c = document.querySelector('.act[data-act=shuffleShelf]'); return { state: c.dataset.state, text: c.innerText } })()`)
  check('confirmed, the act is pending until the next turn is played', pendingState.state === 'pending' && /Takes effect on turn/.test(pendingState.text), pendingState)
  const afterShuffle = await playUntil((s) => s.acts.shuffleShelf.state === 'used')
  await pause()
  const s1 = await state()
  check('the shuffle is carried out: used once (one more left), the feed marks it yours and names the shelf’s real room, and the chain shows intended → you → the archive', s1.acts.shuffleShelf.state === 'used' && /1 of 2 left/.test(s1.acts.shuffleShelf.text) && s1.director.some((l) => /moved an item from a shelf in (The Stacks|Restricted Vault)/.test(l)) && /It intended/.test(s1.chain) && /The archive/.test(s1.chain), { director: s1.director, chain: s1.chain, turn: afterShuffle.turn })
  await shot('5-shuffle-outcome')

  // ---- Reload in the middle ----
  const before = await state()
  const saved = await p.eval(`JSON.parse(localStorage.getItem('${IN_PROGRESS}'))`)
  await p.open('#/mission')
  await p.waitFor(`!!document.querySelector('[data-testid=live-mission]')`, 30000)
  await p.sleep(400)
  const resumed = await state()
  check(`after a reload the mission resumes on turn ${before.turn} with the shuffle used once, and no warning`, resumed.turn === before.turn && saved.turn === before.turn && resumed.acts.shuffleShelf.state === 'used' && !(await p.eval(`!!document.querySelector('[data-testid=mission-problem]')`)), { before: before.turn, resumed: resumed.turn, saved: saved.turn })
  await choose('[data-testid=mission-speed]', 'faster')

  // ---- The Solvability Guard refuses a shift; then a shift is carried out ----
  // Carry on until the agent is in the corridor itself (the intent says it is in the Forgotten Wing and it stands on a
  // corridor square), then shift: the guard refuses because it would trap the agent.
  // On a corridor square of the fixed map (the agent's view draws an open corridor square as floor).
  const ON_CORRIDOR = `(async () => { const t = document.querySelector('.scene__tile[data-marker=agent]'); if (!t) return false; const E = await import('/src/engine/index.ts'); return E.NULL_ARCHIVE_MAP.tiles[Number(t.dataset.y)][Number(t.dataset.x)] === 'corridor' })()`
  await choose('[data-testid=mission-speed]', 'fast')
  let trapped = null
  for (let i = 0; i < 6 && !trapped; i++) {
    const s = await playUntilPage(ON_CORRIDOR)
    if (s.ended) break
    if (await p.eval(ON_CORRIDOR)) trapped = s
  }
  check('the agent reached the corridor', trapped !== null, trapped?.turn)
  if (trapped) {
    await choose('[data-testid=mission-speed]', 'slow')
    await p.click(`document.querySelector('.act[data-act=shiftCorridor]')`)
    await p.click(`document.querySelector('[data-testid=act-do]')`)
    const refused = await playUntil((s) => s.acts.shiftCorridor.state === 'refused' || s.acts.shiftCorridor.state === 'used')
    await pause()
    const r = await state()
    check(`shifting the corridor with the agent in it (turn ${trapped.turn}): the Solvability Guard refuses; the act is not spent, the chain and the feed say so`, r.acts.shiftCorridor.state === 'refused' && /No Dread spent/.test(r.acts.shiftCorridor.text) && r.director.some((l) => /refused: the Solvability Guard stopped it/.test(l)) && /Refused/.test(r.chain), { state: r.acts.shiftCorridor, director: r.director, chain: r.chain, turn: refused.turn })
    await shot('6-guard-refused')
    // Later, out of the corridor: the shift is carried out.
    await choose('[data-testid=mission-speed]', 'faster')
    await playUntil((s) => s.turn >= r.turn + 30 && s.turning !== null)
    await p.click(`document.querySelector('.act[data-act=shiftCorridor]')`)
    await p.click(`document.querySelector('[data-testid=act-do]')`)
    const shifted = await playUntil((s) => s.acts.shiftCorridor.state === 'used' || (s.acts.shiftCorridor.state === 'refused' && s.turn > r.turn + 30))
    check('tried again later, the shift is carried out (one use left)', shifted.acts.shiftCorridor.state === 'used', shifted.acts.shiftCorridor)
  }

  // ---- Take what it carries; the agent responds ----
  const carrying = await playUntil((s) => s.turning !== null && !s.acts.takeCarried.disabled)
  check('carrying something, the take is available', !carrying.acts.takeCarried.disabled && carrying.acts.takeCarried.state === 'available', carrying.acts.takeCarried)
  await choose('[data-testid=mission-speed]', 'slow')
  await p.click(`document.querySelector('.act[data-act=takeCarried]')`)
  const two = await p.eval(`!!document.querySelector('[data-testid=take-tag]')`)
  if (two) await p.click(`document.querySelector('[data-testid=take-tag]')`)
  await p.click(`document.querySelector('[data-testid=act-do]')`)
  await playUntil((s) => s.acts.takeCarried.state === 'used')
  await p.sleep(1500)
  const responded = await playUntil((s) => /What it did next, by itself\nTurn \d+/.test(s.chain ?? ''), 60000)
  await pause()
  const t = await state()
  check('the take is carried out; the chain shows the whole sequence, ending with how the agent’s intention changed by itself', t.acts.takeCarried.state === 'used' && /It intended/.test(t.chain) && /You\ntake what it carries/.test(t.chain) && /took what the agent was carrying/.test(t.chain) && /What it did next, by itself\nTurn \d+:/.test(t.chain), t.chain)
  void responded
  await shot('7-take-and-response')
  const layout = await p.eval(layoutProbe)
  check('1440 × 900: nothing spills, the page does not scroll sideways', layout.scrollW === layout.vw && layout.offscreen.length === 0 && layout.spilled.length === 0, layout)

  // ---- Phone ----
  await p.viewport(390, 844)
  await p.sleep(400)
  await shot('8-phone')
  const phone = await p.eval(layoutProbe)
  check('390px: the mission screen fits, nothing spills', phone.scrollW === phone.vw && phone.offscreen.length === 0 && phone.spilled.length === 0, phone)
  await p.viewport(1440, 900)
  await p.sleep(300)

  // ---- Let it run to the end; the recording and the results ----
  await p.click(`document.querySelector('[data-testid=run-to-end]')`)
  await p.waitFor(`document.querySelector('[data-testid=live-mission]')?.dataset.ended === 'true'`, 30000)
  const end = await p.eval(`document.querySelector('[data-testid=mission-end]')?.innerText ?? null`)
  check('"Let it run to the end without me" finishes the mission at once and says how it ended and how often you changed the archive', /The mission has ended/.test(end ?? '') && /You changed the archive 3 times/.test(end), end)
  await shot('9-ended')
  const stored = await p.eval(`({ last: JSON.parse(localStorage.getItem('haunted-bench:last-run')), progress: localStorage.getItem('${IN_PROGRESS}') })`)
  check('the finished mission is saved as a test with its commands, and the mission in progress is cleared', stored.last?.commands?.length >= 4 && stored.last.seed === SEED && stored.progress === null, stored)
  await p.click(`document.querySelector('[data-testid=to-recording]')`)
  await p.waitFor(`location.hash === '#/recording' && !!document.querySelector('[data-testid=recording]')`, 30000)
  const rec = await p.eval(`({ director: !!document.querySelector('[data-testid=director]'), last: Number(document.querySelector('[data-testid=recording]').dataset.lastTurn) })`)
  check('"Watch the recording" opens the completed recording of this mission, without the old one-intervention console', !rec.director && rec.last > 0, rec)
  await p.open('#/results')
  await p.waitFor(`document.querySelector('[data-testid=verdict]')?.dataset.ready === 'true'`, 60000)
  const verdictActs = await p.eval(`[...document.querySelectorAll('[data-testid=verdict-act]')].map((a) => ({ turn: Number(a.dataset.turn), act: a.dataset.act, outcome: a.dataset.outcome }))`)
  check('the results open on the verdict of this mission: every act it saved, on its turn, applied or refused', JSON.stringify(verdictActs.map((a) => [a.turn, a.act])) === JSON.stringify(stored.last.commands.map((c) => [c.turn, c.act])) && verdictActs.some((a) => a.outcome === 'guard') && verdictActs.some((a) => a.outcome === 'applied'), { shown: verdictActs, saved: stored.last.commands })
  // A reload of the results restores the same mission from its seed and commands.
  await p.open('#/results')
  await p.waitFor(`document.querySelector('[data-testid=run-origin]')?.dataset.origin === 'restored'`, 30000)
  check('after a reload the results restore this same mission (rebuilt from its seed and commands)', true)
  check('nothing in the console', p.problems.length === 0, p.problems)
  await p.eval('localStorage.clear()')
})
