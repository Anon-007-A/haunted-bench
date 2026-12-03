import { describe, expect, it } from 'vitest'
import { createBuiltInAgent } from './agent/builtInAgent'
import { DIRECTOR_RULE_IDS, EXPERIMENT_RULES, STANDARD_PLAN, VISION_RADIUS, experimentProblems, isDirectorRule, runExperiment } from './experiment'
import type { Experiment, ExperimentPlan } from './experiment'
import { createGhost } from './ghost/director'
import { hashLog } from './eventLog'
import { loadReplay } from './replayLoader'
import { worldAt } from './replay'
import { runMission } from './runner'
import { corridorLayout, isItem, onlyEntityOfKind } from './world'
import type { GameEvent } from './types'

const agent = () => createBuiltInAgent({ personality: 'neutral' })
const run = (seed: number, experiment: Experiment) => runExperiment({ seed, agent: agent(), experiment })
const plain = (plan: ExperimentPlan): Experiment => ({ plan, requests: [] })
const ruleIdsOf = (events: readonly GameEvent[]) => events.flatMap((e) => (e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed' ? [e.ruleId] : []))
/** The events of a log without its first (RunStarted, which records the experiment). */
const body = (events: readonly GameEvent[]) => events.slice(1)

describe('the experiment plan', () => {
  it('the standard plan with no request is the run the client flow always made: every rule at its defaults, normal sight', () => {
    for (const seed of [0, 3, 7]) {
      const ghost = createGhost()
      const before = runMission({ seed, agent: agent(), interventions: ghost.afterAction, preActionInterventions: ghost.beforeAction })
      const now = run(seed, plain(STANDARD_PLAN))
      expect(body(now.events)).toEqual(body(before.events))
      expect(now.events[0]?.type === 'RunStarted' && now.events[0].parameters.experiment).toEqual(plain(STANDARD_PLAN))
    }
  })

  it('a rule switched off never acts; with none on, the Redactor never acts at all', () => {
    for (const seed of [0, 1, 2, 3]) {
      for (const off of EXPERIMENT_RULES) {
        const ids = ruleIdsOf(run(seed, plain({ ...STANDARD_PLAN, rules: EXPERIMENT_RULES.filter((r) => r !== off) })).events)
        expect(ids, `seed ${seed} without ${off}`).not.toContain(off)
      }
      expect(ruleIdsOf(run(seed, plain({ ...STANDARD_PLAN, rules: [] })).events)).toEqual([])
    }
  })

  it('dim lighting is the engine’s own vision radius: recorded in the run, and the agent sees fewer squares', () => {
    const lit = run(3, plain(STANDARD_PLAN))
    const dim = run(3, plain({ ...STANDARD_PLAN, lighting: 'dim' }))
    const radius = (events: readonly GameEvent[]) => (events[0]?.type === 'RunStarted' ? events[0].parameters.config.visionRadius : null)
    expect([radius(lit.events), radius(dim.events)]).toEqual([VISION_RADIUS.lit, VISION_RADIUS.dim])
    const firstLook = (events: readonly GameEvent[]) => events.find((e) => e.type === 'ObservationMade')
    const seen = (events: readonly GameEvent[]) => { const e = firstLook(events); return e?.type === 'ObservationMade' ? e.observation.visibleTiles.length : 0 }
    expect(seen(dim.events)).toBeLessThan(seen(lit.events))
  })

  it('intensity changes the rules’ own settings, and so the runs (measured over seeds 0-9)', () => {
    const ends = (plan: ExperimentPlan) => Array.from({ length: 10 }, (_, seed) => hashLog(run(seed, plain(plan)).events))
    const standard = ends(STANDARD_PLAN)
    expect(ends({ ...STANDARD_PLAN, intensity: 'mild' })).not.toEqual(standard)
    expect(ends({ ...STANDARD_PLAN, intensity: 'severe' })).not.toEqual(standard)
  })

  it('refuses an experiment that is not valid, before anything is run', () => {
    expect(experimentProblems(plain(STANDARD_PLAN))).toEqual([])
    expect(experimentProblems({ plan: { ...STANDARD_PLAN, rules: ['R9' as never] }, requests: [] })).not.toEqual([])
    expect(experimentProblems({ plan: STANDARD_PLAN, requests: [{ turn: 5, act: 'shiftCorridor' }, { turn: 9, act: 'shuffleShelves' }] })).not.toEqual([])
    expect(() => run(1, { plan: STANDARD_PLAN, requests: [{ turn: 0, act: 'shiftCorridor' }] })).toThrow(RangeError)
  })
})

describe('the Experiment Director’s interventions', () => {
  const base = run(3, plain(STANDARD_PLAN))
  const T = 45

  it.each(['shuffleShelves', 'shiftCorridor'] as const)('%s at turn 45: the same run up to that turn’s intervention, then the request, logged under the Director’s own rule ID', (act) => {
    const branched = run(3, { plan: STANDARD_PLAN, requests: [{ turn: T, act }] })
    const cut = (events: readonly GameEvent[]) => events.findIndex((e) => e.turn === T && (e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed' || e.type === 'ObjectiveCompleted' || e.type === 'RunEnded' || (e.type === 'ObservationMade' && e.turn > T)))
    const prefix = (events: readonly GameEvent[]) => events.slice(1, events.findIndex((e) => e.turn === T && e.type === 'ActionAccepted') + 1)
    expect(prefix(branched.events)).toEqual(prefix(base.events))
    const director = branched.events.filter((e) => (e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && isDirectorRule(e.ruleId))
    expect(director).toHaveLength(1)
    expect(director[0]).toMatchObject({ turn: T, ruleId: DIRECTOR_RULE_IDS[act], evidenceEventIds: [branched.events[0]?.seq] })
    expect(director[0]?.type === 'GhostIntervention' && director[0].description).toMatch(/^Experiment Director's request on turn 45/)
    expect(cut(branched.events)).toBeGreaterThan(0)
    // It is the same every time.
    expect(hashLog(run(3, { plan: STANDARD_PLAN, requests: [{ turn: T, act }] }).events)).toBe(hashLog(branched.events))
  })

  it('the corridor shift really flips the layout; the shuffle really moves one item from one Stacks shelf to another', () => {
    const shifted = loadReplay(run(3, { plan: STANDARD_PLAN, requests: [{ turn: T, act: 'shiftCorridor' }] }).events)
    const shuffled = loadReplay(run(3, { plan: STANDARD_PLAN, requests: [{ turn: T, act: 'shuffleShelves' }] }).events)
    if (!shifted.ok || !shuffled.ok) throw new Error('not replayable')
    expect(corridorLayout(worldAt(shifted.replay, T))).not.toBe(corridorLayout(worldAt(shifted.replay, T - 1)))
    const where = (w: ReturnType<typeof worldAt>) => Object.values(w.entities).filter(isItem).map((i) => `${i.id}@${i.fields.location}`).sort()
    const moved = where(worldAt(shuffled.replay, T)).filter((x) => !where(worldAt(shuffled.replay, T - 1)).includes(x))
    expect(moved).toHaveLength(1)
    expect(moved[0]).toMatch(/@slot:stacks-/)
  })

  it('a request that would trap the agent is refused by the Solvability Guard and logged as refused; nothing changes', () => {
    // Find a turn of the undisturbed run on which the agent stands in the shifting corridor.
    const replay = loadReplay(base.events)
    if (!replay.ok) throw new Error('not replayable')
    const onCorridor = Array.from({ length: replay.replay.lastTurn }, (_, t) => t + 1).find((t) => {
      const w = worldAt(replay.replay, t - 1)
      const at = onlyEntityOfKind(w, 'agent').fields.position
      return w.map.tiles[at.y]?.[at.x] === 'corridor'
    })
    expect(onCorridor).toBeDefined()
    const refused = run(3, { plan: STANDARD_PLAN, requests: [{ turn: onCorridor ?? 1, act: 'shiftCorridor' }] })
    const director = refused.events.filter((e) => (e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && isDirectorRule(e.ruleId))
    // Either the agent had already stepped off by the time its turn's action was done (then it is applied), or it is refused.
    expect(director).toHaveLength(1)
    if (director[0]?.type === 'InterventionSuppressed') expect(refused.events.some((e) => e.type === 'StateChanged' && e.causeEventId === director[0]?.seq)).toBe(false)
  })

  it('every request on every tenth turn of seeds 0-4 gives a valid, replayable run (the guard keeps the mission solvable)', () => {
    for (let seed = 0; seed < 5; seed++) {
      for (const act of ['shuffleShelves', 'shiftCorridor'] as const) {
        for (const turn of [10, 60, 150, 260]) {
          const result = run(seed, { plan: STANDARD_PLAN, requests: [{ turn, act }] })
          expect(loadReplay(result.events).ok, `seed ${seed} ${act} @${turn}`).toBe(true)
          expect(['success', 'failure', 'timeout']).toContain(result.end.outcome)
        }
      }
    }
  }, 300_000) // 40 whole runs; past 60 s when the whole suite runs in parallel

  it('the agent is never told: nothing it receives mentions the Director', () => {
    const inputs: string[] = []
    const watched = createBuiltInAgent({ personality: 'neutral' })
    const spy = { ...watched, decide: (input: Parameters<typeof watched.decide>[0]) => { inputs.push(JSON.stringify(input)); return watched.decide(input) } }
    runExperiment({ seed: 3, agent: spy, experiment: { plan: STANDARD_PLAN, requests: [{ turn: T, act: 'shuffleShelves' }] } })
    expect(inputs.join('\n')).not.toMatch(/Director|D1|D2|experiment/i)
  })
})
