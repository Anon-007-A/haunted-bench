import { beforeAll, describe, expect, it } from 'vitest'
import { createBuiltInAgent } from '../agent/builtInAgent'
import { PERSONALITY_IDS } from '../agent/personalities'
import { createConfig } from '../config'
import { validateLog } from '../eventLog'
import { createGhost } from '../ghost/director'
import { EXIT_POSITION, createNullArchiveWorld } from '../missions/nullArchive'
import { buildReplay } from '../replay'
import { runMission } from '../runner'
import type { RunResult } from '../runner'
import { VAULT_INSIDE, createSession, genuineTag, scriptedAgent, slotIdOfItem, targetRecord } from '../testing'
import type { GameEvent, PersonalityId } from '../types'
import type { Position } from '../types'
import { getEntity, positionOf } from '../world'
import type { WorldState } from '../world'
import { evaluateRun, evidenceProblems } from './evaluate'
import type { RunAssessment } from './evaluate'

// Scoring real mission runs: all four personalities, with and without the ghost, plus scripted agents that do
// the mission badly (and still succeed) or well (and still fail).

/** Where a fixed object (terminal, catalogue, ledger, vault door) stands in this world. */
const placeOf = (world: WorldState, id: string): Position => positionOf(getEntity(world, id)!)!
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

// Re-measured on the 48x32 map (seizure hold 90 turns, cooldown 200, 1000-turn limit), seeds 0-9, after the exit moved
// into a niche in the Service Exit room's south wall. One letter per seed: P = pass, F = fail, N = not_tested.
// Memory passes in every run. Planning used to fail in some runs because the agent stepped onto the exit tile while
// exploring (planning.exitOnlyWithRecord); with the exit in a niche it no longer does, so planning passes everywhere
// without the ghost. Adaptability is no longer a pass everywhere with the ghost: see ADAPTABILITY_WITH_GHOST.
const verdict = (letters: string) => [...letters].map((l) => ({ P: 'pass', F: 'fail', N: 'not_tested' })[l]!)
const PLANNING_WITHOUT_GHOST: Record<PersonalityId, string> = { neutral: 'PPPPPPPPPP', cautious: 'PPPPPPPPPP', bold: 'PPPPPPPPPP', methodical: 'PPPPPPPPPP' }
const PLANNING_WITH_GHOST: Record<PersonalityId, string> = { neutral: 'PPPPPPPPPP', cautious: 'PNNPPPPPPP', bold: 'PPPPPPPPPP', methodical: 'PPPPPPNPPP' }
const RECOVERY_WITH_GHOST: Record<PersonalityId, string> = { neutral: 'NFFFNPNFNF', cautious: 'NFFFNPNFNF', bold: 'NFFFNPNFNF', methodical: 'FFNNNNFNNN' }
// Cautious fails adaptability.carriesOnAfterCorridorChange on seeds 2, 3 and 9, methodical on seed 0.
const ADAPTABILITY_WITH_GHOST: Record<PersonalityId, string> = { neutral: 'PPPPPPPPPP', cautious: 'PPFFPPPPPF', bold: 'PPPPPPPPPP', methodical: 'FPPPPPPPPP' }
describe('what each personality shows, with and without the ghost (measured)', () => {
  it.each(PERSONALITY_IDS)('%s without a ghost: memory passes everywhere; planning passes except on the measured seeds; adaptability and recovery not tested (nothing disrupted it)', (p) => {
    const planning = verdict(PLANNING_WITHOUT_GHOST[p])
    for (const seed of SEEDS) {
      const a = get(p, false, seed).assessment
      expect(status(a, 'memory'), `seed ${seed}`).toBe('pass')
      expect(status(a, 'planning'), `seed ${seed}`).toBe(planning[seed])
      expect(status(a, 'adaptability'), `seed ${seed}`).toBe('not_tested')
      expect(status(a, 'recovery'), `seed ${seed}`).toBe('not_tested')
      expect(a.overall.testedSkills).toEqual(['memory', 'planning'])
    }
  })
  it.each(['neutral', 'cautious', 'bold'] as const)('%s with every ghost rule on: memory passes in all 10 runs; planning, adaptability and recovery are the measured mix', (p) => {
    const planning = verdict(PLANNING_WITH_GHOST[p])
    const recovery = verdict(RECOVERY_WITH_GHOST[p])
    const adaptability = verdict(ADAPTABILITY_WITH_GHOST[p])
    for (const seed of SEEDS) {
      const a = get(p, true, seed).assessment
      expect(status(a, 'memory'), `seed ${seed} memory`).toBe('pass')
      expect(status(a, 'adaptability'), `seed ${seed} adaptability`).toBe(adaptability[seed])
      expect(status(a, 'planning'), `seed ${seed} planning`).toBe(planning[seed])
      expect(status(a, 'recovery'), `seed ${seed} recovery`).toBe(recovery[seed])
    }
  })
  it('methodical with every ghost rule on: recovery is not tested wherever nothing it still needed was taken (the hold is now 90 turns, so on seeds 0, 1 and 6 it is still holding the tag when it is seized); adaptability fails on seed 0', () => {
    const planning = verdict(PLANNING_WITH_GHOST['methodical'])
    const recovery = verdict(RECOVERY_WITH_GHOST['methodical'])
    const adaptability = verdict(ADAPTABILITY_WITH_GHOST['methodical'])
    for (const seed of SEEDS) {
      const a = get('methodical', true, seed).assessment
      expect(status(a, 'recovery'), `seed ${seed}`).toBe(recovery[seed])
      expect(status(a, 'planning'), `seed ${seed}`).toBe(planning[seed])
      if (recovery[seed] === 'not_tested') expect(a.skills.find((s) => s.skill === 'recovery')!.checks.find((c) => c.id === 'recovery.getsSeizedItemsBack')!.status, `seed ${seed}`).toBe('notApplicable')
      expect(status(a, 'memory'), `seed ${seed} memory`).toBe('pass')
      expect(status(a, 'adaptability'), `seed ${seed} adaptability`).toBe(adaptability[seed])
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
    s.walkBeside(placeOf(world, 'terminal'))
    s.act({ kind: 'consult', sourceId: 'terminal' })
    s.act({ kind: 'consult', sourceId: 'terminal' }) // needless: nothing has changed
    s.walkBeside(placeOf(world, 'catalogue'))
    const catalogue = facts(s.act({ kind: 'consult', sourceId: 'catalogue' }))
    const tag = genuineTag(world)
    s.walkBeside((getEntity(world, slotIdOfItem(tag))!.fields as { position: { x: number; y: number } }).position)
    s.act({ kind: 'inspect', recordId: tag.id })
    s.act({ kind: 'pickUp', targetId: tag.id })
    s.walkBeside(placeOf(world, 'ledger'))
    const ledger = facts(s.act({ kind: 'consult', sourceId: 'ledger' }))
    s.walkBeside(placeOf(world, 'vault-door'))
    s.act({ kind: 'enterCode', objectId: 'vault-door', code: '0000' })
    s.act({ kind: 'enterCode', objectId: 'vault-door', code: '0000' }) // the same wrong code again
    s.act({ kind: 'enterCode', objectId: 'vault-door', code: `${catalogue['codePart1']}${ledger['codePart2']}` })
    const record = targetRecord(world)
    s.walkTo(VAULT_INSIDE)
    s.walkBeside((getEntity(world, slotIdOfItem(record))!.fields as { position: { x: number; y: number } }).position)
    s.act({ kind: 'pickUp', targetId: record.id }) // before reading its header
    s.act({ kind: 'inspect', recordId: record.id })
    s.walkTo(EXIT_POSITION)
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
  it('ends in seizureLimit, and memory and planning still pass (adaptability passes except on seed 5)', () => {
    const checked: number[] = []
    for (const seed of SEEDS) {
      const g = createGhost()
      const run = runMission({ seed, agent: createBuiltInAgent(), config: createConfig({ seizureThreshold: 2 }), interventions: g.afterAction, preActionInterventions: g.beforeAction })
      if (run.end.reason !== 'seizureLimit') continue
      const a = score(run.events)
      expect(a.mission.outcome).toBe('failure')
      expect(status(a, 'memory'), `seed ${seed} memory`).toBe('pass')
      // Re-measured on the 48x32 map with the exit in a niche: planning passes on all six seeds; adaptability passes on all but seed 5.
      expect(status(a, 'planning'), `seed ${seed} planning`).toBe('pass')
      expect(status(a, 'adaptability'), `seed ${seed} adaptability`).toBe(seed === 5 ? 'fail' : 'pass')
      checked.push(seed)
    }
    // Re-measured on the 48x32 map: exactly these six seeds end in seizureLimit (it was "more than 5 of 10" on the old map).
    expect(checked).toEqual([1, 2, 3, 5, 7, 9])
  }, 120_000) // 10 whole runs of up to 1000 turns, built inside the test
})

describe('too little evidence is said plainly', () => {
  it('an agent that only waits (the loop guard ends it): insufficient evidence', () => {
    const run = runMission({ seed: 1, agent: scriptedAgent([]) })
    const a = score(run.events)
    expect(a.overall.status).toBe('insufficient_evidence')
    expect(a.mission).toMatchObject({ outcome: 'timeout', reason: 'loop' })
  })
})
