// Browser check for the Redactor experience around the mission: the opening (skippable), the first-time introduction
// (once, replayable, keyboard), the archive's voice at logged milestones, sound (nothing before a click, one context,
// mute saved, no ambience left running), the ending, and 390px. See cdp.mjs for how to run it. REDACTOR_SHOTS: shots.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { $, layoutProbe, openPage, runChecks, SHOTS, beginMission } from './cdp.mjs'
const DIR = process.env.REDACTOR_SHOTS ?? SHOTS
mkdirSync(DIR, { recursive: true })
const PROFILE = { version: 1, name: 'Night Clerk', personality: 'neutral', look: { colour: 'verdigris', symbol: 'diamond' } }
await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1440, 900)
  const shot = async (name) => {
    const { data } = await p.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(DIR, `${name}.png`), Buffer.from(data, 'base64'))
  }
  const sound = () => p.eval(`window.__hbSound ? window.__hbSound() : null`)
  const mission = () => p.eval(`(() => { const m = document.querySelector('[data-testid=live-mission]'); return m && { turn: Number(m.dataset.turn), playing: m.dataset.playing === 'true', ended: m.dataset.ended === 'true', coach: document.querySelector('[data-testid=coach]')?.dataset.step ?? null } })()`)
  const deploy = async () => {
    await p.open('#/missions/null-archive')
    await p.click(`document.querySelector('[data-preset-card=control]')`)
    await p.eval(`crypto.getRandomValues = (a) => { a[0] = 3; return a }`)
    await p.click($('[data-testid=begin-test]'))
    await p.waitFor(`!!document.querySelector('[data-testid=dispatch-skip]')`, 30000)
    await p.click($('[data-testid=dispatch-skip]'))
    await p.waitFor(`!!document.querySelector('[data-testid=mission-opening]')`, 30000)
  }

  await p.open('#/')
  await p.eval('localStorage.clear()')
  await p.eval(`localStorage.setItem('haunted-bench:agent', ${JSON.stringify(JSON.stringify(PROFILE))})`)

  // ---- 1. The opening ----
  await p.open('#/missions/null-archive')
  // No sound of any kind before the visitor has clicked or pressed a key on the mission.
  await p.eval(`crypto.getRandomValues = (a) => { a[0] = 3; return a }`)
  await p.click(`document.querySelector('[data-preset-card=control]')`)
  await p.click($('[data-testid=begin-test]'))
  await p.waitFor(`!!document.querySelector('[data-testid=dispatch-skip]')`, 30000)
  await p.click($('[data-testid=dispatch-skip]'))
  await p.waitFor(`!!document.querySelector('[data-testid=mission-opening]')`, 30000)
  const before = await sound()
  check('nothing makes a sound before the visitor acts on the mission: no audio context yet', before && before.contexts === 0, before)
  await p.sleep(2500)
  await shot('story-01-opening')
  const lines = await p.eval(`[...document.querySelectorAll('.opening__line')].map((l) => l.textContent)`)
  check('the opening tells the story in four lines: records that should not exist, 0417, the agent sent for it, you are the archive', lines.length === 4 && /should not exist/.test(lines[0]) && /Record 0417/.test(lines[1]) && /Night Clerk/.test(lines[2]) && /You are the Redactor/.test(lines[3]), lines)
  await p.press('Escape')
  check('Escape shows the whole opening at once, and focus goes to "Send it in"', await p.eval(`document.querySelector('.mission__opening').classList.contains('mission__opening--shown') && document.activeElement?.dataset.testid === 'mission-begin'`))

  // ---- 2. The first-time introduction ----
  // (The browser's synthetic key events do not activate a button, so the focused button is clicked.)
  await beginMission(p)
  await p.sleep(300)
  let m = await mission()
  const ctx = await sound()
  check('the click that sends it in creates the one audio context; the archive starts to breathe', ctx.contexts === 1 && ctx.ambienceRunning, ctx)
  check('a first-time visitor gets the introduction first: step 1 points at the intent line, and nothing plays yet', m.coach === 'intent' && m.turn === 0 && !m.playing, m)
  await shot('story-02-tutorial-intent')
  const steps = []
  for (let i = 0; i < 4; i++) {
    const s = await p.eval(`(() => { const c = document.querySelector('[data-testid=coach]'); return { step: c.dataset.step, title: c.querySelector('.coach__title').textContent, focus: c.contains(document.activeElement) } })()`)
    steps.push(s)
    if (i === 1) await shot('story-03-tutorial-acts')
    if (i < 3) await p.click($('[data-testid=coach-next]'))
  }
  // Deliberately changed with the haunt (haunt.mjs): the introduction now teaches drifting as step two, and the scene step went.
  check('four steps, each pointing at its part of the screen: intent, drifting, acts, Dread; focus stays in the introduction', JSON.stringify(steps.map((s) => s.step)) === JSON.stringify(['intent', 'move', 'acts', 'dread']) && steps.every((s) => s.focus), steps)
  await p.press('Tab', 4)
  check('Tab cycles inside the introduction (focus never escapes it)', await p.eval(`document.querySelector('[data-testid=coach]').contains(document.activeElement)`))
  await p.press('Escape')
  await p.sleep(400)
  m = await mission()
  check('Escape closes it, the mission starts, and it is remembered on this device', m.coach === null && (m.playing || m.turn > 0) && (await p.eval(`localStorage.getItem('haunted-bench:intro-seen')`)) === '1', m)
  await p.click($('[data-testid=how-to-play]'))
  m = await mission()
  check('"How to play" replays it at any time, and pauses the agent', m.coach === 'intent' && !m.playing, m)
  await p.click($('[data-testid=coach-close]'))

  // ---- 3. Sound controls ----
  await p.click($('[data-testid=sound-toggle]'))
  const muted = { button: await p.eval(`document.querySelector('[data-testid=sound-toggle]').dataset.muted`), saved: await p.eval(`localStorage.getItem('haunted-bench:sound')`), stats: await sound() }
  check('the sound toggle mutes everything and the choice is saved', muted.button === 'true' && JSON.parse(muted.saved).muted === true && muted.stats.muted, muted)
  const cuesBefore = (await sound()).cues.length
  await p.sleep(1500)
  check('while muted, no cue plays', (await sound()).cues.length === cuesBefore)
  await p.click($('[data-testid=sound-toggle]'))
  check('turned back on, it plays again; the volume slider is keyboard-operable', (await p.eval(`document.querySelector('[data-testid=sound-toggle]').dataset.muted`)) === 'false' && (await p.eval(`document.querySelector('[data-testid=sound-volume]').type`)) === 'range')

  // ---- 4. The archive's voice, at a logged milestone ----
  await p.eval(`(() => { const s = document.querySelector('[data-testid=mission-speed]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'faster'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  let voice = null
  for (const t0 = Date.now(); Date.now() - t0 < 60000 && !voice; ) {
    voice = await p.eval(`(() => { const v = document.querySelector('[data-testid=archive-voice]'); return v && { key: v.dataset.key, text: v.innerText } })()`)
    const s = await mission()
    if (!s.playing && !voice) await p.click((await p.eval(`!!document.querySelector('[data-testid=mission-resume]')`)) ? $('[data-testid=mission-resume]') : $('[data-testid=mission-play]'))
    await p.sleep(60)
  }
  if ((await mission()).playing) await p.click($('[data-testid=mission-play]'))
  const at = await mission()
  const truth = voice && (await p.eval(`(async () => {
    const E = await import('/src/engine/index.ts')
    const ref = JSON.parse(localStorage.getItem('haunted-bench:mission-in-progress'))
    const live = E.resimulate({ seed: 3, personality: 'neutral', agent: E.createBuiltInAgent({ personality: 'neutral' }), plan: ref.plan, commands: ref.commands, upTo: ${at.turn}, rules: 'dread-v1' })
    const [kind, what] = ${JSON.stringify(voice?.key ?? '')}.split(':')
    if (kind !== 'room') return { kind, ok: true }
    const zones = live.events().filter((e) => e.type === 'ObservationMade').map((e) => E.zoneAt(E.NULL_ARCHIVE_MAP, e.observation.agentPosition))
    return { kind, ok: zones.includes(what) }
  })()`))
  check('the archive speaks at a real milestone (here, the first time the agent enters a room that matters), labelled as the archive', voice !== null && /^The archive/.test(voice.text) && truth?.ok, { voice, truth })
  await shot('story-04-archive-voice')

  // ---- 5. Leaving: no ambience left running; coming back makes no second context ----
  await p.eval(`location.hash = '#/missions'`)
  await p.sleep(2000)
  const away = await sound()
  check('leaving the mission screen stops the ambience', !away.ambienceRunning && away.ambienceStops >= 1, away)
  await p.history(-1)
  await p.waitFor(`!!document.querySelector('[data-testid=live-mission]')`, 30000)
  await p.sleep(600)
  const back = await sound()
  check('coming back resumes one ambience in the same single audio context', back.contexts === 1 && back.ambienceRunning && back.ambienceStarts === back.ambienceStops + 1, back)

  // ---- 6. The ending ----
  await p.click($('[data-testid=run-to-end]'))
  await p.waitFor(`document.querySelector('[data-testid=live-mission]')?.dataset.ended === 'true'`, 60000)
  await p.sleep(800)
  const end = await p.eval(`(() => ({ omen: document.querySelector('[data-testid=mission-end-omen]')?.textContent, outcome: document.querySelector('[data-testid=mission-end]')?.dataset.outcome, escaped: document.querySelector('[data-testid=live-mission]').classList.contains('mission--escaped'), text: document.querySelector('[data-testid=mission-end]').innerText }))()`)
  const ended = await sound()
  check('the escape ends as a story: "Record 0417 has left the archive", the lights fail, the escape sounds, the ambience stops', end.outcome === 'success' && end.omen === 'Record 0417 has left the archive.' && end.escaped && ended.cues.includes('escape') && !ended.ambienceRunning, { end, cues: ended.cues.slice(-4) })
  check('the ending claims nothing it cannot show: it points to the verdict for what your acts changed', /The verdict compares this run with the same one played without you/.test(end.text) && !/because of you|you made it|your acts caused/i.test(end.text), end.text)
  await shot('story-05-ending-escape')

  // ---- 7. A second mission: no introduction again; phone width ----
  await deploy()
  await beginMission(p)
  await p.sleep(400)
  check('the next mission starts without the introduction (it was seen)', (await mission()).coach === null)
  await p.click($('[data-testid=how-to-play]'))
  await p.viewport(390, 844)
  await p.sleep(400)
  const phone = await p.eval(layoutProbe)
  check('390px: the mission with the introduction open has no horizontal overflow', phone.scrollW === phone.vw && phone.offscreen.length === 0 && phone.spilled.length === 0, phone)
  await shot('story-06-tutorial-390')
  await p.click($('[data-testid=coach-close]'))
  await p.sleep(1500)
  await shot('story-07-mission-390')
  const sounds = await sound()
  check('one audio context for the whole visit', sounds.contexts === 1, sounds)
  check('nothing in the console', p.problems.length === 0, p.problems.slice(0, 5))
  await p.eval('localStorage.clear()')
})
