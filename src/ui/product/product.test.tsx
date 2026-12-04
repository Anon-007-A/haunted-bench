import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import App from '../../App'
import { PERSONALITY_IDS } from '../../engine'
import { AGENT_COLOURS, AGENT_PROFILE_KEY, AGENT_SYMBOLS, loadAgentProfile, parseAgentProfile, saveAgentProfile } from '../../storage/agentProfile'
import type { AgentProfile } from '../../storage/agentProfile'
import { FakeStore } from '../../storage/fakeStore'
import { fixedHashLocation } from '../routing/hashLocation'
import { AgentMark, AgentPreview } from './AgentPreview'
import { Entrance } from './Entrance'
import { Registration } from './Registration'
import { PERSONALITY_INFO } from './personalityInfo'
import { EMPTY_FORM, checkForm, nameLength, startingForm, submitRegistration } from './registrationModel'
import type { RegistrationForm, SessionAgent } from './registrationModel'

const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const PROFILE: AgentProfile = { name: 'Night Clerk', personality: 'methodical', look: { colour: 'verdigris', symbol: 'diamond' } }
const FORM: RegistrationForm = { name: 'Night Clerk', personality: 'methodical', colour: 'verdigris', symbol: 'diamond' }
const withProfile = (profile: AgentProfile = PROFILE) => {
  const store = new FakeStore()
  saveAgentProfile(store, profile)
  return store
}
const registration = (store: FakeStore | null, session: SessionAgent | null = null) => decode(renderToStaticMarkup(<Registration store={store} session={session} onRegistered={() => {}} />))
const app = (hash: string, store: FakeStore | null = new FakeStore(), initialSession: SessionAgent | null = null) =>
  decode(renderToStaticMarkup(<App location={fixedHashLocation(hash)} store={store} initialSession={initialSession} />))
/** The <input> inside the option labelled `option` (for example "personality:bold"). */
const optionInput = (html: string, option: string) => html.match(new RegExp(`data-option="${option}"[^>]*>\\s*<input[^>]*>`))?.[0] ?? ''
const isChecked = (html: string, option: string) => optionInput(html, option).includes('checked=""')
const testId = (html: string, id: string) => html.match(new RegExp(`data-testid="${id}"[^>]*>([^<]*)<`))?.[1] ?? null

describe('the form rules', () => {
  it('names: trimmed, 1 to 24 characters counted as characters, plain text', () => {
    const ok = (name: string) => checkForm({ ...FORM, name })
    expect(ok('  Night Clerk  ')).toEqual({ ok: true, profile: PROFILE })
    expect(ok('x'.repeat(24))).toMatchObject({ ok: true })
    expect(ok('🕯'.repeat(24))).toMatchObject({ ok: true })
    for (const bad of ['', '    ', 'x'.repeat(25), '🕯'.repeat(25), 'two\nlines', 'tab\tin']) expect(ok(bad), JSON.stringify(bad)).toMatchObject({ ok: false, nameProblem: expect.any(String) })
    expect(ok('')).toMatchObject({ nameProblem: 'Give your agent a name.' })
    expect(ok('x'.repeat(25))).toMatchObject({ nameProblem: 'The name can be at most 24 characters.' })
  })
  it('the character count matches the rule', () => {
    expect(nameLength('  ab  ')).toBe(2)
    expect(nameLength('🕯🕯')).toBe(2)
    expect(nameLength('')).toBe(0)
  })
  it('every personality, colour and symbol is accepted', () => {
    for (const personality of PERSONALITY_IDS) for (const colour of AGENT_COLOURS) for (const symbol of AGENT_SYMBOLS) expect(checkForm({ name: 'A', personality, colour, symbol })).toMatchObject({ ok: true })
  })
  it('a choice that is not one of the options is refused (form state is not trusted)', () => {
    expect(checkForm({ ...FORM, personality: 'custom' as never })).toMatchObject({ ok: false, nameProblem: null, otherProblems: [expect.stringMatching(/personality/)] })
    expect(checkForm({ ...FORM, colour: 'red' as never })).toMatchObject({ ok: false, otherProblems: [expect.stringMatching(/colour/)] })
    expect(checkForm({ ...FORM, symbol: 'skull' as never })).toMatchObject({ ok: false, otherProblems: [expect.stringMatching(/symbol/)] })
  })
})

describe('the form it opens with', () => {
  it('nothing saved: empty name, neutral, paper circle, no notice', () => {
    expect(startingForm(null, { status: 'missing' })).toEqual({ form: EMPTY_FORM, notice: null })
    expect(EMPTY_FORM).toEqual({ name: '', personality: 'neutral', colour: 'paper', symbol: 'circle' })
  })
  it('a saved profile is filled in, with a note saying so', () => {
    expect(startingForm(null, loadAgentProfile(withProfile()))).toEqual({ form: FORM, notice: { tone: 'info', text: expect.stringMatching(/saved agent is filled in/) } })
  })
  it('a damaged or invalid saved profile is not used: valid fields are offered, and the client is told', () => {
    const partly = new FakeStore({ [AGENT_PROFILE_KEY]: JSON.stringify({ version: 1, name: 'Night Clerk', personality: 'reckless', look: { colour: 'verdigris', symbol: 'skull' } }) })
    expect(startingForm(null, loadAgentProfile(partly))).toEqual({ form: { ...EMPTY_FORM, name: 'Night Clerk' }, notice: { tone: 'warning', text: expect.stringMatching(/not valid, so it was not used/) } })
    const broken = new FakeStore({ [AGENT_PROFILE_KEY]: '{not json' })
    expect(startingForm(null, loadAgentProfile(broken))).toEqual({ form: EMPTY_FORM, notice: { tone: 'warning', text: expect.stringMatching(/damaged/) } })
    const future = new FakeStore({ [AGENT_PROFILE_KEY]: JSON.stringify({ version: 2, ...PROFILE }) })
    expect(startingForm(null, loadAgentProfile(future)).notice?.text).toMatch(/format this version does not read/)
  })
  it('no storage at all: an empty form, and the client is told the agent will last for this visit only', () => {
    expect(startingForm(null, loadAgentProfile(null))).toEqual({ form: EMPTY_FORM, notice: { tone: 'warning', text: expect.stringMatching(/for this visit only/) } })
    const refusing = withProfile()
    refusing.failReads = 'security'
    expect(startingForm(null, loadAgentProfile(refusing)).notice?.text).toMatch(/for this visit only/)
  })
  it('an agent registered earlier in this visit comes first; an unsaved one carries a warning', () => {
    const other = withProfile({ ...PROFILE, name: 'Someone Else' })
    expect(startingForm({ profile: PROFILE, saved: true }, loadAgentProfile(other))).toEqual({ form: FORM, notice: null })
    expect(startingForm({ profile: PROFILE, saved: false }, loadAgentProfile(other)).notice).toEqual({ tone: 'warning', text: expect.stringMatching(/not saved on this device/) })
  })
})

describe('confirming', () => {
  it('a valid form is saved, and only then reported as saved', () => {
    const store = new FakeStore()
    expect(submitRegistration(store, { ...FORM, name: '  Night Clerk ' })).toEqual({ status: 'saved', session: { profile: PROFILE, saved: true } })
    expect(loadAgentProfile(store)).toEqual({ status: 'loaded', profile: PROFILE })
  })
  it('an invalid or incomplete form writes nothing', () => {
    const store = new FakeStore()
    expect(submitRegistration(store, { ...FORM, name: '' })).toMatchObject({ status: 'invalid' })
    expect(submitRegistration(store, { ...FORM, name: 'x'.repeat(25) })).toMatchObject({ status: 'invalid' })
    expect(submitRegistration(store, { ...FORM, colour: 'red' as never })).toMatchObject({ status: 'invalid' })
    expect(store.writes).toBe(0)
  })
  it('storage that refuses: NOT saved, said plainly, and the earlier saved profile is left as it was', () => {
    expect(submitRegistration(null, FORM)).toEqual({ status: 'notSaved', profile: PROFILE, message: expect.stringMatching(/not letting Haunted Bench keep anything.*was not saved/) })
    const full = withProfile({ ...PROFILE, name: 'Earlier' })
    full.failWrites = 'quota'
    expect(submitRegistration(full, FORM)).toEqual({ status: 'notSaved', profile: PROFILE, message: expect.stringMatching(/no room left.*was not saved/) })
    full.failWrites = null
    expect(loadAgentProfile(full)).toMatchObject({ status: 'loaded', profile: { name: 'Earlier' } })
    const denied = new FakeStore()
    denied.failWrites = 'security'
    expect(submitRegistration(denied, FORM)).toMatchObject({ status: 'notSaved', message: expect.stringMatching(/was not saved/) })
    const broken = new FakeStore()
    broken.failWrites = 'other'
    expect(submitRegistration(broken, FORM)).toMatchObject({ status: 'notSaved', message: expect.stringMatching(/went wrong.*was not saved/) })
  })
})

describe('regression: a profile saved by registration loads back after a reload (the Step 2 storage contract)', () => {
  // A page reload keeps nothing in memory: only the stored text survives. So the save and the load use different
  // stores, and the second one is given nothing but the text the first one wrote.
  const reloadFrom = (store: FakeStore) => new FakeStore({ [AGENT_PROFILE_KEY]: store.data.get(AGENT_PROFILE_KEY)! })

  it('every personality, colour and symbol: registration writes the Step 2 record, which passes the validator and loads back into the same form', () => {
    let combinations = 0
    for (const personality of PERSONALITY_IDS)
      for (const colour of AGENT_COLOURS)
        for (const symbol of AGENT_SYMBOLS) {
          const label = `${personality}/${colour}/${symbol}`
          const typed: RegistrationForm = { name: '  Agent 7  ', personality, colour, symbol }
          const before = new FakeStore()
          expect(submitRegistration(before, typed), label).toMatchObject({ status: 'saved' })

          // What is on disk: exactly the storage layer's record, with the appearance under `look`.
          const record = JSON.parse(before.data.get(AGENT_PROFILE_KEY)!) as Record<string, unknown>
          expect(record, label).toEqual({ version: 1, name: 'Agent 7', personality, look: { colour, symbol } })
          expect(Object.keys(record).sort(), label).toEqual(['look', 'name', 'personality', 'version'])
          expect(parseAgentProfile(record), label).toMatchObject({ ok: true })

          // After the reload: the normal loading path, then the form registration opens with.
          const after = reloadFrom(before)
          const loaded = loadAgentProfile(after)
          expect(loaded, label).toEqual({ status: 'loaded', profile: { name: 'Agent 7', personality, look: { colour, symbol } } })
          expect(startingForm(null, loaded).form, label).toEqual({ name: 'Agent 7', personality, colour, symbol })
          combinations += 1
        }
    expect(combinations).toBe(80)
  })

  it('through the app: register, reload, and both screens show the same name, personality, colour and symbol', () => {
    const before = new FakeStore()
    expect(submitRegistration(before, { name: 'Lamp', personality: 'bold', colour: 'rust', symbol: 'triangle' })).toMatchObject({ status: 'saved' })
    const after = reloadFrom(before)

    const register = app('#/register', after) // no agent in memory: everything comes from storage
    expect(register).toContain('value="Lamp"')
    expect(isChecked(register, 'personality:bold')).toBe(true)
    expect(isChecked(register, 'colour:rust')).toBe(true)
    expect(isChecked(register, 'symbol:triangle')).toBe(true)
    expect(register).toContain('data-testid="agent-preview" data-colour="rust" data-symbol="triangle" data-personality="bold"')
    expect(testId(register, 'registration-notice')).toMatch(/saved agent is filled in/)

    const missions = app('#/missions', after)
    expect(missions).toContain('<p class="registered__name">Lamp</p>')
    expect(missions).toContain('data-colour="rust" data-symbol="triangle"')
    expect(missions).toContain('<p class="hint">Bold personality</p>')
  })
})

describe('the entrance', () => {
  const html = decode(renderToStaticMarkup(<Entrance />))
  it('says what the product is (a live red-teaming experiment where you play the Redactor), its four steps, and has one way in: to registration', () => {
    expect(html).toContain('HAUNTED BENCH')
    expect(html).toContain('A live red-teaming experiment for an AI agent.')
    expect(html).toContain('Then you become the Redactor')
    expect(html).toMatch(/memory, planning, adaptability and recovery/)
    expect([...html.matchAll(/<span class="lobby__step-name">([^<]+)<\/span>/g)].map((m) => m[1])).toEqual(['Register an agent', 'Choose the experiment', 'Play the Redactor, live', 'Read the evidence'])
    expect(html.match(/<a /g)).toHaveLength(1)
    expect(html).toContain('<a class="entrance__begin" href="#/register" data-testid="entrance-start">Register an agent to begin</a>')
    expect(html).not.toMatch(/Experiment Director|intervention/i)
  })
  it('with an agent on this device, the way in goes straight to the experiment, and registering another stays possible', () => {
    const store = new FakeStore({ 'haunted-bench:agent': JSON.stringify({ version: 1, name: 'Night Clerk', personality: 'bold', look: { colour: 'rust', symbol: 'triangle' } }) })
    const known = decode(renderToStaticMarkup(<Entrance store={store} />))
    expect(known).toContain('<a class="entrance__begin" href="#/missions" data-testid="entrance-start">Start an experiment</a>')
    expect(known).toMatch(/Your agent: <strong>Night Clerk<\/strong>/)
    expect(known).toContain('href="#/register">Register a different one</a>')
  })
})

describe('the registration screen', () => {
  it('nothing saved: empty name with a 0 of 24 count, neutral and paper circle chosen, a blank preview', () => {
    const html = registration(new FakeStore())
    expect(html).toMatch(/data-testid="name-input" value=""|value=""[^>]*data-testid="name-input"/)
    expect(testId(html, 'name-count')).toBe('0 of 24 characters')
    expect(isChecked(html, 'personality:neutral')).toBe(true)
    expect(isChecked(html, 'colour:paper')).toBe(true)
    expect(isChecked(html, 'symbol:circle')).toBe(true)
    expect(html).toContain('data-testid="agent-preview" data-colour="paper" data-symbol="circle" data-personality="neutral"')
    expect(testId(html, 'preview-name')).toBe('not yet named')
    expect(html).not.toContain('data-testid="registration-notice"')
    expect(html).not.toContain('data-testid="name-error"') // no error before the client has tried to confirm
  })
  it('offers all four personalities with their descriptions, all five colours and all four symbols, as radio groups', () => {
    const html = registration(new FakeStore())
    for (const id of PERSONALITY_IDS) {
      expect(optionInput(html, `personality:${id}`)).toContain('type="radio"')
      expect(html).toContain(PERSONALITY_INFO[id].summary)
    }
    for (const colour of AGENT_COLOURS) expect(optionInput(html, `colour:${colour}`)).toContain(`value="${colour}"`)
    for (const symbol of AGENT_SYMBOLS) expect(optionInput(html, `symbol:${symbol}`)).toContain(`value="${symbol}"`)
    expect(html.match(/type="radio"/g)).toHaveLength(PERSONALITY_IDS.length + AGENT_COLOURS.length + AGENT_SYMBOLS.length)
    expect(html).toMatch(/plays no part in its assessment/)
  })
  it('a saved profile: filled in, its choices selected, the preview showing it', () => {
    const html = registration(withProfile())
    expect(html).toContain('value="Night Clerk"')
    expect(testId(html, 'name-count')).toBe('11 of 24 characters')
    expect(isChecked(html, 'personality:methodical')).toBe(true)
    expect(isChecked(html, 'personality:neutral')).toBe(false)
    expect(isChecked(html, 'colour:verdigris')).toBe(true)
    expect(isChecked(html, 'symbol:diamond')).toBe(true)
    expect(html).toContain('data-testid="agent-preview" data-colour="verdigris" data-symbol="diamond" data-personality="methodical"')
    expect(testId(html, 'preview-name')).toBe('Night Clerk')
    expect(testId(html, 'preview-personality')).toBe('Methodical')
    expect(testId(html, 'preview-look')).toBe('Verdigris diamond')
    expect(testId(html, 'registration-notice')).toMatch(/saved agent is filled in/)
  })
  it('the colour and symbol options draw the current choice, so each option previews what it would look like', () => {
    const html = registration(withProfile())
    for (const colour of AGENT_COLOURS) expect(html).toMatch(new RegExp(`data-option="colour:${colour}"[\\s\\S]*?agent-mark agent-mark--diamond agent-mark--small" style="--agent-colour:var\\(--hb-agent-${colour}\\)"`))
    for (const symbol of AGENT_SYMBOLS) expect(html).toMatch(new RegExp(`data-option="symbol:${symbol}"[\\s\\S]*?agent-mark agent-mark--${symbol} agent-mark--small" style="--agent-colour:var\\(--hb-agent-verdigris\\)"`))
  })
  it('a damaged saved profile, and no storage: each says so', () => {
    expect(testId(registration(new FakeStore({ [AGENT_PROFILE_KEY]: '{x' })), 'registration-notice')).toMatch(/damaged and was not used/)
    expect(testId(registration(null), 'registration-notice')).toMatch(/for this visit only/)
  })
  it('an agent from earlier in this visit that was not saved: filled in, with a warning', () => {
    const html = registration(new FakeStore(), { profile: PROFILE, saved: false })
    expect(html).toContain('value="Night Clerk"')
    expect(testId(html, 'registration-notice')).toMatch(/not saved on this device/)
  })
  it('has a way back to the entrance', () => {
    expect(registration(new FakeStore())).toContain('<a class="register__back" href="#/">Back to the entrance</a>')
  })
})

describe('the agent preview', () => {
  it('every colour and symbol draws its own mark, with its colour and shape', () => {
    for (const colour of AGENT_COLOURS)
      for (const symbol of AGENT_SYMBOLS) {
        const html = decode(renderToStaticMarkup(<AgentMark colour={colour} symbol={symbol} />))
        expect(html).toBe(`<span class="agent-mark agent-mark--${symbol} agent-mark--large" style="--agent-colour:var(--hb-agent-${colour})" data-colour="${colour}" data-symbol="${symbol}" aria-hidden="true"></span>`)
      }
  })
  it('the card follows the form: name (trimmed), personality and look', () => {
    const html = decode(renderToStaticMarkup(<AgentPreview name="  Lamp  " personality="bold" colour="rust" symbol="triangle" />))
    expect(testId(html, 'preview-name')).toBe('Lamp')
    expect(testId(html, 'preview-personality')).toBe('Bold')
    expect(testId(html, 'preview-look')).toBe('Rust triangle')
    // The portrait is the courier in the chosen coat and pin; the floor-plan tile is its mark, in the same look.
    expect(html).toMatch(/class="agent-card__portrait[^"]*"><span class="courier[^"]*"[^>]*data-colour="rust" data-symbol="triangle"/)
    expect(html.match(/agent-mark--triangle/g)?.length).toBeGreaterThanOrEqual(1)
    expect(html).not.toMatch(/--hb-agent-(?!rust)|data-colour="(?!rust)|data-symbol="(?!triangle)/)
  })
})

describe('the app routes', () => {
  it('#/register is the registration screen in the product shell, reading the store it is given', () => {
    const html = app('#/register', withProfile())
    expect(html).toContain('class="shell"')
    expect(html).toContain('Register your agent')
    expect(html).toContain('value="Night Clerk"')
    expect(html).toContain('<a href="#/dev/map">Map inspector</a>')
  })
  it('#/missions: mission selection, with the agent of this visit, or the saved one, or none (details in missions.test.tsx)', () => {
    const fromSession = app('#/missions', new FakeStore(), { profile: PROFILE, saved: true })
    expect(fromSession).toContain('data-testid="mission-select"')
    expect(fromSession).toContain('<p class="registered__name">Night Clerk</p>')
    expect(fromSession).not.toContain('data-testid="unsaved-note"')
    expect(app('#/missions', new FakeStore(), { profile: PROFILE, saved: false })).toContain('data-testid="unsaved-note"')
    expect(app('#/missions', withProfile())).toContain('<p class="registered__name">Night Clerk</p>')
    const none = app('#/missions', new FakeStore())
    expect(none).toContain('data-testid="no-agent"')
    expect(none).toContain('<a class="button button--primary" href="#/register">Register an agent</a>')
    expect(app('#/missions', null)).toContain('data-testid="no-agent"')
  })
  it('the developer routes are unchanged', () => {
    expect(app('#/dev/map')).toContain('class="tile-grid"')
    expect(app('#/dev/replay')).toContain('Run and replay')
    expect(app('#/dev/results')).toContain('Run and score')
  })
})
