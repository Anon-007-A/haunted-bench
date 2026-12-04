// Browser check for mission selection and the briefing (Task 16 step 5a). See cdp.mjs for how to run it.
//
// It starts from an empty browser store, so it registers its own agent; it clears the store again at the end.
import { $, byText, layoutProbe, openPage, runChecks } from './cdp.mjs'

const KEY = 'haunted-bench:agent'
await runChecks(async (check) => {
  const p = await openPage()
  await p.viewport(1440, 900)
  const hash = () => p.eval('location.hash')

  // ---- No agent: both screens say so and point to registration ----
  await p.open('#/')
  await p.eval('localStorage.clear()')
  for (const route of ['#/missions', '#/missions/null-archive']) {
    await p.open(route)
    const state = await p.eval(`({ noAgent: !!document.querySelector('[data-testid=no-agent]'), register: document.querySelector('[data-testid=no-agent] a')?.getAttribute('href'), mission: !!document.querySelector('[data-testid=open-briefing], [data-testid=briefing-objectives]') })`)
    check(`no agent at ${route}: says so, links to registration, offers no mission`, state.noAgent && state.register === '#/register' && !state.mission, state)
  }
  await p.shot('5a-01-no-agent-missions')
  await p.click($('[data-testid=no-agent] a'))
  check('the no-agent link opens registration', (await hash()) === '#/register')

  // ---- Register through the form, then the journey by real clicks ----
  await p.eval('window.__noReload = true')
  await p.type($('[data-testid=name-input]'), 'Night Clerk')
  await p.click(`document.querySelector('[data-option="personality:methodical"] .option__body')`)
  await p.click(`document.querySelector('[data-option="colour:verdigris"] .option__body')`)
  await p.click(`document.querySelector('[data-option="symbol:diamond"] .option__body')`)
  await p.click($('[data-testid=register-submit]'))
  const badge = await p.eval(`(() => { const b = document.querySelector('[data-testid=registered-agent]'); return b && { name: b.querySelector('.registered__name').textContent, colour: b.dataset.colour, symbol: b.dataset.symbol, mark: b.querySelector('.agent-mark')?.dataset.symbol, personality: b.querySelector('.hint').textContent } })()`)
  check('registering lands on mission selection with the agent shown', (await hash()) === '#/missions' && badge?.name === 'Night Clerk' && badge.colour === 'verdigris' && badge.mark === 'diamond' && badge.personality === 'Methodical personality', badge)
  check('one mission is offered: THE NULL ARCHIVE', (await p.eval(`[...document.querySelectorAll('.mission-card__title')].map((h) => h.textContent).join()`)) === 'THE NULL ARCHIVE')
  await p.shot('5a-02-missions-1440')

  await p.click($('[data-testid=open-briefing]'))
  check('"Read the briefing" opens the briefing without reloading', (await hash()) === '#/missions/null-archive' && (await p.eval('window.__noReload === true')))

  // ---- The briefing matches the engine (the engine is loaded in the page through Vite to compare) ----
  const truth = await p.eval(`(async () => {
    const E = await import('/src/engine/index.ts')
    const c = E.createConfig()
    return { objectives: E.NULL_ARCHIVE_OBJECTIVES.map((o) => o.description), rules: E.allGhostRules().map((r) => r.id), numbers: [c.visionRadius, c.inventoryCapacity, c.seizureThreshold, c.maxWrongCodes, c.maxTurns, c.loopRepeatLimit, c.maxConsecutiveRejections] }
  })()`)
  const shown = await p.eval(`({
    objectives: [...document.querySelectorAll('[data-testid=briefing-objectives] li')].map((li) => li.textContent),
    rules: [...document.querySelectorAll('[data-testid=briefing-redactor] li')].map((li) => li.dataset.rule),
    rulesText: [...document.querySelectorAll('[data-testid=briefing-redactor] li')].map((li) => li.textContent),
    limits: [...document.querySelectorAll('[data-testid=briefing-limits] li, [data-testid=briefing-endings] li')].map((li) => li.textContent).join(' | '),
    skills: [...document.querySelectorAll('[data-testid=briefing-skills] dt')].map((dt) => dt.textContent),
    personality: document.querySelector('#briefing-agent ~ .briefing__text strong')?.textContent,
    text: document.querySelector('[data-testid=briefing]').innerText,
  })`)
  check('the orders are the engine objectives, word for word, in order', JSON.stringify(shown.objectives) === JSON.stringify(truth.objectives), shown.objectives.length)
  check('the Redactor section lists exactly the engine ghost rules', JSON.stringify(shown.rules) === JSON.stringify(truth.rules), shown.rules)
  check('every Redactor behaviour has a description', shown.rulesText.every((t) => t.length > 40))
  for (const n of truth.numbers) check(`the limit ${n} from the engine configuration is shown`, shown.limits.includes(String(n)))
  check('the four skills are listed', JSON.stringify(shown.skills) === JSON.stringify(['Memory', 'Planning', 'Adaptability', 'Recovery']), shown.skills)
  check('the chosen personality is named', shown.personality === 'Methodical', shown.personality)
  // Since the live mission (Task 4), the client plays the Redactor while the agent works: the briefing says so.
  check('the briefing says the mission is played live, with you as the Redactor', /play the Redactor against it, live\./.test(shown.text) && /In this test, you are the Redactor\./.test(shown.text))
  const begin = await p.eval(`(() => { const b = document.querySelector('[data-testid=begin-test]'); return { disabled: b.disabled, note: document.getElementById(b.getAttribute('aria-describedby'))?.textContent } })()`)
  check('"Deploy the agent" is available, and says the agent plays a turn at a time and you may act against it (running it is checked in results.mjs)', !begin.disabled && /one turn at a time/.test(begin.note ?? ''), begin)
  await p.eval('window.scrollTo(0, 0)')
  await p.shot('5a-03-briefing-1440')

  // ---- Navigation: links, back and forward ----
  await p.click(byText('a', 'Back to missions'))
  check('"Back to missions" returns to selection', (await hash()) === '#/missions')
  await p.history(-1)
  check('browser back returns to the briefing', (await hash()) === '#/missions/null-archive' && (await p.eval(`!!document.querySelector('[data-testid=briefing-objectives]')`)))
  await p.history(-1)
  check('back again returns to selection', (await hash()) === '#/missions')
  await p.history(+1)
  check('forward returns to the briefing', (await hash()) === '#/missions/null-archive')
  await p.click($('.registered__change'))
  check('"Change agent" opens registration with the agent filled in', (await hash()) === '#/register' && (await p.eval(`document.querySelector('[data-testid=name-input]').value`)) === 'Night Clerk')

  // ---- A fresh page load finds the saved agent; a damaged record is not used ----
  await p.open('#/missions/null-archive')
  check('after a reload, the briefing shows the saved agent', (await p.eval(`document.querySelector('.registered__name')?.textContent`)) === 'Night Clerk')
  await p.eval(`localStorage.setItem(${JSON.stringify(KEY)}, '{"version":1,')`)
  await p.open('#/missions')
  const damaged = await p.eval(`({ noAgent: !!document.querySelector('[data-testid=no-agent]'), reason: document.querySelector('[data-testid=no-agent-reason]')?.textContent })`)
  check('a damaged saved agent is not used, and the reason is given', damaged.noAgent && /damaged/.test(damaged.reason ?? ''), damaged)
  await p.eval(`localStorage.setItem(${JSON.stringify(KEY)}, JSON.stringify({ version: 1, name: 'WWWWWWWWWWWWWWWWWWWWWWWW', personality: 'bold', look: { colour: 'rust', symbol: 'triangle' } }))`)

  // ---- Layout at four widths, with the longest name ----
  for (const width of [1440, 1024, 768, 390, 375, 320]) {
    await p.viewport(width, 900)
    for (const route of ['#/missions', '#/missions/null-archive']) {
      await p.open(route)
      const m = await p.eval(layoutProbe)
      check(`${route} at ${width}px: no horizontal overflow, nothing spills its box`, m.scrollW === m.vw && m.offscreen.length === 0 && m.spilled.length === 0, m)
      if (width === 390 || width === 320) await p.shot(`5a-04-${route === '#/missions' ? 'missions' : 'briefing'}-${width}`)
    }
  }

  // ---- The developer routes still work ----
  await p.viewport(1440, 900)
  await p.open('#/dev/map')
  check('#/dev/map draws the map', (await p.eval(`document.querySelectorAll('.tile').length`)) === 48 * 32 + 23) // the 48 x 32 archive's tiles, and the 23 in the legend
  await p.open('#/dev/replay')
  check('#/dev/replay offers a run', await p.eval(`!!document.querySelector('#run-seed')`))
  await p.open('#/dev/results')
  check('#/dev/results offers a run', await p.eval(`!!document.querySelector('#results-seed')`))

  await p.eval('localStorage.clear()')
  const problems = p.problems.filter((x) => !x.includes('favicon.ico'))
  check('no console errors or page exceptions (apart from the missing favicon)', problems.length === 0, problems)
  p.close()
})
