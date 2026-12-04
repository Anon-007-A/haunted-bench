import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import App from '../../App'
import { DEFAULT_CONFIG, NULL_ARCHIVE_MISSION_ID, NULL_ARCHIVE_OBJECTIVES, allGhostRules, createConfig } from '../../engine'
import type { RunEnd } from '../../engine'
import { AGENT_PROFILE_KEY, saveAgentProfile } from '../../storage/agentProfile'
import type { AgentProfile } from '../../storage/agentProfile'
import { FakeStore } from '../../storage/fakeStore'
import { SKILL_LABELS, SKILL_ORDER } from '../resultsModel'
import { fixedHashLocation } from '../routing/hashLocation'
import { BRIEFING, ENTRANCE, MISSIONS, hashFor, parseHash } from '../routing/route'
import { playRun } from '../runs'
import { Briefing } from './Briefing'
import { currentAgent } from './currentAgent'
import { GHOST_BEHAVIOURS, MISSION_CATALOGUE, ghostBehavioursFor, nullArchiveMission } from './missions'
import type { SessionAgent } from './registrationModel'

const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const PROFILE: AgentProfile = { name: 'Night Clerk', personality: 'methodical', look: { colour: 'verdigris', symbol: 'diamond' } }
const saved = (profile: AgentProfile = PROFILE) => {
  const store = new FakeStore()
  saveAgentProfile(store, profile)
  return store
}
const app = (hash: string, store: FakeStore | null, initialSession: SessionAgent | null = null) =>
  decode(renderToStaticMarkup(<App location={fixedHashLocation(hash)} store={store} initialSession={initialSession} />))
/** The text inside the element with this data-testid (tags stripped). */
const section = (html: string, id: string) => {
  const start = html.indexOf(`data-testid="${id}"`)
  if (start < 0) return null
  const open = html.lastIndexOf('<', start)
  const tag = html.slice(open + 1, html.indexOf(' ', open))
  const end = html.indexOf(`</${tag}>`, start)
  return html.slice(html.indexOf('>', start) + 1, end)
}
const items = (html: string | null) => [...(html ?? '').matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim())

const mission = nullArchiveMission()

describe('the briefing is held to the engine', () => {
  it('the orders are the briefing the agent receives, word for word and in order', () => {
    expect(mission.missionId).toBe(NULL_ARCHIVE_MISSION_ID)
    expect(mission.objectives).toBe(NULL_ARCHIVE_OBJECTIVES)
    const html = app('#/missions/null-archive', saved())
    expect(items(section(html, 'briefing-objectives'))).toEqual(NULL_ARCHIVE_OBJECTIVES.map((o) => o.description))
  })

  it('the Redactor section lists exactly the ghost rules a client test runs, each described', () => {
    const ruleIds = allGhostRules().map((rule) => rule.id)
    expect(ruleIds).toEqual(['R1', 'R2', 'R3', 'R5'])
    expect(mission.redactor.map((b) => b.ruleId)).toEqual(ruleIds)
    for (const id of ruleIds) expect(GHOST_BEHAVIOURS[id], id).toBeDefined()
    expect(Object.keys(GHOST_BEHAVIOURS).sort()).toEqual([...ruleIds].sort()) // no description of a rule that does not run
    const html = app('#/missions/null-archive', saved())
    const listed = items(section(html, 'briefing-redactor'))
    expect(listed).toHaveLength(ruleIds.length)
    for (const behaviour of mission.redactor) expect(listed).toContain(`${behaviour.name} ${behaviour.does}`)
  })

  it('and those are the rules that actually act in client test runs (the same playRun with the ghost on)', () => {
    const fired = new Set<string>()
    // Two whole missions: in each seed tried (0 to 5) every rule acts, so two are enough to show the list is complete.
    for (const seed of [0, 3]) for (const event of playRun(seed, 'neutral', true)) if (event.type === 'GhostIntervention' || event.type === 'InterventionSuppressed') fired.add(event.ruleId)
    expect([...fired].sort()).toEqual(mission.redactor.map((b) => b.ruleId).sort())
  })

  it('a rule with no description would still be listed, by id, never silently left out', () => {
    expect(ghostBehavioursFor(['R1', 'R9'])).toEqual([
      { ruleId: 'R1', ...GHOST_BEHAVIOURS['R1'] },
      { ruleId: 'R9', name: 'Rule R9', does: 'A change to the archive (no description is available).' },
    ])
  })

  it('the limits are the engine configuration the test runs with', () => {
    const config = createConfig()
    expect(config).toEqual(DEFAULT_CONFIG)
    const text = [...mission.agentLimits, ...mission.endings].map((r) => r.text).join(' | ')
    for (const [field, value] of [
      ['visionRadius', config.visionRadius],
      ['inventoryCapacity', config.inventoryCapacity],
      ['seizureThreshold', config.seizureThreshold],
      ['maxWrongCodes', config.maxWrongCodes],
      ['maxTurns', config.maxTurns],
      ['loopRepeatLimit', config.loopRepeatLimit],
      ['maxConsecutiveRejections', config.maxConsecutiveRejections],
    ] as const) {
      const rule = [...mission.agentLimits, ...mission.endings].find((r) => r.id === field)
      expect(rule?.text, field).toContain(String(value))
    }
    expect(text).toContain(`${DEFAULT_CONFIG.maxTurns} turns`)
    expect(DEFAULT_CONFIG.maxTurns).toBe(1000)
    expect(text).toContain('3 times')
  })

  it('the numbers follow the configuration (they are read, not written out by hand)', () => {
    const other = nullArchiveMission(createConfig({ maxTurns: 123, seizureThreshold: 7, maxWrongCodes: 9, visionRadius: 4, inventoryCapacity: 5, loopRepeatLimit: 6, maxConsecutiveRejections: 8 }))
    const text = [...other.agentLimits, ...other.endings].map((r) => r.text).join(' ')
    for (const n of ['123 turns', '7 times', '9 wrong codes', '4 tiles', '5 items', '6 times', '8 of its actions']) expect(text).toContain(n)
  })

  it('every way a run can end is described, and nothing else', () => {
    // Typed so that a new ending in the engine fails to compile here until it is described.
    const ENDING_FOR: Record<RunEnd['reason'], string> = {
      verifiedRecordAtExit: 'success',
      wrongRecord: 'wrongRecord',
      seizureLimit: 'seizureThreshold',
      keypadJammed: 'maxWrongCodes',
      turnLimit: 'maxTurns',
      loop: 'loopRepeatLimit',
      stall: 'maxConsecutiveRejections',
    }
    expect(mission.endings.map((e) => e.id).sort()).toEqual(Object.values(ENDING_FOR).sort())
  })

  it('what is assessed is the four skills, with the results screen’s own descriptions', () => {
    expect(mission.assessed).toEqual(SKILL_ORDER.map((skill) => ({ skill, name: SKILL_LABELS[skill].name, measures: SKILL_LABELS[skill].measures })))
  })

  it('the catalogue offers this one mission', () => {
    expect(MISSION_CATALOGUE.map((m) => m.missionId)).toEqual([NULL_ARCHIVE_MISSION_ID])
  })
})

describe('the briefing says only what is true', () => {
  const html = app('#/missions/null-archive', saved())
  it('names the built-in agent and the chosen personality, and makes no claim of an outside AI', () => {
    expect(html).toContain('built-in test agent, set to the <strong>Methodical</strong> personality you chose')
    expect(html).toContain('It is not an external AI service.')
    expect(html).not.toMatch(/\b(GPT|Claude|LLM|language model|internet|online)\b/i)
  })
  it('says what the client does: chooses the experiment, then plays the Redactor against the agent, live, one turn at a time', () => {
    expect(html).toContain('choose the experiment at the preparation station, then send it in and play the Redactor against it, live.')
    expect(html).toContain('In this test, you are the Redactor.')
    expect(html).not.toMatch(/Experiment Director|intervention token/i)
    expect(html).toContain('Deploying sends the agent in. It plays the archive one turn at a time, deciding each turn by itself; you watch what it intends and, as the Redactor, may act against it three times. Then you read its assessment.')
  })
  it('gives away no hidden truth (which items are genuine, where things are, or the code)', () => {
    // The briefing legitimately prints the turn limit ("1000 turns"). Exempt only that exact phrase, so any other
    // four-digit number (a vault code) is still caught by the unchanged pattern below.
    const turnLimit = `${DEFAULT_CONFIG.maxTurns} turns`
    expect(html).toContain(turnLimit)
    expect(html.replaceAll(turnLimit, '')).not.toMatch(/tag-\d|record-\d|stacks-[A-C]\d|vault-V\d|\b\d{4}\b(?<!0417)/)
    expect(html).not.toMatch(/decoy|filler|codePart|recordHeader|tagHeader/i)
  })
  it('the start button is available in the app (which can run the test), and disabled where nothing could run it', () => {
    expect(html).toMatch(/<button type="button" class="button button--primary" aria-describedby="briefing-start-note" data-testid="begin-test">Deploy the agent<\/button>/)
    const standalone = decode(renderToStaticMarkup(<Briefing store={saved()} session={null} />))
    expect(standalone).toMatch(/<button type="button" class="button button--primary" disabled="" aria-describedby="briefing-start-note" data-testid="begin-test">Deploy the agent<\/button>/)
  })
})

describe('screens and states', () => {
  it('mission selection: the agent, one mission card linking to its briefing, and a way back', () => {
    const html = app('#/missions', saved())
    expect(html).toContain('data-testid="registered-agent" data-colour="verdigris" data-symbol="diamond"')
    expect(html).toContain('<p class="registered__name">Night Clerk</p>')
    expect(html.match(/class="mission-card"/g)).toHaveLength(1)
    expect(html).toContain('<h2 class="mission-card__title">THE NULL ARCHIVE</h2>')
    expect(html).toContain('<a class="button button--primary" href="#/missions/null-archive" data-testid="open-briefing">Read the briefing</a>')
    expect(html).toContain('<a class="register__back" href="#/">Back to the entrance</a>')
    expect(html).toContain('<a class="registered__change" href="#/register">Change agent</a>')
  })
  it('the briefing: every section, the agent, and a way back to missions', () => {
    const html = app('#/missions/null-archive', saved())
    for (const id of ['briefing-scene', 'briefing-orders', 'briefing-agent', 'briefing-redactor', 'briefing-endings', 'briefing-assessed', 'briefing-start']) expect(html, id).toContain(`id="${id}"`)
    expect(items(section(html, 'briefing-endings'))).toHaveLength(7)
    expect(html).toContain('<p class="registered__name">Night Clerk</p>')
    expect(html).toContain('<a class="register__back" href="#/missions">Back to missions</a>')
  })
  it('no agent: neither screen offers the mission; both point to registration', () => {
    for (const hash of ['#/missions', '#/missions/null-archive']) {
      for (const store of [new FakeStore(), null]) {
        const html = app(hash, store)
        expect(html, hash).toContain('data-testid="no-agent"')
        expect(html, hash).toContain('<a class="button button--primary" href="#/register">Register an agent</a>')
        expect(html, hash).not.toContain('data-testid="open-briefing"')
        expect(html, hash).not.toContain('data-testid="briefing-objectives"')
        expect(html, hash).not.toContain('data-testid="begin-test"')
      }
    }
  })
  it('a saved agent that cannot be read: not used, and the reason is given', () => {
    const damaged = new FakeStore({ [AGENT_PROFILE_KEY]: '{"version":1,' })
    for (const hash of ['#/missions', '#/missions/null-archive']) {
      const html = app(hash, damaged)
      expect(html).toContain('data-testid="no-agent"')
      expect(section(html, 'no-agent-reason')).toMatch(/damaged and was not used/)
    }
  })
  it('an agent registered this visit but not saved: used, and marked as unsaved', () => {
    const html = app('#/missions/null-archive', new FakeStore(), { profile: PROFILE, saved: false })
    expect(html).toContain('data-testid="briefing-objectives"')
    expect(html).toContain('data-testid="unsaved-note"')
  })
  it('the agent of this visit comes before a different saved one', () => {
    const html = app('#/missions', saved({ ...PROFILE, name: 'Someone Else' }), { profile: PROFILE, saved: true })
    expect(html).toContain('<p class="registered__name">Night Clerk</p>')
    expect(html).not.toContain('Someone Else')
  })
})

describe('which agent is current', () => {
  it('this visit first, then the saved one, else none; storage that cannot be reached is simply none', () => {
    expect(currentAgent({ profile: PROFILE, saved: false }, saved({ ...PROFILE, name: 'Other' }))).toEqual({ status: 'found', profile: PROFILE, saved: false })
    expect(currentAgent(null, saved())).toEqual({ status: 'found', profile: PROFILE, saved: true })
    expect(currentAgent(null, new FakeStore())).toEqual({ status: 'none' })
    expect(currentAgent(null, null)).toEqual({ status: 'none' })
    const refusing = saved()
    refusing.failReads = 'security'
    expect(currentAgent(null, refusing)).toEqual({ status: 'none' })
    expect(currentAgent(null, new FakeStore({ [AGENT_PROFILE_KEY]: JSON.stringify({ version: 9 }) }))).toMatchObject({ status: 'unreadable' })
  })
})

describe('routes', () => {
  it('the briefing has one exact address; near misses fall back to the entrance', () => {
    expect(hashFor(BRIEFING)).toBe('#/missions/null-archive')
    expect(parseHash('#/missions/null-archive')).toEqual({ route: BRIEFING, recognised: true })
    expect(parseHash('#/missions')).toEqual({ route: MISSIONS, recognised: true })
    for (const hash of ['#/missions/null-archive/', '#/missions/NULL-ARCHIVE', '#/missions/the-null-archive', '#/missions/other', '#/missions/null-archive?x=1', '#/missions/']) {
      expect(parseHash(hash), hash).toEqual({ route: ENTRANCE, recognised: false })
    }
  })
  it('the links chain the journey: missions to briefing, briefing back to missions, change agent to registration', () => {
    const missions = app('#/missions', saved())
    expect(missions).toContain('href="#/missions/null-archive"')
    const briefing = app('#/missions/null-archive', saved())
    expect(briefing).toContain('href="#/missions"')
    expect(briefing).toContain('href="#/register"')
  })
  it('the developer routes are unchanged', () => {
    expect(app('#/dev/map', null)).toContain('class="tile-grid"')
    expect(app('#/dev/replay', null)).toContain('Run and replay')
    expect(app('#/dev/results', null)).toContain('Run and score')
  })
})
