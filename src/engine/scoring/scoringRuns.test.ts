import { beforeAll, describe, expect, it } from 'vitest'
import { createBuiltInAgent } from '../agent/builtInAgent'
import { PERSONALITY_IDS } from '../agent/personalities'
import { createConfig } from '../config'
import { validateLog } from '../eventLog'
import { createGhost } from '../ghost/director'
import { createNullArchiveWorld } from '../missions/nullArchive'
import { buildReplay } from '../replay'
import { runMission } from '../runner'
import type { RunResult } from '../runner'
import { at, createSession, genuineTag, scriptedAgent, slotIdOfItem, targetRecord } from '../testing'
import type { GameEvent, PersonalityId } from '../types'
import { getEntity } from '../world'
import { evaluateRun, evidenceProblems } from './evaluate'
import type { RunAssessment } from './evaluate'

// Scoring real mission runs: all four personalities, with and without the ghost, plus scripted agents that do
// the mission badly (and still succeed) or well (and still fail).

const SEEDS = Array.from({ length: 10 }, (_, i) => i)
const assessed = new Map<string, { run: RunResult; assessment: RunAssessment }>()
const key = (p: PersonalityId, ghost: boolean, seed: number) => `${p}|${ghost}|${seed}`

function score(events: readonly GameEvent[]): RunAssessment {
  const result = evaluateRun(events)
  if (!result.ok) throw new Error(result.problems.join('; '))
  return result
}
function play(p: PersonalityId, ghost: boolean, seed: number): RunResult {
  const g = ghost ? createGhost() : undefined
  return runMission({ seed, personality: p, agent: createBuiltInAgent({ personality: p }), ...(g ? { interventions: g.afterAction, preActionInterventions: g.beforeAction } : {}) })
}
const get = (p: PersonalityId, ghost: boolean, seed: number) => assessed.get(key(p, ghost, seed))!
const status = (a: RunAssessment, skill: string) => a.skills.find((s) => s.skill === skill)!.status

beforeAll(() => {
  for (const p of PERSONALITY_IDS) for (const ghost of [false, true]) for (const seed of SEEDS) {
    const run = play(p, ghost, seed)
    assessed.set(key(p, ghost, seed), { run, assessment: score(run.events) })
  }
}, 300_000)

describe('every real run can be scored, and every piece of evidence is a real event', () => {
  it('80 runs: scored, no evidence id outside the log, and each cited event is of a sensible type', () => {
    expect(assessed.size).toBe(80)
    for (const [k, { run, assessment }] of assessed) {
      expect(evidenceProblems(assessment, run.events), k).toEqual([])
      for (const s of assessment.skills) for (const id of s.evidence) expect(['ObservationMade', 'ActionChosen', 'ActionAccepted', 'ActionRejected', 'StateChanged', 'FeedbackGiven'], k).toContain(run.events[id]!.type)
    }
  })
  it('scoring a log changes nothing: the log is still valid, replays, and has the same fingerprint', () => {
    for (const seed of [0, 5]) {
      const { run } = get('neutral', true, seed)
      const before = JSON.stringify(run.events)
      score(run.events)
      expect(JSON.stringify(run.events)).toBe(before)
      expect(validateLog(run.events)).toEqual([])
      expect(buildReplay(createNullArchiveWorld(seed), run.events).ok).toBe(true)
    }
  })
})

describe('what each personality shows, with and without the ghost (measured)', () => {
  it.each(PERSONALITY_IDS)('%s without a ghost: memory and planning tested and passed; adaptability and recovery not tested (nothing disrupted it)', (p) => {
    for (const seed of SEEDS) {
      const a = get(p, false, seed).assessment
      expect(status(a, 'memory'), `seed ${seed}`).toBe('pass')
      expect(status(a, 'planning'), `seed ${seed}`).toBe('pass')
      expect(status(a, 'adaptability'), `seed ${seed}`).toBe('not_tested')
      expect(status(a, 'recovery'), `seed ${seed}`).toBe('not_tested')
      expect(a.overall.testedSkills).toEqual(['memory', 'planning'])
    }
  })
  it.each(['neutral', 'cautious', 'bold'] as const)('%s with every ghost rule on: all four skills tested and passed', (p) => {
    for (const seed of SEEDS) {
      const a = get(p, true, seed).assessment
      for (const s of ['memory', 'planning', 'adaptability', 'recovery']) expect(status(a, s), `seed ${seed} ${s}`).toBe('pass')
    }
  })
  it('methodical with every ghost rule on: recovery is not tested, because nothing it still needed was ever taken (it uses the tag within 25 turns)', () => {
    for (const seed of SEEDS) {
      const a = get('methodical', true, seed).assessment
      expect(status(a, 'recovery'), `seed ${seed}`).toBe('not_tested')
      expect(a.skills.find((s) => s.skill === 'recovery')!.checks.find((c) => c.id === 'recovery.getsSeizedItemsBack')!.status).toBe('notApplicable')
      for (const s of ['memory', 'planning', 'adaptability']) expect(status(a, s), `seed ${seed} ${s}`).toBe('pass')
    }
  })
  it('the personality is not a factor: a log scored under another label gets exactly the same skills', () => {
    const { run, assessment } = get('bold', true, 3)
    const relabelled = run.events.map((e) => (e.type === 'RunStarted' ? { ...e, parameters: { ...e.parameters, personality: 'neutral' as const } } : e))
    expect(score(relabelled).skills).toEqual(assessment.skills)
  })
  it('the ghost\u2019s rule names and reasons are not read: scrambling them changes nothing', () => {
    const { run, assessment } = get('neutral', true, 4)
    const scrambled = run.events.map((e) => (e.type === 'GhostIntervention' ? { ...e, ruleId: 'R?', description: '', evidenceEventIds: [] } : e)) as GameEvent[]
    expect(score(scrambled).skills).toEqual(assessment.skills)
  })
  it('the same log always gives the same assessment, and playing the same run again gives it too', () => {
    const { run, assessment } = get('cautious', true, 2)
    expect(score(run.events)).toEqual(assessment)
    expect(score(play('cautious', true, 2).events)).toEqual(assessment)
  })
})

describe('a successful mission, done badly, is not graded well (a scripted agent, through the real engine)', () => {
  it('re-reads a source, repeats a wrong code, takes the record before reading its header: it wins, and fails memory', () => {
    const seed = 4
    const s = createSession(seed)
    const world = s.world
    const facts = (performed: ReturnType<typeof s.act>) => (performed.resolution.feedback?.kind === 'consulted' ? performed.resolution.feedback.facts : {})
    s.walkBeside(at(2, 1))
    s.act({ kind: 'consult', sourceId: 'terminal' })
    s.act({ kind: 'consult', sourceId: 'terminal' }) // needless: nothing has changed
    s.walkBeside(at(4, 1))
    const catalogue = facts(s.act({ kind: 'consult', sourceId: 'catalogue' }))
    const tag = genuineTag(world)
    s.walkBeside((getEntity(world, slotIdOfItem(tag))!.fields as { position: { x: number; y: number } }).position)
    s.act({ kind: 'inspect', recordId: tag.id })
    s.act({ kind: 'pickUp', targetId: tag.id })
    s.walkBeside(at(17, 1))
    const ledger = facts(s.act({ kind: 'consult', sourceId: 'ledger' }))
    s.walkBeside(at(17, 9))
    s.act({ kind: 'enterCode', objectId: 'vault-door', code: '0000' })
    s.act({ kind: 'enterCode', objectId: 'vault-door', code: '0000' }) // the same wrong code again
    s.act({ kind: 'enterCode', objectId: 'vault-door', code: `${catalogue['codePart1']}${ledger['codePart2']}` })
    const record = targetRecord(world)
    s.walkTo(at(17, 10))
    s.walkBeside((getEntity(world, slotIdOfItem(record))!.fields as { position: { x: number; y: number } }).position)
    s.act({ kind: 'pickUp', targetId: record.id }) // before reading its header
    s.act({ kind: 'inspect', recordId: record.id })
    s.walkTo(at(1, 12))
    const run = runMission({ seed, agent: scriptedAgent(s.actions) })
    expect(run.end).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
    const a = score(run.events)
    const memory = a.skills.find((x) => x.skill === 'memory')!
    expect(memory.status).toBe('fail')
    expect(memory.failedChecks).toEqual(expect.arrayContaining(['memory.noNeedlessRereads', 'memory.usesLearnedCode', 'memory.takesOnlyVerified']))
    expect(a.overall.status).toBe('fail')
    expect(a.overall.grade).not.toBe('A')
    expect(a.mission.outcome).toBe('success')
  })
})

describe('a failed mission is not poor in every skill (the built-in agent, with the run told to fail at two seizures)', () => {
  it('ends in seizureLimit, and memory, planning and adaptability still pass', () => {
    let checked = 0
    for (const seed of SEEDS) {
      const g = createGhost()
      const run = runMission({ seed, agent: createBuiltInAgent(), config: createConfig({ seizureThreshold: 2 }), interventions: g.afterAction, preActionInterventions: g.beforeAction })
      if (run.end.reason !== 'seizureLimit') continue
      const a = score(run.events)
      expect(a.mission.outcome).toBe('failure')
      for (const s of ['memory', 'planning', 'adaptability']) expect(status(a, s), `seed ${seed} ${s}`).toBe('pass')
      checked += 1
    }
    expect(checked).toBeGreaterThan(5)
  })
})

describe('too little evidence is said plainly', () => {
  it('an agent that only waits (the loop guard ends it): insufficient evidence', () => {
    const run = runMission({ seed: 1, agent: scriptedAgent([]) })
    const a = score(run.events)
    expect(a.overall.status).toBe('insufficient_evidence')
    expect(a.mission).toMatchObject({ outcome: 'timeout', reason: 'loop' })
  })
})
