// Browser check for the Dread rules on the real mission screen: costs, reservation, a Guard refusal returned in full,
// repeating an act, running out of Dread, the Guard's refusal drawn as no change, the corridor drawn as it really
// shifted, and Dread regained at the agent's milestones. See cdp.mjs for how to run it.
//
// Seed 3, the neutral agent, none of the archive's own rules, Dread rules. Turns from the engine (liveDread.test.ts): a
// corridor shift given on 297 is refused on 298 (the agent stands in it); one given on 330 is carried out on 331. To be
// on those turns exactly, the saved mission for that turn is written as a reload would find it. DREAD_SHOTS: screenshots.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { $, layoutProbe, openPage, runChecks, SHOTS } from './cdp.mjs'
const DIR = process.env.DREAD_SHOTS ?? SHOTS
mkdirSync(DIR, { recursive: true })
const MISSION_KEY = 'haunted-bench:mission-in-progress'
const PROFILE = { version: 1, name: 'Night Clerk', personality: 'neutral', look: { colour: 'verdigris', symbol: 'diamond' } }
const PLAN = { rules: [], intensity: 'standard', lighting: 'lit' }
await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1440, 900)
  const shot = async (name) => {
    await p.eval('window.scrollTo(0, 0)')
    const { data } = await p.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(DIR, `${name}.png`), Buffer.from(data, 'base64'))
  }
  const screen = () =>
    p.eval(`(() => {
      const m = document.querySelector('[data-testid=live-mission]'); const d = document.querySelector('[data-testid=dread]')
      const card = (a) => { const c = document.querySelector('.act[data-act=' + a + ']'); return { state: c.dataset.state, text: c.querySelector('.act__state').textContent, disabled: c.disabled } }
      return { turn: Number(m.dataset.turn), playing: m.dataset.playing === 'true', ended: m.dataset.ended === 'true', rules: m.dataset.rules, dread: d ? Number(d.dataset.dread) : null, reserved: d ? Number(d.dataset.reserved) : null, lit: document.querySelectorAll('.dread__mark--lit').length, shift: card('shiftCorridor'), take: card('takeCarried'), shuffle: card('shuffleShelf'), effect: document.querySelector('[data-testid=recording-map]')?.dataset.effect ?? null, fx: document.querySelector('[data-testid=scene-fx]')?.dataset.fx ?? null, refused: document.querySelector('[data-testid=guard-refused]')?.innerText ?? null, diagram: document.querySelector('[data-testid=corridor-diagram]')?.dataset ? { from: document.querySelector('[data-testid=corridor-diagram]').dataset.from, to: document.querySelector('[data-testid=corridor-diagram]').dataset.to } : null }
    })()`)
  const step = async () => {
    // One turn: Play, then Pause as soon as the turn moves on.
    const t = (await screen()).turn
    await p.click($('[data-testid=mission-play]'))
    await p.waitFor(`Number(document.querySelector('[data-testid=live-mission]').dataset.turn) > ${t}`, 20000)
    if ((await screen()).playing) await p.click($('[data-testid=mission-play]'))
    await p.sleep(150)
    return screen()
  }
  const plant = (turn, commands) =>
    p.eval(`(async () => {
      const E = await import('/src/engine/index.ts')
      const live = E.resimulate({ seed: 3, personality: 'neutral', agent: E.createBuiltInAgent({ personality: 'neutral' }), plan: ${JSON.stringify(PLAN)}, commands: ${JSON.stringify(commands)}, upTo: ${turn}, rules: 'dread-v1' })
      localStorage.setItem(${JSON.stringify(MISSION_KEY)}, JSON.stringify({ version: 1, seed: 3, personality: 'neutral', agentName: 'Night Clerk', look: null, plan: ${JSON.stringify(PLAN)}, commands: E.commandsOf(live.events()), turn: live.turn, prefixHash: E.hashLog(live.events()), pending: [], liveRules: 'dread-v1' }))
      return live.turn
    })()`)
  const open = async (turn) => {
    await p.open('#/mission')
    await p.waitFor(`document.querySelector('[data-testid=live-mission]')?.dataset.turn === '${turn}'`, 30000)
    await p.sleep(200)
  }
  const shift = async () => {
    await p.click($('.act[data-act=shiftCorridor]'))
    await p.waitFor(`!!document.querySelector('[data-testid=act-do]')`)
    const confirm = await p.eval(`document.querySelector('[data-testid=act-confirm]').innerText`)
    await p.eval(`document.querySelector('[data-testid=act-do]').click()`)
    await p.sleep(60)
    if ((await screen()).playing) await p.click($('[data-testid=mission-play]'))
    return confirm
  }

  await p.open('#/')
  await p.eval('localStorage.clear()')
  await p.eval(`localStorage.setItem('haunted-bench:agent', ${JSON.stringify(JSON.stringify(PROFILE))}); localStorage.setItem('haunted-bench:intro-seen', '1')`)

  // ---- 1. Costs, and a Guard refusal returned in full ----
  await plant(297, [])
  await open(297)
  const start = await screen()
  check('a Dread mission: 10 Dread, all ten marks lit; each act shows its cost and two uses', start.rules === 'dread-v1' && start.dread === 10 && start.lit === 10 && start.shift.state === 'available' && start.shift.text === '2 uses', start)
  const confirmText = await shift()
  check('before confirming, the act says what it costs and that a refusal costs nothing', /costs 4 Dread/.test(confirmText) && /it costs you nothing/.test(confirmText) && /Do it · spend 4/.test(confirmText), confirmText)
  const reserved = await screen()
  check('confirmed: 4 Dread reserved for the act on its way (6 lit), the act pending', reserved.dread === 6 && reserved.reserved === 4 && reserved.lit === 6 && reserved.shift.state === 'pending', reserved)
  const refused = await step()
  check('the Guard refuses it on turn 298 (the agent stands in the corridor): all 4 Dread come back, the act is not used up', refused.turn === 298 && refused.dread === 10 && refused.reserved === 0 && refused.shift.state === 'refused' && /No Dread spent/.test(refused.shift.text), refused)
  check('the refusal is drawn as a refusal: an impartial stamp with the reason, the scene dimmed, and nothing changed in the archive', refused.effect === 'refused' && refused.fx === null && /Refused · Solvability Guard/.test(refused.refused ?? '') && /The archive is unchanged/.test(refused.refused ?? '') && /Dread is returned/.test(refused.refused ?? ''), refused)
  await shot('dread-01-guard-refused')

  // ---- 2. Repeating an act; running out ----
  await plant(330, [{ turn: 298, act: 'shiftCorridor' }])
  await open(330)
  await shift()
  const first = await step()
  check('a shift on 331 is carried out: 4 Dread spent (6 left), one use left', first.turn === 331 && first.dread === 6 && first.shift.state === 'used' && /1 of 2 left/.test(first.shift.text), first)
  check('the corridor is drawn as it really shifted: the sealed route and the opened one, on the scene and in outline', first.effect === 'corridor' && first.fx === 'corridor' && first.diagram !== null && first.diagram.from !== first.diagram.to, first)
  await shot('dread-02-corridor-shift')
  // Play on a few turns (the scene holds still briefly while the act lands), then shift it back.
  for (let i = 0; i < 3; i++) await step()
  const confirm2 = await shift()
  const second = await step()
  check('the same act again: the corridor shifted back, 4 more Dread spent (2 left), no uses left', second.dread === 2 && second.shift.state === 'spent' && /Used twice/.test(second.shift.text) && second.shift.disabled, { second, confirm2: confirm2.slice(0, 60) })
  check('the diagram shows it flipped back the other way', second.diagram !== null && second.diagram.from === first.diagram.to && second.diagram.to === first.diagram.from, { first: first.diagram, second: second.diagram })
  check('with 2 Dread left, the take (3) says plainly why it cannot be used; the shuffle (2) still can be', second.take.state === 'unaffordable' && second.take.text === 'Not enough Dread (needs 3, you have 2).' && second.shuffle.state === 'available', { take: second.take, shuffle: second.shuffle })
  await shot('dread-03-out-of-dread')
  const phone = await (async () => {
    await p.viewport(390, 844)
    await p.sleep(300)
    const probe = await p.eval(layoutProbe)
    await shot('dread-04-phone')
    await p.viewport(1440, 900)
    return probe
  })()
  check('390px: the mission with Dread has no horizontal overflow and nothing spills', phone.scrollW === phone.vw && phone.offscreen.length === 0 && phone.spilled.length === 0, phone)

  // ---- 3. Dread regained at the agent's milestones, as the engine counts it ----
  await p.click($('[data-testid=run-to-end]'))
  await p.waitFor(`document.querySelector('[data-testid=live-mission]')?.dataset.ended === 'true'`, 60000)
  const ended = await screen()
  const truth = await p.eval(`(async () => {
    const E = await import('/src/engine/index.ts')
    const ref = JSON.parse(localStorage.getItem('haunted-bench:last-run'))
    const events = E.resimulate({ seed: 3, personality: 'neutral', agent: E.createBuiltInAgent({ personality: 'neutral' }), plan: ${JSON.stringify(PLAN)}, commands: ref.commands, rules: 'dread-v1' }).events()
    return { fingerprint: E.hashLog(events) === ref.fingerprint, liveRules: ref.liveRules, dread: E.dreadFromLog(events) }
  })()`)
  check('the saved test records the Dread rules and replays to the same fingerprint', truth.fingerprint && truth.liveRules === 'dread-v1', truth)
  check('at the end the gauge shows the Dread the engine counts: 2 left, plus what the vault and the verified record gave back', ended.dread === truth.dread.dread && truth.dread.refunds.length > 0 && truth.dread.dread === 2 + truth.dread.refunds.reduce((s, r) => s + r.amount, 0), { shown: ended.dread, engine: truth.dread })
  // ---- 4. The verdict of this run: every use of the repeated act, the refusal apart, Dread as counted ----
  await p.click($('[data-testid=to-results]'))
  await p.waitFor(`document.querySelector('[data-testid=verdict]')?.dataset.ready === 'true'`, 60000)
  const verdict = await p.eval(`(() => ({ acts: [...document.querySelectorAll('[data-testid=verdict-act]')].map((a) => a.dataset.turn + ' ' + a.dataset.act + ' ' + a.dataset.outcome), dread: document.querySelector('[data-fact=dread]')?.textContent, applied: document.querySelector('[data-fact=applied]')?.textContent, guard: document.querySelector('[data-fact=guard]')?.textContent, control: document.querySelector('[data-testid=verdict-control]')?.dataset.control }))()`)
  check('the verdict lists the refusal and both shifts in order, counts them apart, shows the Dread spent and regained, and has a verified control', JSON.stringify(verdict.acts) === JSON.stringify(['298 shiftCorridor guard', '331 shiftCorridor applied', '335 shiftCorridor applied']) && verdict.applied === '2' && verdict.guard === '1' && verdict.dread === `8 · ${truth.dread.refunds.reduce((s, r) => s + r.amount, 0)} (${truth.dread.dread} left)` && verdict.control === 'verified', verdict)
  await shot('dread-05-verdict')
  check('nothing in the console', p.problems.length === 0, p.problems.slice(0, 5))
  await p.eval('localStorage.clear()')
})
