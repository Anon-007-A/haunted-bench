// Browser check for the game experience pass: the night reception, its conversation and the things in the room, the
// dispatch sequence, the archive's arrival, and the return to the reception. See cdp.mjs for how to run it.
//
// It checks, on the real page:
//   - the registrar greets the client on arrival, typing the line out; Continue and the replies lead through the
//     conversation, and a reply that is a link goes where it says (registration);
//   - every thing in the room is a button that opens its own description, and is reached with Tab;
//   - "Deploy the agent" runs the test, then plays the dispatch in three shots (card, lift, title) and opens the
//     recording; Skip (or Escape) opens it at once; a test that cannot start shows no dispatch;
//   - with reduced motion the dialogue is shown whole, the dispatch is still frames, and nothing animates;
//   - the results open on the registrar at the counter, with a way back to the reception;
//   - nothing in the console.
import { $, openPage, runChecks, finishMission } from './cdp.mjs'

const AGENT_KEY = 'haunted-bench:agent'
const PROFILE = { version: 1, name: 'Night Clerk', personality: 'methodical', look: { colour: 'verdigris', symbol: 'diamond' } }
const SEED = 1234567

await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1440, 900)
  const dialogue = () => p.eval(`(() => { const d = document.querySelector('[data-testid=dialogue]'); return d && { node: d.dataset.node, text: d.querySelector('[data-testid=dialogue-text]').textContent, next: !!d.querySelector('[data-testid=dialogue-next]'), choices: [...d.querySelectorAll('.dialogue__choice')].map((c) => c.textContent.trim()) } })()`)
  const choose = (label) => p.eval(`(() => { [...document.querySelectorAll('.dialogue__choice')].find((c) => c.textContent.includes(${JSON.stringify(label)})).click(); return true })()`)

  // ---- Arrival at the reception ----
  await p.open('#/')
  await p.eval('localStorage.clear()')
  await p.open('#/missions')
  await p.open('#/')
  await p.sleep(1200)
  const early = await dialogue()
  check('the registrar greets the client on arrival', early?.node === 'greet', early)
  const first = await dialogue()
  check('the first line finishes: "You’re late." with Continue', first.text === 'You’re late.' && first.next, first)
  await p.click($('[data-testid=dialogue-next]'))
  await p.sleep(2500)
  const replies = await dialogue()
  check('then the second line, and the client’s replies', /archive doesn’t care about time/.test(replies.text) && replies.choices.length === 4 && replies.choices.some((c) => /What is this place/.test(c)), replies)
  await choose('What is this place')
  await p.sleep(200)
  await p.click($('[data-testid=dialogue-text]')) // a click shows the whole line at once
  await p.sleep(100)
  const place = await dialogue()
  check('a reply leads to the registrar’s answer; clicking the text shows it whole', place.node === 'place' && /We test artificial agents/.test(place.text), place)

  // ---- The things in the room ----
  for (const [id, node, words] of [['terminal', 'terminal', /VISITOR RECORD · LOCAL ONLY/], ['lift', 'lift', /DOWN/], ['clock', 'clock', /seventeen minutes past three/], ['notice', 'notice', /night rota/], ['door', 'door', /AUTHORISED OPERATIVES ONLY/], ['file', 'file', /FILE NA-0417/]]) {
    await p.click($(`[data-hotspot=${id}]`))
    await p.sleep(150)
    await p.click($('[data-testid=dialogue-text]'))
    await p.sleep(80)
    const d = await dialogue()
    check(`the ${id} opens its own description`, d?.node === node && words.test(d.text), d)
  }
  // A long line is typed out a few characters at a time (focus outlines on Tab are checked in hq.mjs and typography.mjs).
  await p.click($('[data-hotspot=clock]'))
  await p.sleep(100)
  await p.click($('[data-hotspot=file]'))
  await p.sleep(120)
  const typing = await dialogue()
  check('a line is typed out, not shown at once', typing.node === 'file' && typing.text.length > 0 && typing.text.length < 40, typing.text)
  const buttons = await p.eval(`[...document.querySelectorAll('.lobby__hotspot')].map((b) => b.tagName + ':' + b.type + ':' + b.getAttribute('aria-pressed'))`)
  check('the seven things in the room are buttons (reached with Tab), the open one pressed', buttons.length === 7 && buttons.every((b) => /^BUTTON:button:(true|false)$/.test(b)) && buttons.filter((b) => b.endsWith('true')).length === 1, buttons)

  // ---- Through the conversation to registration ----
  await p.click($('[data-hotspot=registrar]'))
  await p.sleep(1500)
  await choose('I was told you needed an operative')
  await p.sleep(200)
  for (let i = 0; i < 3; i++) {
    await p.click($('[data-testid=dialogue-text]'))
    await p.sleep(80)
    if (await p.eval(`!!document.querySelector('[data-testid=dialogue-next]')`)) await p.click($('[data-testid=dialogue-next]'))
    await p.sleep(80)
  }
  const operative = await dialogue()
  check('after a first visit the registrar says "Still here?"; the operative answer is honest about the built-in agent and your part (the Redactor, live)', operative.node === 'operative' && /you play the Redactor against it, live/.test(operative.text) && /watch the recording/.test(operative.text) && operative.choices.includes('Issue me an operative.'), operative)
  await choose('Issue me an operative')
  await p.sleep(300)
  check('"Issue me an operative." goes to registration', (await p.eval('location.hash')) === '#/register')

  // ---- The dispatch ----
  await p.eval(`localStorage.setItem(${JSON.stringify(AGENT_KEY)}, ${JSON.stringify(JSON.stringify(PROFILE))})`)
  await p.open('#/missions/null-archive')
  await p.eval(`crypto.getRandomValues = (array) => { array[0] = ${SEED}; return array }`)
  await p.click($('[data-testid=begin-test]'))
  const shots = []
  const started = Date.now()
  while (Date.now() - started < 9000) {
    const shot = await p.eval(`document.querySelector('[data-testid=dispatch]')?.dataset.shot ?? location.hash`)
    if (shots[shots.length - 1] !== shot) shots.push(shot)
    if (shot === '#/mission') break
    await p.sleep(100)
  }
  check('"Deploy the agent" plays the dispatch: the card, the lift, the title, then the mission', JSON.stringify(shots.filter((s) => s !== '#/missions/null-archive')) === JSON.stringify(['card', 'lift', 'title', '#/mission']), shots)
  await p.sleep(2200)
  const arrived = await p.eval(`({ mission: !!document.querySelector('[data-testid=live-mission]'), map: !!document.querySelector('[data-testid=recording-map]'), opening: !!document.querySelector('[data-testid=mission-opening]') })`)
  check('the mission opens: the archive in the dark, and the brief that you are the Redactor', arrived.mission && arrived.map && arrived.opening, arrived)

  await p.open('#/missions/null-archive')
  await p.eval(`crypto.getRandomValues = (array) => { array[0] = ${SEED}; return array }`)
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`!!document.querySelector('[data-testid=dispatch]')`, 10000)
  const skipFocused = await p.eval(`document.activeElement?.dataset.testid`)
  await p.click($('[data-testid=dispatch-skip]'))
  await p.sleep(200)
  check('Skip is focused when the dispatch starts, and opens the mission at once', skipFocused === 'dispatch-skip' && (await p.eval('location.hash')) === '#/mission', skipFocused)
  await p.open('#/missions/null-archive')
  await p.eval(`crypto.getRandomValues = (array) => { array[0] = ${SEED}; return array }`)
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`!!document.querySelector('[data-testid=dispatch]')`, 10000)
  await p.press('Escape')
  await p.sleep(200)
  check('Escape skips it too', (await p.eval('location.hash')) === '#/mission')
  await finishMission(p)

  // ---- Back at the reception ----
  await p.open('#/results')
  await p.sleep(400)
  const back = await p.eval(`(() => { const r = document.querySelector('[data-testid=return-to-hq]'); return r && { words: r.querySelector('.return__line').textContent, home: r.querySelector('[data-testid=to-hq]').getAttribute('href') } })()`)
  check('the results open on the registrar at the counter, with a way back to the reception', back && /came back/.test(back.words) && back.home === '#/', back)

  // ---- Reduced motion ----
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  await p.open('#/')
  await p.sleep(150)
  const still = await dialogue()
  const lobbyMoving = await p.eval('document.getAnimations().length')
  check('with reduced motion: the line is shown whole at once, and nothing in the reception animates', still.text === 'You’re late.' && lobbyMoving === 0, { still, lobbyMoving })
  await p.open('#/missions/null-archive')
  await p.eval(`crypto.getRandomValues = (array) => { array[0] = ${SEED}; return array }`)
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`!!document.querySelector('[data-testid=dispatch]') || location.hash === '#/mission' || !!document.querySelector('[data-testid=begin-failure]')`, 10000)
  const reducedState = await p.eval(`({ dispatch: document.querySelector('[data-testid=dispatch]')?.dataset.shot ?? null, hash: location.hash, failure: document.querySelector('[data-testid=begin-failure]')?.textContent ?? null })`)
  check('with reduced motion: "Deploy the agent" still plays the dispatch', reducedState.dispatch === 'card', reducedState)
  await p.sleep(200)
  const dispatchMoving = await p.eval('document.getAnimations().length')
  await p.waitFor(`location.hash === '#/mission'`, 10000)
  check('with reduced motion: the dispatch is still frames (nothing animates) and still opens the mission', dispatchMoving === 0)
  await p.sleep(300)
  check('with reduced motion: nothing on the mission screen animates', (await p.eval('document.getAnimations().length')) === 0)
  await p.send('Emulation.setEmulatedMedia', { features: [] })

  // A second tab last: opening it puts the first one in the background, where the browser pauses its animation frames.
  const q = await openPage()
  await q.viewport(1440, 900)
  await q.open('#/missions/null-archive')
  await q.eval(`localStorage.setItem(${JSON.stringify(AGENT_KEY)}, ${JSON.stringify(JSON.stringify(PROFILE))})`)
  await q.open('#/missions/null-archive')
  await q.eval('Object.defineProperty(window, "crypto", { value: {} }), true')
  await q.click($('[data-testid=begin-test]'))
  await q.waitFor(`!!document.querySelector('[data-testid=begin-failure]')`, 10000)
  check('a test that cannot start shows its reason and no dispatch', !(await q.eval(`!!document.querySelector('[data-testid=dispatch]')`)) && (await q.eval('location.hash')) === '#/missions/null-archive')

  check('nothing in the console', p.problems.length === 0 && q.problems.filter((x) => !/crypto/i.test(x)).length === 0, [...p.problems, ...q.problems])
  await p.eval('localStorage.clear()')
})
