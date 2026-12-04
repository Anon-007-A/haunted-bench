// Browser check for Task 5.1: a confirmed act that has not yet taken effect survives leaving the mission screen and
// reloading, is carried out exactly once on the right turn, keeps the Solvability Guard's verdict, and the finished
// test is the same log as an uninterrupted mission. See cdp.mjs for how to run it.
//
// Seed 3, the neutral agent, the archive's own rules off (the "Only your acts" experiment). The turns are the engine's
// measured ones (liveActs.test.ts): a corridor shift given on turn 297 would trap the agent, so the Guard refuses it on
// 298; one given on 330 is carried out on 331. To be on those turns exactly, the check writes the saved mission for that
// turn (the inputs and the fingerprint the engine gives, as a reload would find them) and opens the mission screen.
// The first one is written in the format saved before pending acts existed (no `pending` field), so that loads too.
import { $, openPage, runChecks } from './cdp.mjs'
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
  const screen = () =>
    p.eval(`(() => { const m = document.querySelector('[data-testid=live-mission]'); const card = document.querySelector('.act[data-act=shiftCorridor]'); return m && { turn: Number(m.dataset.turn), playing: m.dataset.playing === 'true', ended: m.dataset.ended === 'true', card: card?.dataset.state, cardText: card?.querySelector('.act__state')?.textContent, yours: [...document.querySelectorAll('[data-testid=mission-feed] [data-tone^=director]')].map((l) => l.innerText) } })()`)
  /** The saved mission for this turn with these acts carried out, as the engine plays it. */
  const plantMission = (turn, commands) =>
    p.eval(`(async () => {
      const E = await import('/src/engine/index.ts')
      const live = E.resimulate({ seed: 3, personality: 'neutral', agent: E.createBuiltInAgent({ personality: 'neutral' }), plan: ${JSON.stringify(PLAN)}, commands: ${JSON.stringify(commands)}, upTo: ${turn} })
      localStorage.setItem(${JSON.stringify(MISSION_KEY)}, JSON.stringify({ version: 1, seed: 3, personality: 'neutral', agentName: 'Night Clerk', look: null, plan: ${JSON.stringify(PLAN)}, commands: E.commandsOf(live.events()), turn: live.turn, prefixHash: E.hashLog(live.events()) }))
      return live.turn
    })()`)
  const reload = async () => {
    await p.send('Page.reload', { ignoreCache: false })
    await p.sleep(1200)
    await p.waitFor(`!!document.querySelector('[data-testid=live-mission]')`, 30000)
    await p.sleep(200)
  }
  /** Plays on until the turn is reached, then pauses (carrying on at turning points). */
  const playPast = async (turn) => {
    for (const t0 = Date.now(); ; ) {
      const s = await screen()
      if (s.turn >= turn || s.ended) break
      if (Date.now() - t0 > 60000) throw new Error('did not reach turn ' + turn + ': ' + JSON.stringify(s))
      if (!s.playing) await p.click((await p.eval(`!!document.querySelector('[data-testid=mission-turning]')`)) ? $('[data-testid=mission-resume]') : $('[data-testid=mission-play]'))
      await p.sleep(50)
    }
    if ((await screen()).playing) await p.click($('[data-testid=mission-play]'))
    await p.sleep(300)
    return screen()
  }
  const arm = async () => {
    await p.click($('.act[data-act=shiftCorridor]'))
    await p.waitFor(`!!document.querySelector('[data-testid=act-do]')`)
  }

  // ---- Set up: an agent, and the mission saved at turn 297 (nothing acted yet) ----
  await p.open('#/')
  await p.eval('localStorage.clear()')
  await p.eval(`localStorage.setItem(${JSON.stringify(AGENT_KEY)}, ${JSON.stringify(JSON.stringify(PROFILE))})`)
  check('the saved mission is written for turn 297', (await plantMission(297, [])) === 297)
  // Open the briefing first, then go to the mission inside the app, so browser back stays inside the app.
  await p.open('#/missions/null-archive')
  await p.eval(`location.hash = '#/mission'`)
  await p.waitFor(`document.querySelector('[data-testid=live-mission]')?.dataset.turn === '297'`, 30000)
  const opened = await screen()
  check('a mission saved before pending acts existed (no such field) resumes on its turn, the shift available', opened.turn === 297 && opened.card === 'available' && !opened.playing, opened)

  // ---- 1. Confirm → leave at once → return ----
  await arm()
  // Confirm and leave in the same task, so no turn can be played in between.
  await p.eval(`(() => { document.querySelector('[data-testid=act-do]').click(); history.back(); return true })()`)
  await p.sleep(500)
  const away = await stored(MISSION_KEY)
  check('confirm, then browser back at once: the briefing, and the saved mission holds the act, pending for turn 298', (await hash()) === '#/missions/null-archive' && away?.turn === 297 && JSON.stringify(away.pending) === JSON.stringify([{ act: 'shiftCorridor', turn: 298 }]) && away.commands.length === 0, away && { turn: away.turn, pending: away.pending, commands: away.commands })
  await p.history(+1)
  await p.waitFor(`!!document.querySelector('[data-testid=live-mission]')`)
  await p.sleep(200)
  const returned = await screen()
  check('forward again: still turn 297, the act shown pending for turn 298, nothing carried out yet', returned.turn === 297 && returned.card === 'pending' && returned.cardText === 'Takes effect on turn 298' && returned.yours.length === 0, returned)

  // ---- 2. Reload, and reload again, before the next turn ----
  for (const n of [1, 2]) {
    await reload()
    const s = await screen()
    const saved = await stored(MISSION_KEY)
    check(`reload ${n} before the next turn: turn 297, the act still pending for 298, held once in the saved mission`, s.turn === 297 && s.card === 'pending' && s.cardText === 'Takes effect on turn 298' && saved?.pending.length === 1 && saved.commands.length === 0, { s, pending: saved?.pending })
  }

  // ---- 3. The next turn: the Guard refuses it, once; it is not spent ----
  const refused = await playPast(298)
  const afterRefusal = await stored(MISSION_KEY)
  check('the next turn: the Solvability Guard refuses it, once, on turn 298; the act is not spent and can be used again', refused.card === 'refused' && /Refused on turn 298\. You still hold it\./.test(refused.cardText ?? '') && refused.yours.filter((l) => /refused/.test(l)).length === 1, refused)
  check('the saved mission now has that one act in its log, refused on 298, and nothing pending', JSON.stringify(afterRefusal?.commands) === JSON.stringify([{ turn: 298, act: 'shiftCorridor' }]) && afterRefusal.pending.length === 0, afterRefusal && { commands: afterRefusal.commands, pending: afterRefusal.pending })

  // ---- 4. No act pending: a reload is as before ----
  const pausedAt = refused.turn
  await reload()
  const plain = await screen()
  check('with nothing pending, a reload resumes on the same turn with the same acts (the shift still refused, not spent)', plain.turn === pausedAt && plain.card === 'refused' && (await stored(MISSION_KEY))?.pending.length === 0, { pausedAt, plain })

  // ---- 5. Confirm → reload at once → the next turn carries it out exactly once ----
  check('the saved mission is written for turn 330 (the refused shift in its log)', (await plantMission(330, [{ turn: 298, act: 'shiftCorridor' }])) === 330)
  await p.open('#/mission')
  await p.waitFor(`document.querySelector('[data-testid=live-mission]')?.dataset.turn === '330'`, 30000)
  await arm()
  await p.eval(`(() => { document.querySelector('[data-testid=act-do]').click(); setTimeout(() => location.reload(), 0); return true })()`)
  await p.sleep(1500)
  await p.waitFor(`!!document.querySelector('[data-testid=live-mission]')`, 30000)
  await p.sleep(200)
  const reloaded = await screen()
  check('confirm, then reload at once: turn 330, the act pending for 331', reloaded.turn === 330 && reloaded.card === 'pending' && reloaded.cardText === 'Takes effect on turn 331', reloaded)
  const carried = await playPast(331)
  const afterApply = await stored(MISSION_KEY)
  check('the next turn carries it out once, on 331: spent', carried.card === 'spent' && carried.cardText === 'Used on turn 331' && carried.yours.filter((l) => /Your act: you shifted the corridor/.test(l)).length === 1, carried)
  check('the saved mission’s log has exactly the two acts (refused on 298, carried out on 331) and nothing pending', JSON.stringify(afterApply?.commands) === JSON.stringify([{ turn: 298, act: 'shiftCorridor' }, { turn: 331, act: 'shiftCorridor' }]) && afterApply.pending.length === 0, afterApply && { commands: afterApply.commands, pending: afterApply.pending })
  await reload()
  check('a reload after it was carried out does not give it again', (await screen()).card === 'spent' && (await stored(MISSION_KEY))?.commands.length === 2)

  // ---- 6. The finished test is the uninterrupted mission, event for event ----
  await p.click($('[data-testid=run-to-end]'))
  await p.waitFor(`document.querySelector('[data-testid=live-mission]')?.dataset.ended === 'true'`, 60000)
  const ref = await stored(RUN_KEY)
  const engine = await p.eval(`(async () => {
    const E = await import('/src/engine/index.ts')
    const agent = () => E.createBuiltInAgent({ personality: 'neutral' })
    const plan = ${JSON.stringify(PLAN)}
    // Played straight through, each act given on its turn, never interrupted.
    const live = E.createLiveExperiment({ seed: 3, personality: 'neutral', agent: agent(), plan })
    while (!live.ended) { if (live.turn === 297 || live.turn === 330) live.command({ act: 'shiftCorridor' }); live.step() }
    const events = live.events()
    const acts = events.filter((e) => (e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && E.isDirectorRule(e.ruleId)).map((e) => e.type + '@' + e.turn)
    return { hash: E.hashLog(events), acts, again: E.hashLog(E.resimulate({ seed: 3, personality: 'neutral', agent: agent(), plan, commands: ${JSON.stringify([{ turn: 298, act: 'shiftCorridor' }, { turn: 331, act: 'shiftCorridor' }])} }).events()) }
  })()`)
  check('the saved test holds exactly the two acts', JSON.stringify(ref?.commands) === JSON.stringify([{ turn: 298, act: 'shiftCorridor' }, { turn: 331, act: 'shiftCorridor' }]), ref?.commands)
  check('its fingerprint is the uninterrupted mission’s, event for event (one refusal on 298, one change on 331)', ref?.fingerprint === engine.hash && engine.hash === engine.again && JSON.stringify(engine.acts) === JSON.stringify(['InterventionSuppressed@298', 'GhostIntervention@331']), { saved: ref?.fingerprint, engine })
  check('no mission is left in progress', (await stored(MISSION_KEY)) === null)
  check('nothing in the console', p.problems.length === 0, p.problems.slice(0, 5))
  await p.eval('localStorage.clear()')
})
