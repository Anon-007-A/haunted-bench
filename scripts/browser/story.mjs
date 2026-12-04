// Browser check for the story layer: chapter banners, and the vault and stairs cutscenes at logged objectives.
// Deploys through the real journey (seed 3, neutral agent, "Only your acts"), plays at the fastest speed without acting.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { $, openPage, runChecks, SHOTS, beginMission } from './cdp.mjs'
const DIR = process.env.HAUNT_SHOTS ?? SHOTS
mkdirSync(DIR, { recursive: true })
const PROFILE = { version: 1, name: 'Night Clerk', personality: 'neutral', look: { colour: 'verdigris', symbol: 'diamond' } }
await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1440, 900)
  const shot = async (name) => {
    const { data } = await p.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(DIR, `${name}.png`), Buffer.from(data, 'base64'))
  }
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
  await beginMission(p)
  await p.click($('[data-testid=coach-close]'))
  await p.eval(`(() => { const s = document.querySelector('[data-testid=mission-speed]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'faster'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  const seen = new Set()
  const scenes = []
  for (const t0 = Date.now(); Date.now() - t0 < 120000; ) {
    const s = await p.eval(`(() => { const m = document.querySelector('[data-testid=live-mission]'); return { turn: Number(m.dataset.turn), playing: m.dataset.playing, ended: m.dataset.ended, scene: document.querySelector('[data-testid=cutscene]')?.dataset.scene ?? null, chapter: document.querySelector('[data-testid=chapter]')?.dataset.chapter ?? null } })()`)
    if (s.chapter) seen.add(s.chapter)
    if (s.scene) {
      scenes.push({ scene: s.scene, turn: s.turn, playing: s.playing })
      if (s.scene === 'vault') {
        await p.sleep(2200)
        await shot('story-vault')
        await p.viewport(390, 844)
        await p.sleep(300)
        await shot('story-vault-phone')
        const o = await p.eval(`(() => { const c = document.querySelector('[data-testid=cutscene]').getBoundingClientRect(); return { scrollW: document.documentElement.scrollWidth, vw: innerWidth, inside: c.left >= 0 && c.right <= innerWidth } })()`)
        check('390px: the cutscene fits and the page does not scroll sideways', o.scrollW === o.vw && o.inside, o)
        await p.viewport(1440, 900)
      }
      await p.click($('[data-testid=cutscene-skip]'))
      await p.sleep(200)
      continue
    }
    if (s.ended === 'true') break
    await p.sleep(60)
  }
  check('the vault and stairs cutscenes each play once, in that order, with the mission paused', JSON.stringify(scenes.map((s) => s.scene)) === JSON.stringify(['vault', 'stairs']) && scenes.every((s) => s.playing === 'false'), scenes)
  check('chapter banners appeared as places were reached', seen.size >= 3 && seen.has('stacks'), [...seen])
  await shot('story-end')
})
