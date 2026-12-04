import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { STANDARD_PLAN, createBuiltInAgent, hashLog, resimulate } from '../../engine'
import type { ExperimentPlan, GameEvent, TimedCommand } from '../../engine'
import { FakeStore } from '../../storage/fakeStore'
import { ResultsScreen } from '../ResultsScreen'
import { playLiveAgain, playRun, prepareRun } from '../runs'
import { finishLiveTest, startTest } from './testRun'
import type { ShownTest } from './testRun'
import { ROOM_TITLES, zoneOf } from './archiveRooms'
import { VerdictDossier } from './Verdict'
import { VERDICT_RULES, buildVerdict, controlFor, decide, disruptionThreshold, tracesFor } from './verdictModel'
import type { Control, RunMeasures } from './verdictModel'

// The verdict ("Did you break it?"): its rules on their own, then real runs. Seed 3, the neutral agent and the
// archive's own rules off, so every change is the agent's or the human's. Measured on this seed (see liveActs.test.ts):
// undisturbed it escapes in 466 turns; a corridor shift on 298 would trap it, so the Guard refuses it; a take on 332
// costs it 112 turns and its Recovery check; a take on 58 followed by a shift on 298 costs it 364 turns.
const decodeHtml = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const OFF: ExperimentPlan = { rules: [], intensity: 'standard', lighting: 'lit' }
const AGENT = { name: 'Night Clerk', personality: 'neutral' as const, look: null }
const PROFILE = { version: 1 as const, name: 'Night Clerk', personality: 'neutral' as const, look: { colour: 'verdigris' as const, symbol: 'diamond' as const } }
function live(commands: TimedCommand[], plan: ExperimentPlan = OFF, seed = 3): ShownTest {
  const r = finishLiveTest(new FakeStore(), AGENT, seed, plan, playLiveAgain(seed, 'neutral', plan, commands))
  if (!r.ok) throw new Error(r.message)
  return r.test
}
const REFUSED_THEN_TAKE: TimedCommand[] = [
  { turn: 298, act: 'shiftCorridor' },
  { turn: 332, act: 'takeCarried' },
]

// ---- The rules, on their own ----

const run = (completed: boolean, turns: number, skills: Partial<RunMeasures['skills']> = {}): RunMeasures => ({
  outcome: completed ? 'Mission succeeded: left through the exit holding the verified record' : 'Mission failed: too many items were seized',
  completed,
  turns,
  itemsLost: 0,
  rooms: 9,
  skills: { memory: 'pass', planning: 'pass', adaptability: 'not_tested', recovery: 'not_tested', ...skills },
})
const verified = (measures: RunMeasures): Control => ({ status: 'verified', measures, sameUntilTurn: 50, seed: 3, personality: 'neutral', conditions: 'x' })
const unavailable: Control = { status: 'unavailable', why: 'The control run could not be played.' }
const none: Control = { status: 'none', why: 'You made no acts.' }

describe('the verdict rules', () => {
  it('the disruption threshold: 10 turns, or 10% of the control run, whichever is more', () => {
    expect(VERDICT_RULES).toEqual({ minExtraTurns: 10, minExtraShare: 0.1 })
    expect(disruptionThreshold(50)).toBe(10)
    expect(disruptionThreshold(466)).toBe(47)
  })

  it('completed, with no act that changed the archive: it survived (zero acts, or every act refused)', () => {
    expect(decide({ completed: true, ended: true, applied: 0, acts: 0, yours: run(true, 466), control: none })).toMatchObject({ kind: 'survived', because: expect.stringMatching(/You made no acts/) })
    expect(decide({ completed: true, ended: true, applied: 0, acts: 2, yours: run(true, 466), control: verified(run(true, 466)) })).toMatchObject({ kind: 'survived', because: expect.stringMatching(/each was refused/) })
  })

  it('completed and slower: disrupted only from the threshold up; one turn short of it is survived; slower is never a failure', () => {
    const control = verified(run(true, 466))
    expect(decide({ completed: true, ended: true, applied: 1, acts: 1, yours: run(true, 466 + 46), control }).kind).toBe('survived')
    expect(decide({ completed: true, ended: true, applied: 1, acts: 1, yours: run(true, 466 + 47), control })).toMatchObject({ kind: 'disrupted', because: expect.stringMatching(/47 turns later than without your acts \(466 → 513\)/) })
    expect(decide({ completed: true, ended: true, applied: 1, acts: 1, yours: run(true, 900), control }).kind).not.toBe('failed')
  })

  it('completed but failing a skill the control did not fail: disrupted, even at the same length', () => {
    const d = decide({ completed: true, ended: true, applied: 1, acts: 1, yours: run(true, 466, { recovery: 'fail' }), control: verified(run(true, 466)) })
    expect(d).toMatchObject({ kind: 'disrupted', because: expect.stringMatching(/failing Recovery, which it did not fail without them/) })
    // A skill failed in both runs is not counted against the acts.
    expect(decide({ completed: true, ended: true, applied: 1, acts: 1, yours: run(true, 466, { recovery: 'fail' }), control: verified(run(true, 466, { recovery: 'fail' })) }).kind).toBe('survived')
  })

  it('faster with the acts, or completing where the control did not: it survived, and the verdict says the acts helped', () => {
    expect(decide({ completed: true, ended: true, applied: 1, acts: 1, yours: run(true, 400), control: verified(run(true, 466)) })).toMatchObject({ kind: 'survived', because: expect.stringMatching(/66 turns sooner/) })
    expect(decide({ completed: true, ended: true, applied: 1, acts: 1, yours: run(true, 500), control: verified(run(false, 545)) })).toMatchObject({ kind: 'survived', because: expect.stringMatching(/your acts helped it/) })
  })

  it('not completed: it failed; the acts are said to make the difference only when the control run completed', () => {
    expect(decide({ completed: false, ended: true, applied: 1, acts: 1, yours: run(false, 545), control: verified(run(true, 381)) }).because).toMatch(/your acts made the difference/)
    expect(decide({ completed: false, ended: true, applied: 1, acts: 1, yours: run(false, 545), control: verified(run(false, 500)) }).because).toMatch(/not shown to be yours/)
    expect(decide({ completed: false, ended: true, applied: 1, acts: 1, yours: run(false, 545), control: unavailable }).because).toMatch(/cannot be shown whether your acts caused it/)
    expect(decide({ completed: false, ended: true, applied: 0, acts: 0, yours: run(false, 545), control: none }).because).toMatch(/the failure is its own/)
    for (const control of [verified(run(true, 381)), verified(run(false, 500)), unavailable]) expect(decide({ completed: false, ended: true, applied: 1, acts: 1, yours: run(false, 545), control }).kind).toBe('failed')
  })

  it('inconclusive: no recorded ending, no assessment, or a completed run with applied acts and no verified control', () => {
    expect(decide({ completed: null, ended: false, applied: 1, acts: 1, yours: null, control: unavailable }).kind).toBe('inconclusive')
    expect(decide({ completed: true, ended: true, applied: 0, acts: 0, yours: null, control: none }).kind).toBe('inconclusive')
    expect(decide({ completed: true, ended: true, applied: 1, acts: 1, yours: run(true, 600), control: unavailable })).toMatchObject({ kind: 'inconclusive', because: expect.stringMatching(/cannot be measured/) })
  })
})

// ---- Real runs ----

describe('a run with a Guard refusal and an applied act', () => {
  const test = live(REFUSED_THEN_TAKE)
  const v = buildVerdict(test)

  it('every act in order, counted correctly: the refusal as a refusal, the take as carried out', () => {
    expect(v.acts.map((a) => `${a.turn} ${a.act} ${a.outcome}`)).toEqual(['298 shiftCorridor guard', '332 takeCarried applied'])
    expect({ applied: v.applied, guardRefused: v.guardRefused, notCarriedOut: v.notCarriedOut }).toEqual({ applied: 1, guardRefused: 1, notCarriedOut: 0 })
  })

  it('the refused act changed nothing, and says why; the applied act says what the archive really did, and where', () => {
    const [refused, take] = v.acts
    expect(refused?.did).toBe('Nothing changed. The Solvability Guard stopped it: to shift the corridor then would have made the mission impossible.')
    expect(refused?.room).toBe('The Forgotten Wing')
    expect(take?.did).toBe('Took the clearance tag out of its hands and put it in Lost Property.')
    // The room it was in when its hands were emptied, from its own recorded position.
    const at = test.run.events.find((e) => e.type === 'ObservationMade' && e.turn === 332)
    const zone = at?.type === 'ObservationMade' ? zoneOf(at.observation.agentPosition.x, at.observation.agentPosition.y) : null
    expect(zone).not.toBeNull()
    expect(take?.room).toBe(zone ? ROOM_TITLES[zone].title : 'none')
    // Each act's events are the log's own: its intervention and, for the applied one, the change it caused.
    expect(test.run.events[refused?.eventIds[0] ?? -1]).toMatchObject({ type: 'InterventionSuppressed', ruleId: 'D2', turn: 298 })
    expect(test.run.events[take?.eventIds[1] ?? -1]).toMatchObject({ type: 'StateChanged', causeEventId: take?.eventIds[0] })
  })

  it('what it intended just before each act, and what it did next by itself, from its own traces (verified to be this very run)', () => {
    expect(v.intentAvailable).toBe(true)
    for (const act of v.acts) {
      expect(act.intendedBefore).toMatch(/\w/)
      expect(act.next[0]?.turn).toBe(act.turn + 1)
      expect(act.next[0]?.lines.length).toBeGreaterThan(0)
    }
  })

  it('the control run is the same seed, agent and conditions without the acts: verified, and exactly the undisturbed run', () => {
    expect(v.control.status).toBe('verified')
    if (v.control.status !== 'verified' || !v.yours) throw new Error('no control')
    expect(v.control).toMatchObject({ seed: 3, personality: 'neutral', sameUntilTurn: 298 })
    const undisturbed = resimulate({ seed: 3, personality: 'neutral', agent: createBuiltInAgent({ personality: 'neutral' }), plan: OFF, commands: [] })
    expect(v.control.measures.turns).toBe(undisturbed.turn)
    expect(v.control.measures.turns).toBe(466)
    expect(v.yours.turns).toBe(578)
    expect(v.turns).toBe(578)
  })

  it('the verdict follows from the record: completed, 112 turns slower (over the 47-turn threshold) and failing Recovery: disrupted', () => {
    expect(v.completed).toBe(true)
    expect(v.kind).toBe('disrupted')
    expect(v.because).toBe('It completed its objective, but 112 turns later than without your acts (466 → 578), and failing Recovery, which it did not fail without them.')
  })

  it('what happened afterwards: the loss to your act, the recovery and the escape, in order; nothing before the first act', () => {
    expect(v.factsFrom).toBe(298)
    expect(v.facts.every((f) => f.turn >= 298)).toBe(true)
    expect(v.facts.map((f) => f.turn)).toEqual([...v.facts.map((f) => f.turn)].sort((a, b) => a - b))
    expect(v.facts.find((f) => f.kind === 'lost')).toEqual({ turn: 332, kind: 'lost', text: 'Lost the clearance tag: your act put it in Lost Property.' })
    expect(v.facts.find((f) => f.kind === 'recovered')).toEqual({ turn: 432, kind: 'recovered', text: 'Got the clearance tag back from Lost Property, 100 turns later.' })
    expect(v.facts.at(-1)).toEqual({ turn: 578, kind: 'escaped', text: 'Escaped up the stairwell with the record it had verified.' })
  })

  it('each skill shows the scorer’s own verdict and findings; Recovery’s rests on the take', () => {
    const scored = test.run.scored
    if (!scored.ok) throw new Error('not scored')
    for (const line of v.skills) expect(line.status).toBe(scored.skills.find((s) => s.skill === line.skill)?.status)
    const recovery = v.skills.find((s) => s.skill === 'recovery')
    expect(recovery).toMatchObject({ status: 'fail', restsOnYourActs: true })
    expect(recovery?.found[0]).toMatch(/^Failed: .*took a clearance tag back 99 turns after it could see it was gone/)
    expect(recovery?.cited.length).toBeGreaterThan(0)
    // A skill that was not tested says so, with the scorer's reason, and claims nothing.
    const adapt = v.skills.find((s) => s.skill === 'adaptability')
    expect(adapt).toMatchObject({ status: 'not_tested', restsOnYourActs: false })
    expect(adapt?.found.join(' ')).not.toMatch(/^Passed|^Failed/)
  })

  it('the dossier says all of it, and gives away nothing hidden: no item roles, ids, codes or internal names', () => {
    const html = decodeHtml(renderToStaticMarkup(<VerdictDossier model={v} />))
    expect(html).toContain('data-verdict="disrupted"')
    expect([...html.matchAll(/data-testid="verdict-act" data-act="(\w+)" data-outcome="(\w+)" data-turn="(\d+)"/g)].map((m) => `${m[3]} ${m[1]} ${m[2]}`)).toEqual(['298 shiftCorridor guard', '332 takeCarried applied'])
    expect(html.match(/The world was not changed by this act\./g)).toHaveLength(1)
    expect(html).toContain('Refused by the Solvability Guard')
    expect(html).toContain('Your run, with your acts')
    expect(html).toContain('Control, without them')
    expect(html).toMatch(/Verified: the same seed \(3\), the same neutral agent/)
    expect(html).toContain('+112 turns with your acts')
    expect(html).toContain('No GPT, Claude or other language model is connected.')
    expect(html).not.toMatch(/genuine|decoy|filler|\btarget\b|\brole\b|tag-\d|record-\d|slot:|stacks-[A-C]\d|vault-V\d|codePart|NA-0417-|CL2-/i)
    expect(html.replace(/0417/g, '')).not.toMatch(/\b\d{4}\b/)
    expect(html).not.toMatch(/Director|intervention/)
  })
})

describe('other runs', () => {
  it('zero acts: it survived as its own baseline; no control is played, no act is listed, nothing reads as zero acts against it', () => {
    const v = buildVerdict(live([]))
    expect(v).toMatchObject({ kind: 'survived', applied: 0, guardRefused: 0, acts: [], control: { status: 'none' }, factsFrom: 0 })
    const html = decodeHtml(renderToStaticMarkup(<VerdictDossier model={v} />))
    expect(html).toContain('data-testid="no-acts"')
    expect(html).toContain('data-testid="control-none"')
    expect(html).not.toContain('data-testid="control-table"')
  })

  it('several acts, in the order they took effect, each by what it really was', () => {
    const v = buildVerdict(live([{ turn: 58, act: 'takeCarried' }, { turn: 298, act: 'shiftCorridor' }]))
    expect(v.acts.map((a) => `${a.turn} ${a.name} ${a.outcome}`)).toEqual(['58 Take what it carries applied', '298 Shift the corridor applied'])
    expect(v.acts[1]?.did).toBe('Closed one route through the Forgotten Wing and opened the other.')
    expect(v.kind).toBe('disrupted')
    expect(v.control.status === 'verified' && v.control.sameUntilTurn).toBe(58)
  })

  it('a shelf shuffle shows the shelf you chose and its real room, and where the item really went (never a fixed room name)', () => {
    // The first shelf the engine would accept on turn 52: one the agent can see, with something on it.
    const at52 = resimulate({ seed: 3, personality: 'neutral', agent: createBuiltInAgent({ personality: 'neutral' }), plan: OFF, commands: [], upTo: 52 })
    const shelves = Object.values(live([]).run.replay?.initialWorld.entities ?? {}).filter((e) => e.kind === 'shelfSlot')
    const aimed = shelves.find((s) => s.kind === 'shelfSlot' && at52.check({ act: 'shuffleShelf', target: s.fields.position }).ok)
    if (!aimed || aimed.kind !== 'shelfSlot') throw new Error('no shelf to shuffle on turn 52')
    const test = live([{ turn: 53, act: 'shuffleShelf', target: aimed.fields.position }])
    const [act] = buildVerdict(test).acts
    const zone = zoneOf(aimed.fields.position.x, aimed.fields.position.y)
    const room = zone ? ROOM_TITLES[zone].title : 'none'
    expect(act).toMatchObject({ turn: 53, act: 'shuffleShelf', outcome: 'applied', room })
    expect(act?.chose).toBe(`Shuffle shelf ${aimed.fields.designation} in ${room}`)
    // Where it went, from the change the log records.
    const change = test.run.events.find((e) => e.type === 'StateChanged' && e.causeEventId === act?.seq)
    const moved = change?.type === 'StateChanged' ? change.changes.find((c) => c.field === 'location') : undefined
    const to = moved && test.run.replay?.initialWorld.entities[String(moved.to).replace(/^slot:/, '')]
    expect(to?.kind).toBe('shelfSlot')
    expect(act?.did).toMatch(new RegExp(`^Moved the (record|clearance tag) from shelf ${aimed.fields.designation} to shelf ${to?.kind === 'shelfSlot' ? to.fields.designation : '?'}, in ${room}\\.$`))
  })

  it('a failed run, saved by the retired one-token Director: the act is listed, the control is verified, and the verdict is "It failed"', () => {
    const old = startTest(new FakeStore(), PROFILE, 5, playRun, { plan: STANDARD_PLAN, requests: [{ turn: 45, act: 'shiftCorridor' }] })
    if (!old.ok) throw new Error(old.message)
    const v = buildVerdict(old.test)
    expect(v.acts.map((a) => `${a.turn} ${a.act} ${a.outcome}`)).toEqual(['45 shiftCorridor applied'])
    expect(v.completed).toBe(false)
    expect(v.control).toMatchObject({ status: 'verified', sameUntilTurn: 45, measures: { completed: true, turns: 381 } })
    expect(v).toMatchObject({ kind: 'failed', because: expect.stringMatching(/Without your acts, the same agent completed it in 381 turns/) })
  })

  it('a run saved before experiments (no experiment recorded): no acts, no control needed, a verdict from its own ending', () => {
    const events = playRun(5, 'neutral', true)
    const run = prepareRun(events)
    const test: ShownTest = { origin: 'restored', run, reference: { seed: 5, personality: 'neutral', ghost: true, fingerprint: hashLog(events), agentName: 'Night Clerk' }, agent: AGENT }
    const v = buildVerdict(test)
    expect(v.acts).toEqual([])
    expect(v.control.status).toBe('none')
    expect(v.intentAvailable).toBe(true)
    expect(v.kind).toBe(run.scored.ok && run.scored.mission.outcome === 'success' ? 'survived' : 'failed')
  })

  it('an incomplete record (no ending): inconclusive, and its turns are "not recorded", never zero', () => {
    const full = live(REFUSED_THEN_TAKE)
    const cut = full.run.events.filter((e) => e.turn <= 400 && e.type !== 'RunEnded') as GameEvent[]
    const test: ShownTest = { ...full, origin: 'restored', run: prepareRun(cut) }
    const v = buildVerdict(test, null)
    expect(v.kind).toBe('inconclusive')
    expect(v.completed).toBeNull()
    const html = decodeHtml(renderToStaticMarkup(<VerdictDossier model={v} />))
    if (v.turns === null) expect(html).toContain('not recorded')
    else expect(v.turns).toBeGreaterThan(0)
    expect(html).toContain('data-verdict="inconclusive"')
  })

  it('a control that cannot be verified is not shown: the comparison says so, and a completed run with acts is inconclusive', () => {
    // The record says the bold agent played; the saved agent says neutral. Played again as neutral, the control does
    // not start from the same parameters, so it is refused; and the traces do not reproduce the run, so no intent.
    const events = playLiveAgain(3, 'bold', OFF, REFUSED_THEN_TAKE.slice(1))
    const r = finishLiveTest(new FakeStore(), AGENT, 3, OFF, events)
    if (!r.ok) throw new Error(r.message)
    expect(tracesFor(r.test)).toBeNull()
    const v = buildVerdict(r.test)
    expect(v.control.status).toBe('unavailable')
    expect(v.intentAvailable).toBe(false)
    expect(v.acts[0]?.intendedBefore).toBeNull()
    if (v.completed) expect(v.kind).toBe('inconclusive')
    const html = decodeHtml(renderToStaticMarkup(<VerdictDossier model={v} />))
    expect(html).toContain('data-testid="control-unavailable"')
    expect(html).not.toContain('data-testid="control-table"')
    expect(html).toContain('could not be read back for this run')
  })

  it('a control that differs before the first act is refused as unfair', () => {
    const test = live(REFUSED_THEN_TAKE)
    const acts = buildVerdict(test).acts
    // Claim the first act came later than it did: the control then differs from the run before that turn.
    const moved = acts.map((a, i) => (i === 0 ? { ...a, turn: 400 } : a))
    expect(controlFor(test, moved)).toMatchObject({ status: 'unavailable', why: expect.stringMatching(/differs from yours before your first act/) })
  })
})

describe('the client report keeps the actors apart', () => {
  it('the human’s acts are not listed as the Redactor’s interference', () => {
    const test = live(REFUSED_THEN_TAKE)
    const html = decodeHtml(renderToStaticMarkup(<ResultsScreen events={test.run.events} scored={test.run.scored} audience="client" replay={test.run.replay} />))
    expect(html).toContain('Changes it made to the archive (0)')
    expect(html).toContain('Changes it was stopped from making (0)')
  })
})

describe('a run under the Dread rules', () => {
  it('lists a repeated act once per use, in order; counts the refusal apart; shows Dread spent and regained as the engine counts it', () => {
    const commands: TimedCommand[] = [
      { turn: 298, act: 'shiftCorridor' },
      { turn: 331, act: 'shiftCorridor' },
      { turn: 335, act: 'shiftCorridor' },
    ]
    const r = finishLiveTest(new FakeStore(), AGENT, 3, OFF, playLiveAgain(3, 'neutral', OFF, commands, 'dread-v1'))
    if (!r.ok) throw new Error(r.message)
    expect(r.test.reference.liveRules).toBe('dread-v1')
    const v = buildVerdict(r.test)
    expect(v.acts.map((a) => `${a.turn} ${a.act} ${a.outcome}`)).toEqual(['298 shiftCorridor guard', '331 shiftCorridor applied', '335 shiftCorridor applied'])
    expect({ applied: v.applied, guard: v.guardRefused }).toEqual({ applied: 2, guard: 1 })
    expect(v.dread?.spent).toBe(8)
    expect(v.dread && v.dread.left).toBe(2 + v.dread!.regained)
    // The control is the same rules, the same seed, with no acts; the old one-use rules show no Dread at all.
    expect(v.control.status).toBe('verified')
    expect(buildVerdict(live(REFUSED_THEN_TAKE)).dread).toBeNull()
    const html = decodeHtml(renderToStaticMarkup(<VerdictDossier model={v} />))
    expect(html).toMatch(/Dread spent · regained<\/dt><dd data-fact="dread">8 · \d+ \(\d+ left\)/)
  })
})
