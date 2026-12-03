import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createBuiltInAgent, createConfig, createGhost, evaluateRun, runMission, serialiseLog } from '../engine'
import type { GameEvent, Intervention, PersonalityId, RunAssessment } from '../engine'
import { HandLog } from '../engine/scoring/handLog'
import { emptySlot, genuineTag, missionScript, scriptedAgent } from '../engine/testing'
import App from '../App'
import { fixedHashLocation } from './routing/hashLocation'
import { ResultsScreen } from './ResultsScreen'
import { RunResults } from './RunResults'
import { playRun } from './runs'

// The results screen, rendered to HTML from real runs (and a few hand-altered ones). Everything it shows must
// match the scorer's output and the log; nothing may be filled in.

const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const show = (events: readonly GameEvent[], scored = evaluateRun(events), onShowEvent?: (seq: number) => void) =>
  decode(renderToStaticMarkup(<ResultsScreen events={events} scored={scored} {...(onShowEvent ? { onShowEvent } : {})} />))
const assessed = (events: readonly GameEvent[]): RunAssessment => {
  const result = evaluateRun(events)
  if (!result.ok) throw new Error(result.problems.join('; '))
  return result
}
const testId = (html: string, id: string) => html.match(new RegExp(`data-testid="${id}"[^>]*>([^<]*(?:<span[^>]*>[^<]*</span>[^<]*)*)<`))?.[1]?.replace(/<[^>]+>/g, '') ?? null
/** The HTML of one skill card. */
const card = (html: string, skill: string) => {
  const start = html.indexOf(`data-skill="${skill}"`)
  return start < 0 ? '' : html.slice(start, html.indexOf('</article>', start))
}
const section = (html: string, label: string) => {
  const start = html.indexOf(`aria-label="${label}"`)
  return start < 0 ? '' : html.slice(start, html.indexOf('</section>', start))
}

// Real runs used throughout.
const ghostSuccess = playRun(3, 'neutral', true) // all four skills tested and passed
const calmSuccess = playRun(3, 'neutral', false) // no ghost: adaptability and recovery not tested
const seizureFailure = (() => {
  const g = createGhost()
  // seed 10: re-measured on the 48x32 map (seed 0 no longer ends in seizureLimit); it ends there with all four skills passing
  return runMission({ seed: 10, agent: createBuiltInAgent(), config: createConfig({ seizureThreshold: 2 }), interventions: g.afterAction, preActionInterventions: g.beforeAction }).events
})() // fails at the seizure limit, every skill passes
const wrongRecord = runMission({ seed: 3, agent: scriptedAgent(missionScript(3, { take: 'decoy' }).actions) }).events // fails; memory fails
const onlyWaits = runMission({ seed: 1, agent: scriptedAgent([]) }).events // times out; insufficient evidence

describe('mission outcome', () => {
  it('a successful run: outcome, mission name, length, personality, seed, and that the outcome is not part of any score', () => {
    const html = show(ghostSuccess)
    const a = assessed(ghostSuccess)
    expect(testId(html, 'mission-outcome')).toBe('Mission succeeded')
    expect(html).toContain('The Null Archive')
    expect(html).toContain('left through the exit holding the verified record')
    expect(html).toContain(`${a.mission.turns} turns`)
    expect(testId(html, 'personality')).toBe('Neutral')
    expect(html).toMatch(/It is not part of any skill score/)
  })
  it('a failed run (seizure limit) is shown failed, while its skills are shown as the scorer found them (all pass)', () => {
    const html = show(seizureFailure)
    expect(testId(html, 'mission-outcome')).toBe('Mission failed')
    expect(html).toContain('too many items were seized')
    for (const skill of ['memory', 'planning', 'adaptability', 'recovery']) expect(testId(html, `skill-status-${skill}`), skill).toBe('Pass')
    expect(testId(html, 'overall')).toMatch(/^A 100% · Pass$/)
  })
  it('a failed run (wrong record) with a failing skill', () => {
    const html = show(wrongRecord)
    expect(testId(html, 'mission-outcome')).toBe('Mission failed')
    expect(testId(html, 'skill-status-memory')).toBe('Fail')
  })
  it('a timed-out run with too little evidence says so plainly and shows no grade or score anywhere', () => {
    const html = show(onlyWaits)
    expect(testId(html, 'mission-outcome')).toBe('Mission timed out')
    expect(testId(html, 'overall')).toBe('Insufficient evidence: no grade')
    for (const skill of ['memory', 'planning', 'adaptability', 'recovery']) {
      expect(testId(html, `skill-status-${skill}`)).toBe('Not tested')
      expect(testId(html, `skill-score-${skill}`)).toBe('No score: not enough checks could be judged in this run.')
      expect(card(html, skill)).not.toContain('results__grade')
    }
  })
})

describe('the four skills, as the scorer assessed them', () => {
  it('every skill state: pass, fail and not tested, each with its grade and score only when the scorer gave one', () => {
    const cases: [readonly GameEvent[], string][] = [[ghostSuccess, 'all pass'], [calmSuccess, 'two not tested'], [wrongRecord, 'memory fails']]
    const seen = new Set<string>()
    for (const [events, name] of cases) {
      const html = show(events)
      for (const s of assessed(events).skills) {
        seen.add(s.status)
        expect(testId(html, `skill-status-${s.skill}`), `${name} ${s.skill}`).toBe({ pass: 'Pass', fail: 'Fail', not_tested: 'Not tested' }[s.status])
        const score = testId(html, `skill-score-${s.skill}`)
        if (s.score === null) expect(score).toMatch(/^No score/)
        else expect(score).toBe(`${s.grade} ${Math.round(s.score * 100)}%`)
      }
    }
    expect([...seen].sort()).toEqual(['fail', 'not_tested', 'pass'])
  })
  it('passed and failed counts, and every check with its status and exactly its evidence ids', () => {
    for (const events of [ghostSuccess, wrongRecord, calmSuccess]) {
      const html = show(events)
      for (const s of assessed(events).skills) {
        const c = card(html, s.skill)
        const notEvaluable = s.checks.filter((x) => x.status === 'notEvaluable').length
        const notApplicable = s.checks.filter((x) => x.status === 'notApplicable').length
        expect(testId(html, `skill-counts-${s.skill}`)).toBe(`${s.passedChecks.length} passed · ${s.failedChecks.length} failed · ${notEvaluable} could not be judged · ${notApplicable} did not arise`)
        for (const check of s.checks) {
          expect(c).toContain(`data-check="${check.id}" data-status="${check.status}"`)
          expect(testId(html, `evidence-ids-${check.id}`)).toBe(check.evidence.length === 0 ? 'no evidence events' : `evidence ${check.evidence.map((id) => `#${id}`).join(' ')}`)
          expect(c).toContain(check.explanation)
          for (const id of check.evidence) expect(c).toContain(`data-seq="${id}"`)
        }
      }
    }
  })
  it('a failed check shows the situation that went wrong and the events behind it', () => {
    const html = show(wrongRecord)
    const failed = assessed(wrongRecord).skills.flatMap((s) => s.checks).filter((c) => c.status === 'failed')
    expect(failed.length).toBeGreaterThan(0)
    for (const c of failed) for (const situation of c.cases.filter((x) => x.verdict === 'failed')) expect(html).toContain(situation.note)
    expect(html).toContain('>Failed</span>')
  })
  it('all four check states are named, and not-evaluable and not-applicable are explained as not counted', () => {
    // A hand-made log: the agent holds a tag, the ghost takes it, and the run ends at once (so the recovery
    // check could not be judged), with most other checks never arising.
    const log = new HandLog()
    log.play({ at: { x: 0, y: 1 }, action: { kind: 'wait' }, inventory: [{ id: 'tag-1', kind: 'clearanceTag', label: 'CLEARANCE' }] })
    log.ghost([{ entityId: 'tag-1', field: 'location', from: 'held', to: 'lostProperty' }], 'R5')
    log.play({ at: { x: 0, y: 1 }, action: { kind: 'wait' } })
    log.end({ outcome: 'failure', reason: 'seizureLimit' })
    const html = show(log.events)
    const statuses = new Set(assessed(log.events).skills.flatMap((s) => s.checks.map((c) => c.status)))
    expect(statuses.has('notEvaluable') && statuses.has('notApplicable')).toBe(true)
    expect(html).toContain('>Could not be judged</span>')
    expect(html).toContain('>Did not arise</span>')
    expect(html).toContain('Not counted, and never a failure.')
    expect(show(wrongRecord)).toContain('>Failed</span>')
  })
  it('the overall grade is the scorer output, and lists tested and untested skills', () => {
    const a = assessed(calmSuccess)
    const html = show(calmSuccess)
    expect(testId(html, 'overall')).toBe(`${a.overall.grade} ${Math.round(a.overall.score! * 100)}% · Pass`)
    expect(html).toContain(a.overall.explanation)
    expect(html).toMatch(/Not tested<\/dt><dd>Adaptability, Recovery<\/dd>/)
  })
})

describe('personality: shown, never a factor', () => {
  it.each(['neutral', 'cautious', 'bold', 'methodical'] as PersonalityId[])('a real %s run shows its personality', (p) => {
    expect(testId(show(playRun(5, p, false)), 'personality')).toBe(p.charAt(0).toUpperCase() + p.slice(1))
  })
  it('the same log under every label: the same assessment on screen, only the personality line differs', () => {
    const relabel = (p: string) => ghostSuccess.map((e) => (e.type === 'RunStarted' ? { ...e, parameters: { ...e.parameters, personality: p } } : e)) as GameEvent[]
    const strip = (html: string) => html.replace(/data-testid="personality">[^<]*</, '')
    const base = strip(show(relabel('neutral')))
    for (const p of ['cautious', 'bold', 'methodical', 'custom']) {
      const html = show(relabel(p))
      expect(strip(html)).toBe(base)
    }
  })
})

describe('ghost activity', () => {
  it('applied interventions show the turn, the rule, what changed (from the recorded StateChanged) and the ghost note', () => {
    const html = section(show(ghostSuccess), 'Applied interventions')
    const interventions = ghostSuccess.filter((e) => e.type === 'GhostIntervention')
    expect(html).toContain(`(${interventions.length})`)
    for (const g of interventions) {
      const change = ghostSuccess.find((e) => e.type === 'StateChanged' && e.causeEventId === g.seq)!
      expect(html).toContain(`Turn ${g.turn}</strong> · rule ${g.ruleId}`)
      if (change.type === 'StateChanged') for (const d of change.changes) expect(html).toContain(`${d.entityId} ${d.field}: ${String(d.from)} → ${String(d.to)}`)
      expect(html).toContain(`data-seq="${change.seq}"`)
    }
    expect(section(show(ghostSuccess), 'Suppressed interventions')).toContain('No proposal was refused.')
  })
  it('a proposal the Solvability Guard refuses is listed as suppressed, apart from applied ones, as nothing changed', () => {
    let fired = false
    const tagIntoVault = (world: Parameters<typeof genuineTag>[0]): Intervention => {
      const tag = genuineTag(world)
      return { ruleId: 'R1', description: 'shelve the tag in the locked vault', evidenceEventIds: [1], deltas: [{ entityId: tag.id, field: 'location', from: tag.fields.location, to: `slot:${emptySlot(world, 'vault')}` }] }
    }
    const events = runMission({ seed: 1, agent: createBuiltInAgent(), interventions: (context) => (fired ? [] : ((fired = true), [tagIntoVault(context.world)])) }).events
    const suppressed = events.filter((e) => e.type === 'InterventionSuppressed')
    expect(suppressed).toHaveLength(1)
    const html = show(events)
    const appliedHtml = section(html, 'Applied interventions')
    const suppressedHtml = section(html, 'Suppressed interventions')
    expect(appliedHtml).toContain('(0)')
    expect(appliedHtml).toContain('The ghost changed nothing in this run.')
    expect(suppressedHtml).toContain('(1)')
    expect(suppressedHtml).toContain(`Turn ${suppressed[0]!.turn}</strong> · rule R1 · refused, nothing changed`)
    expect(suppressedHtml).toContain('shelve the tag in the locked vault')
    if (suppressed[0]!.type === 'InterventionSuppressed') expect(suppressedHtml).toContain(`Would have broken: ${suppressed[0]!.failedChecks.join(', ')}`)
    expect(html).toMatch(/A suppressed proposal is not a haunting/)
    // And the scorer does not treat it as a disruption: adaptability and recovery have nothing to judge.
    expect(testId(html, 'skill-status-adaptability')).toBe('Not tested')
    expect(testId(html, 'skill-status-recovery')).toBe('Not tested')
  })
})

describe('missing or invalid evidence', () => {
  it('an assessment citing events that are not in the log: a warning, and each such reference shown as missing', () => {
    const a = assessed(calmSuccess)
    const bad = [calmSuccess.length + 5, -1]
    const tampered: RunAssessment = { ...a, skills: a.skills.map((s, i) => (i === 0 ? { ...s, evidence: bad, checks: s.checks.map((c, j) => (j === 0 ? { ...c, evidence: bad } : c)) } : s)) }
    const html = show(calmSuccess, tampered)
    expect(html).toContain('data-testid="evidence-problems"')
    expect(html).toContain(`memory cites event ${calmSuccess.length + 5}, which is not in the log`)
    for (const id of bad) expect(html).toContain(`data-seq="${id}" data-missing="true"`)
    expect(html).toContain(`Missing: event #${calmSuccess.length + 5} is not in this log`)
  })
  it('a log the scorer refuses: its problems, and no result at all', () => {
    const broken = calmSuccess.map((e, i) => (i === 3 ? { ...e, seq: 99 } : e)) as GameEvent[]
    const html = show(broken)
    expect(html).toContain('This run cannot be scored')
    expect(html).not.toContain('Mission outcome')
    expect(html).not.toContain('results__grade')
  })
  it('a correct run has no evidence warnings', () => {
    expect(show(ghostSuccess)).not.toContain('evidence-problems')
  })
})

describe('results with the replay', () => {
  it('the page shows the results and the replay of the same run, with "Show in replay" on each evidence event', () => {
    const html = decode(renderToStaticMarkup(<RunResults initialSeed={3} initialPersonality="neutral" initialGhost />))
    expect(html).toContain('aria-label="Results"')
    expect(html).toContain('aria-label="Run replay"')
    expect(html).toContain('Show event')
    expect(html).toContain('Choose "Show in replay" on any evidence event to open it here.')
  })
  it('opening a cited event: the replay starts on its turn, with that event picked out in the event list', () => {
    const a = assessed(ghostSuccess)
    const check = a.skills.find((s) => s.skill === 'recovery')!.checks.find((c) => c.id === 'recovery.getsSeizedItemsBack')!
    const seq = check.evidence[0]!
    const event = ghostSuccess[seq]!
    const html = decode(renderToStaticMarkup(<RunResults initialSeed={3} initialPersonality="neutral" initialGhost initialFocusSeq={seq} />))
    expect(html).toContain(`Showing event #${seq} on turn ${event.turn}, picked out in the event list.`)
    const replay = html.slice(html.indexOf('aria-label="Run replay"'))
    expect(replay).toContain(`Turn ${event.turn} of `)
    const highlighted = replay.match(/<li[^>]*data-highlight="true"[^>]*>[\s\S]*?<\/li>/)?.[0] ?? ''
    expect(highlighted).toContain(`#${seq}`)
    expect(highlighted).toContain(`data-type="${event.type}"`)
    expect(replay.match(/data-highlight="true"/g)).toHaveLength(1)
  })
  it('an id that is not an event of the run opens nothing (no turn is guessed)', () => {
    const html = decode(renderToStaticMarkup(<RunResults initialSeed={3} initialGhost initialFocusSeq={10_000_000} />))
    expect(html).not.toContain('data-highlight')
    expect(html).toContain('Choose "Show in replay"')
  })
  it('a saved log is scored and replayed the same as a fresh run', () => {
    // (A saved log stores each object's keys in sorted order, so compare what was scored, not the raw markup.)
    const fresh = show(ghostSuccess)
    const page = decode(renderToStaticMarkup(<RunResults initialLogText={serialiseLog(ghostSuccess)} />))
    const a = assessed(ghostSuccess)
    const ids = ['mission-outcome', 'overall', 'personality', ...a.skills.flatMap((s) => [`skill-status-${s.skill}`, `skill-score-${s.skill}`, `skill-counts-${s.skill}`]), ...a.skills.flatMap((s) => s.checks.map((c) => `evidence-ids-${c.id}`))]
    for (const id of ids) expect(testId(page, id), id).toBe(testId(fresh, id))
    expect(page).toContain('aria-label="Run replay"')
  })
  it('a damaged saved log is refused with reasons and not scored', () => {
    const page = decode(renderToStaticMarkup(<RunResults initialLogText="{ not a log" />))
    expect(page).toContain('This log cannot be read')
    expect(page).not.toContain('aria-label="Results"')
  })
  it('the developer tools have a Run results tab beside the map inspector and the replay', () => {
    const html = decode(renderToStaticMarkup(<App location={fixedHashLocation('#/dev/results')} />))
    for (const [tool, label] of [['map', 'Map inspector'], ['replay', 'Run replay']]) expect(html).toContain(`<a href="#/dev/${tool}">${label}</a>`)
    expect(html).toContain('<a href="#/dev/results" aria-current="page">Run results</a>')
  })
})
