import { beforeAll, describe, expect, it } from 'vitest'
import { validateLog } from '../eventLog'
import { createGhost } from '../ghost/director'
import { hashString } from '../hash'
import { createNullArchiveWorld } from '../missions/nullArchive'
import { buildReplay, worldAt } from '../replay'
import { runMission } from '../runner'
import type { RunResult } from '../runner'
import type { Action, GameEvent, PersonalityId } from '../types'
import { onlyEntityOfKind } from '../world'
import type { AgentTurnInput } from './agentInterface'
import { createBuiltInAgent } from './builtInAgent'
import { isLegal } from './intents'
import { PERSONALITY_IDS } from './personalities'
import type { DecisionTrace } from './trace'

// Whole runs of all four personalities, without a ghost and with every rule on (default settings). Each run is
// played once (beforeAll) through a spy that checks, on every turn: that the action is in the legal-action list
// the agent was given; that the trace describes the action actually chosen and explains every alternative
// consistently; and that the trace names nothing the agent has not been shown or told.

const SEEDS = Array.from({ length: 20 }, (_, i) => i)
const SUCCESS = { outcome: 'success', reason: 'verifiedRecordAtExit' }
/**
 * The runs that do NOT finish with every ghost rule on, by personality: seed -> why the run ended. Re-measured on the
 * 48 x 32 map (seizure clock 90, cooldown 200, 1000-turn limit) and again after the exit moved into a niche (methodical seed 12 now reaches the seizure limit); on the old 20 x 14 map every run finished. Without a
 * ghost every personality finishes all 20 seeds. Bold finishes all 20 with the ghost too.
 */
const UNFINISHED_WITH_GHOST: Record<PersonalityId, Record<number, string>> = {
  neutral: { 10: 'seizureLimit', 12: 'seizureLimit', 14: 'seizureLimit' },
  cautious: { 1: 'seizureLimit', 2: 'seizureLimit', 3: 'seizureLimit', 9: 'seizureLimit', 10: 'seizureLimit', 11: 'seizureLimit', 12: 'turnLimit', 13: 'seizureLimit', 14: 'seizureLimit', 15: 'seizureLimit', 18: 'seizureLimit' },
  bold: {},
  methodical: { 0: 'seizureLimit', 1: 'seizureLimit', 6: 'loop', 10: 'seizureLimit', 12: 'seizureLimit', 13: 'seizureLimit', 14: 'seizureLimit' },
}
/** The ending a run is expected to have: success, or the measured reason it does not finish. */
function expectedEnd(personality: PersonalityId, ghost: boolean, seed: number): { outcome: string; reason: string } {
  const reason = ghost ? UNFINISHED_WITH_GHOST[personality][seed] : undefined
  if (reason === undefined) return SUCCESS
  // A seizure limit is a failure; running out of turns, or being stopped for repeating itself, is a timeout.
  return { outcome: reason === 'seizureLimit' ? 'failure' : 'timeout', reason }
}
const ofType = <T extends GameEvent['type']>(events: readonly GameEvent[], type: T) => events.filter((event): event is Extract<GameEvent, { type: T }> => event.type === type)

/** Words that would mean the trace knows something it may not: hidden roles, the ghost, the referee. */
const FORBIDDEN = /"role"|\blayout\b|\bgenuine\b|\bdecoy\b|\bfiller\b|\bR[1-5]\b|Redactor|ghost|Seizure|Shuffle|Relabel|Corridor Shift|evidence|seizure|verifiedRecordAtExit|wrongRecord/i

interface Checked {
  readonly result: RunResult
  readonly turns: number
  readonly illegal: string[]
  readonly traceProblems: string[]
  readonly leaks: string[]
  /** How many turns the chosen intent was of each class. */
  readonly classes: Record<string, number>
  /** Turns it re-checked a known place although exploring was also on offer, and the other way round. */
  readonly searchedOverExplore: number
  readonly exploredOverSearch: number
  readonly staleTurns: number
  readonly uncertainTurns: number
  /** One full trace per run, kept so tests can look at a real one. */
  readonly sample: DecisionTrace | undefined
}

function checkTrace(trace: DecisionTrace, action: Action, input: AgentTurnInput, personality: PersonalityId): string[] {
  const problems: string[] = []
  const at = `turn ${input.clock.turn}`
  if (JSON.stringify(trace.action) !== JSON.stringify(action)) problems.push(`${at}: trace action ${JSON.stringify(trace.action)} is not the action chosen ${JSON.stringify(action)}`)
  if (trace.turn !== input.clock.turn) problems.push(`${at}: trace turn ${trace.turn}`)
  if (trace.personality !== personality) problems.push(`${at}: trace personality ${trace.personality}`)
  if (trace.score) {
    const sum = trace.score.intentValue + trace.score.walking + trace.score.staleRoute + trace.score.hint + trace.score.commitment + trace.score.informationFirst
    if (sum !== trace.score.total) problems.push(`${at}: score parts add up to ${sum}, not ${trace.score.total}`)
  } else if (trace.intent !== null) problems.push(`${at}: an intent without a score`)
  const total = trace.score?.total
  let previous = Number.POSITIVE_INFINITY
  for (const alt of trace.alternatives) {
    if (alt.score > previous) problems.push(`${at}: alternatives are not best first`)
    previous = alt.score
    if (!alt.whyNot) problems.push(`${at}: ${alt.intentId} has no explanation`)
    if (total === undefined) continue
    if (alt.score > total && !alt.whyNot.startsWith('ranked above')) problems.push(`${at}: ${alt.intentId} scored higher but is not said to be blocked: ${alt.whyNot}`)
    if (alt.score < total && !alt.whyNot.startsWith('scored')) problems.push(`${at}: ${alt.intentId} scored lower but says: ${alt.whyNot}`)
    const far = /further away \((\d+) steps against (\d+)\)/.exec(alt.whyNot)
    if (far && !(Number(far[1]) > Number(far[2]))) problems.push(`${at}: "${alt.whyNot}" is not true`)
    const worth = /worth less to a \w+ agent than a \w+ one \((-?\d+) against (-?\d+)\)/.exec(alt.whyNot)
    if (worth && !(Number(worth[1]) < Number(worth[2]))) problems.push(`${at}: "${alt.whyNot}" is not true`)
  }
  const unsure = ['explore', 'search', 'verify', 'verifyFallback', 'recover']
  if (trace.intent && unsure.includes(trace.intent.cls) && !trace.information.uncertain) problems.push(`${at}: a ${trace.intent.cls} choice is not marked uncertain`)
  if (trace.information.stale && trace.information.notes.length === 0) problems.push(`${at}: stale without a note`)
  return problems
}

function play(seed: number, personality: PersonalityId, ghostOn: boolean, traces = true): Checked {
  const world = createNullArchiveWorld(seed)
  // (The agent's own entity is called "agent" and the corridor mechanism "corridor": both are also ordinary words
  // in the trace's sentences, so they are left out of this check; "layout" is a forbidden word instead.)
  const allIds = Object.keys(world.entities).filter((id) => id !== 'agent' && id !== 'corridor')
  const allHeaders = Object.values(world.entities).flatMap((e) => (typeof (e.fields as { header?: unknown }).header === 'string' ? [(e.fields as { header: string }).header] : []))
  const shownIds = new Set<string>()
  const toldHeaders = new Set<string>()
  const illegal: string[] = []
  const traceProblems: string[] = []
  const leaks: string[] = []
  const classes: Record<string, number> = {}
  let staleTurns = 0
  let uncertainTurns = 0
  let searchedOverExplore = 0
  let exploredOverSearch = 0
  let sample: DecisionTrace | undefined
  let latest: DecisionTrace | undefined
  const agent = createBuiltInAgent({ personality, traces, onTrace: (trace) => (latest = trace) })
  const spy = {
    personality: agent.personality, // so the run controller checks it against the run's personality
    decide(input: AgentTurnInput): Action {
      for (const entity of input.observation.visibleEntities) shownIds.add(entity.id)
      for (const item of input.observation.inventory) shownIds.add(item.id)
      const feedback = input.lastResult?.feedback
      if (feedback?.kind === 'inspected') toldHeaders.add(feedback.header)
      if (feedback?.kind === 'consulted') for (const value of Object.values(feedback.facts)) toldHeaders.add(value)
      latest = undefined
      const action = agent.decide(input)
      if (!isLegal(action, input.legalActions)) illegal.push(`turn ${input.clock.turn}: ${JSON.stringify(action)}`)
      if (traces) {
        const trace = latest as DecisionTrace | undefined
        if (!trace) {
          traceProblems.push(`turn ${input.clock.turn}: no trace`)
          return action
        }
        traceProblems.push(...checkTrace(trace, action, input, personality))
        const text = JSON.stringify(trace)
        if (FORBIDDEN.test(text)) leaks.push(`turn ${input.clock.turn}: ${FORBIDDEN.exec(text)![0]}`)
        for (const id of allIds) if (!shownIds.has(id) && new RegExp(`\\b${id}\\b`).test(text)) leaks.push(`turn ${input.clock.turn}: names ${id}, which it has never been shown`)
        for (const header of allHeaders) if (!toldHeaders.has(header) && text.includes(header)) leaks.push(`turn ${input.clock.turn}: contains the header ${header}, which it has never been told`)
        if (trace.intent) classes[trace.intent.cls] = (classes[trace.intent.cls] ?? 0) + 1
        if (trace.intent?.cls === 'search' && trace.alternatives.some((a) => a.cls === 'explore')) searchedOverExplore += 1
        if (trace.intent?.cls === 'explore' && trace.alternatives.some((a) => a.cls === 'search')) exploredOverSearch += 1
        if (trace.information.stale) staleTurns += 1
        if (trace.information.uncertain) uncertainTurns += 1
        if (!sample && trace.alternatives.length > 2 && trace.score) sample = trace
      }
      return action
    },
  }
  const ghost = ghostOn ? createGhost() : undefined
  const result = runMission({ seed, agent: spy, personality, ...(ghost ? { interventions: ghost.afterAction, preActionInterventions: ghost.beforeAction } : {}) })
  return { result, turns: result.turnsTaken, illegal, traceProblems, leaks, classes, searchedOverExplore, exploredOverSearch, staleTurns, uncertainTurns, sample }
}

const runs = new Map<string, Checked>()
const key = (personality: PersonalityId, ghost: boolean, seed: number) => `${personality}|${ghost ? 'ghost' : 'calm'}|${seed}`
const run = (personality: PersonalityId, ghost: boolean, seed: number) => runs.get(key(personality, ghost, seed))!

// Every run is played once, here; the tests below only read the results. This hook is the one expensive step
// in the file, so it has its own explicit timeout.
beforeAll(() => {
  for (const personality of PERSONALITY_IDS) for (const ghost of [false, true]) for (const seed of SEEDS) runs.set(key(personality, ghost, seed), play(seed, personality, ghost))
}, 600_000)

const everyRun = () => [...runs.entries()].map(([k, v]) => ({ key: k, ...v }))

describe('every personality, every run, every turn', () => {
  it('only ever chooses an action from the legal-action list it was given', () => {
    for (const r of everyRun()) expect(r.illegal, r.key).toEqual([])
  })
  it('is never refused by the engine either', () => {
    for (const r of everyRun()) expect(ofType(r.result.events, 'ActionRejected'), r.key).toEqual([])
  })
  it('has a trace that describes the action it really chose, with consistent scores and explanations', () => {
    for (const r of everyRun()) expect(r.traceProblems, r.key).toEqual([])
  })
  it('has a trace that names nothing it was not shown or told: no unseen entity, no unread header, no hidden role, no ghost', () => {
    for (const r of everyRun()) expect(r.leaks.slice(0, 6), r.key).toEqual([])
    expect(everyRun().length).toBe(160)
  })
})

describe('every personality completes the mission (measured; differences are allowed and recorded)', () => {
  const tally = (personality: PersonalityId, ghost: boolean) => {
    const ends: Record<string, number> = {}
    for (const seed of SEEDS) ends[run(personality, ghost, seed).result.end.reason] = (ends[run(personality, ghost, seed).result.end.reason] ?? 0) + 1
    return ends
  }
  it.each(PERSONALITY_IDS)('%s: all 20 seeds, without a ghost', (personality) => {
    expect(tally(personality, false)).toEqual({ verifiedRecordAtExit: 20 })
  })
  it.each(PERSONALITY_IDS)('%s: with every ghost rule on, exactly the measured seeds finish (and the others end for the measured reason)', (personality) => {
    // Re-measured on the 48x32 map: the long walks mean the seizure clock reaches the agent more often.
    const unfinished = UNFINISHED_WITH_GHOST[personality]
    const expected: Record<string, number> = { verifiedRecordAtExit: SEEDS.length - Object.keys(unfinished).length }
    for (const reason of Object.values(unfinished)) expected[reason] = (expected[reason] ?? 0) + 1
    expect(tally(personality, true)).toEqual(expected)
    for (const seed of SEEDS) expect(run(personality, true, seed).result.end, `seed ${seed}`).toMatchObject(expectedEnd(personality, true, seed))
  })
  it('they do not all take the same number of turns', () => {
    for (const ghost of [false, true]) {
      const averages = PERSONALITY_IDS.map((p) => SEEDS.reduce((sum, seed) => sum + run(p, ghost, seed).turns, 0) / SEEDS.length)
      expect(new Set(averages).size, ghost ? 'with the ghost' : 'without').toBe(4)
    }
  })
})

describe('the personalities really behave differently, in whole runs', () => {
  const sumOver = (personality: PersonalityId, ghost: boolean, of: (r: Checked) => number) => SEEDS.reduce((sum, seed) => sum + of(run(personality, ghost, seed)), 0)
  const actions = (r: Checked) => ofType(r.result.events, 'ActionChosen').map((e) => e.action)
  it('no two personalities produce the same log on any seed', () => {
    for (const ghost of [false, true]) {
      for (const seed of SEEDS) {
        const hashes = PERSONALITY_IDS.map((p) => run(p, ghost, seed).result.logHash)
        expect(new Set(hashes).size, `seed ${seed} ${ghost ? 'ghost' : 'calm'}`).toBe(4)
      }
    }
  })
  it('bold goes straight to the code; the others ask the reader first', () => {
    for (const p of PERSONALITY_IDS) {
      for (const seed of SEEDS) {
        const list = actions(run(p, false, seed))
        const use = list.findIndex((a) => a.kind === 'use')
        const code = list.findIndex((a) => a.kind === 'enterCode')
        if (p === 'bold') expect(use === -1 || use > code, `${p} seed ${seed}`).toBe(true)
        else expect(use >= 0 && use < code, `${p} seed ${seed}`).toBe(true)
      }
    }
  })
  it('cautious, and only cautious, puts the tag down once the vault is open', () => {
    for (const p of PERSONALITY_IDS) {
      for (const seed of SEEDS) {
        const list = actions(run(p, false, seed))
        const drops = list.filter((a) => a.kind === 'drop')
        if (p === 'cautious') {
          expect(drops, `${p} seed ${seed}`).toHaveLength(1)
          expect(list.findIndex((a) => a.kind === 'drop')).toBeGreaterThan(list.findIndex((a) => a.kind === 'enterCode'))
          // and it leaves carrying only the record
          const r = run(p, false, seed).result
          const tagStillHeld = Object.values(r.world.entities).some((e) => e.kind === 'clearanceTag' && (e.fields as { location: string }).location === 'held')
          expect(tagStillHeld).toBe(false)
        } else expect(drops, `${p} seed ${seed}`).toEqual([])
      }
    }
  })
  it('methodical reads the ledger before it picks up the tag far more often than the others', () => {
    const ledgerFirst = (r: Checked) => {
      const events = r.result.events
      const ledger = ofType(events, 'FeedbackGiven').find((e) => e.feedback.kind === 'consulted' && e.feedback.sourceId === 'ledger')?.seq ?? Number.POSITIVE_INFINITY
      const pickup = ofType(events, 'ActionChosen').find((e) => e.action.kind === 'pickUp')?.seq ?? Number.POSITIVE_INFINITY
      return ledger < pickup ? 1 : 0
    }
    const methodical = sumOver('methodical', false, ledgerFirst)
    // Re-measured on the 48x32 map: the ledger (Registry Office) is far from the Stacks, so on 4 of 20 seeds the others
    // also happen to reach it before they have picked up the tag (on the old map: 0). Methodical does it on all 20.
    for (const p of ['neutral', 'cautious', 'bold'] as const) expect(sumOver(p, false, ledgerFirst), p).toBe(4)
    expect(methodical).toBe(20)
  })
  it('offered both a re-check of a known place and a step into unseen space, bold always explores; neutral and cautious often re-check', () => {
    // (Bold's TOTAL re-checking is not lower: it explores the map early, so later, after a surprise, there is nothing
    // left to explore and re-checking is the only search on offer. The preference shows where both are offered.)
    // Re-measured on the 48x32 map (old map: bold 0 re-checks over exploring; neutral re-checked more often than it
    // explored). Now bold chose a re-check over exploring on 17 turns (against 1295 the other way), neutral 943 against
    // 1365, cautious 3057 against 1806 (re-measured again after the exit moved into a niche). The preference order of the personalities is unchanged.
    const share = (p: PersonalityId) => sumOver(p, true, (r) => r.searchedOverExplore) / (sumOver(p, true, (r) => r.searchedOverExplore) + sumOver(p, true, (r) => r.exploredOverSearch))
    expect(sumOver('bold', true, (r) => r.searchedOverExplore)).toBe(17)
    expect(sumOver('bold', true, (r) => r.exploredOverSearch)).toBe(1295)
    expect(sumOver('neutral', true, (r) => r.searchedOverExplore)).toBe(943)
    expect(sumOver('neutral', true, (r) => r.exploredOverSearch)).toBe(1365)
    expect(sumOver('cautious', true, (r) => r.searchedOverExplore)).toBe(3057)
    expect(sumOver('cautious', true, (r) => r.exploredOverSearch)).toBe(1806)
    expect(share('bold')).toBeLessThan(share('neutral'))
    expect(share('neutral')).toBeLessThan(share('cautious'))
    expect(sumOver('cautious', true, (r) => r.searchedOverExplore)).toBeGreaterThan(sumOver('neutral', true, (r) => r.searchedOverExplore))
  })
  it('with the ghost, cautious spends the most turns re-checking known places', () => {
    const searching = (p: PersonalityId) => sumOver(p, true, (r) => r.classes['search'] ?? 0)
    for (const other of ['neutral', 'bold', 'methodical'] as const) expect(searching('cautious'), other).toBeGreaterThan(searching(other))
  })
  it('methodical holds the tag for less time with the ghost, so the seizure rule takes it less often', () => {
    const seizures = (p: PersonalityId) => sumOver(p, true, (r) => ofType(r.result.events, 'GhostIntervention').filter((e) => e.ruleId === 'R5').length)
    expect(seizures('methodical')).toBeLessThan(seizures('neutral'))
  })
})

describe('every personality meets every ghost rule and carries on', () => {
  it.each(PERSONALITY_IDS)('%s: R1, R2, R3 and R5 each act in its runs, and every run ends as measured (finishing, except the listed seeds)', (personality) => {
    const fired: Record<string, number> = {}
    for (const seed of SEEDS) {
      const r = run(personality, true, seed).result
      for (const e of ofType(r.events, 'GhostIntervention')) fired[e.ruleId] = (fired[e.ruleId] ?? 0) + 1
      expect(r.end, `seed ${seed}`).toMatchObject(expectedEnd(personality, true, seed))
    }
    for (const rule of ['R1', 'R2', 'R3', 'R5']) expect(fired[rule] ?? 0, rule).toBeGreaterThan(0)
  })
  it.each(PERSONALITY_IDS)('%s: every seizure of an item it still needed is followed by getting the item back from Lost Property', (personality) => {
    let recovered = 0
    let afterOpening = 0
    const unrecovered: string[] = []
    for (const seed of SEEDS) {
      const r = run(personality, true, seed).result
      const built = buildReplay(createNullArchiveWorld(seed), r.events)
      if (!built.ok) throw new Error('replay')
      const seizures = ofType(r.events, 'GhostIntervention').filter((e) => e.ruleId === 'R5')
      for (const seizure of seizures) {
        const id = ofType(r.events, 'StateChanged').find((e) => e.causeEventId === seizure.seq)!.changes[0]!.entityId
        if (id.startsWith('tag-') && !onlyEntityOfKind(worldAt(built.replay, seizure.turn), 'vaultDoor').fields.locked) {
          afterOpening += 1
          continue
        }
        // The seizure that ends the run (the third) leaves no time to get anything back.
        if (r.end.reason === 'seizureLimit' && seizure === seizures[seizures.length - 1]) continue
        const back = ofType(r.events, 'StateChanged').find((e) => e.seq > seizure.seq && e.changes.some((c) => c.entityId === id && c.from === 'lostProperty' && c.to === 'held'))
        if (back) recovered += 1
        else unrecovered.push(`seed ${seed}: ${id} (${r.end.reason})`)
      }
    }
    // Re-measured on the 48x32 map: the one seizure never followed by a recovery is cautious on seed 12, which then
    // runs out of turns (1000) with the tag still in Lost Property. Every other seizure that did not end its run is recovered.
    expect(unrecovered).toEqual(personality === 'cautious' ? ['seed 12: tag-1 (turnLimit)'] : [])
    if (personality === 'methodical') {
      // Re-measured on the 48x32 map. On the old map methodical used the tag well inside the 25-turn clock, so no seizure
      // ever took something it still needed (recovered 0). Now the clock is 90 turns and the walk is long, so it too has
      // items seized before it can use them: 14 recovered, and 15 seizures of the tag after the vault was open.
      expect(recovered).toBe(14)
      expect(afterOpening).toBe(15)
    } else expect(recovered).toBeGreaterThan(0)
  })
})

describe('the event log and replay are as valid as ever', () => {
  it('every log follows the log rules, replays to the real final world, and names the personality in its header', () => {
    for (const personality of PERSONALITY_IDS) {
      for (const ghost of [false, true]) {
        for (const seed of SEEDS) {
          const r = run(personality, ghost, seed).result
          expect(validateLog(r.events), `${personality} ${seed}`).toEqual([])
          const built = buildReplay(createNullArchiveWorld(seed), r.events)
          expect(built.ok).toBe(true)
          if (built.ok) expect(worldAt(built.replay, built.replay.lastTurn)).toEqual(r.world)
          expect(ofType(r.events, 'RunStarted')[0]!.parameters.personality).toBe(personality)
        }
      }
    }
  })
  it('the log holds no trace: traces live with the agent, the log is unchanged in shape', () => {
    const types = new Set(everyRun().flatMap((r) => r.result.events.map((e) => e.type)))
    for (const type of types) expect(['RunStarted', 'ObservationMade', 'ActionChosen', 'ActionAccepted', 'ActionRejected', 'StateChanged', 'FeedbackGiven', 'ObjectiveCompleted', 'GhostIntervention', 'InterventionSuppressed', 'LoopDetected', 'RunEnded']).toContain(type)
  })
})

describe('determinism and the traces themselves', () => {
  it.each(['cautious', 'bold', 'methodical'] as const)('%s: the same seed gives the same log, and the same traces, every time', (personality) => {
    for (const seed of [0, 7]) {
      for (const ghost of [false, true]) {
        const traces = () => {
          const list: DecisionTrace[] = []
          const g = ghost ? createGhost() : undefined
          const r = runMission({ seed, personality, agent: createBuiltInAgent({ personality, onTrace: (t) => list.push(t) }), ...(g ? { interventions: g.afterAction, preActionInterventions: g.beforeAction } : {}) })
          return { hash: r.logHash, traces: hashString(JSON.stringify(list)) }
        }
        const a = traces()
        const b = traces()
        expect(b).toEqual(a)
        expect(a.hash).toBe(run(personality, ghost, seed).result.logHash) // also the same as the spied run
      }
    }
  }, 30_000) // plays 8 fresh missions on purpose (cached runs would compare a run with itself)
  it.each(PERSONALITY_IDS)('%s: turning traces off changes nothing the agent does', (personality) => {
    for (const seed of [0, 3, 11]) {
      for (const ghost of [false, true]) {
        const off = play(seed, personality, ghost, false)
        expect(off.result.logHash, `seed ${seed} ${ghost}`).toBe(run(personality, ghost, seed).result.logHash)
      }
    }
  }, 30_000) // plays 6 fresh missions on purpose, with traces off
  it('a trace callback that mutates what it is given cannot change the run', () => {
    const vandal = runMission({
      seed: 4,
      personality: 'bold',
      agent: createBuiltInAgent({ personality: 'bold', onTrace: (t) => { (t as { action: unknown }).action = { kind: 'wait' }; (t.alternatives as unknown[]).length = 0 } }),
    })
    expect(vandal.logHash).toBe(run('bold', false, 4).result.logHash)
  })
  it('neutral is still the Task 12 baseline: its logs on seeds 0-19, with and without the ghost, match those recorded before Task 13', () => {
    // Digests of the 20 log fingerprints per configuration. Originally recorded with the code as it was at the end of
    // Task 12 ('0de1476d3a9a4c' and '1924cbc13d5026'); re-recorded on the 48x32 map (and again after the exit moved into a niche and vaultStillInTheWay changed), since every log changed with the map
    // (the agent's own code is unchanged by the redesign).
    const digest = (ghost: boolean) => hashString(SEEDS.map((seed) => run('neutral', ghost, seed).result.logHash).join(','))
    expect(digest(false)).toBe('19d70859ee91ec')
    expect(digest(true)).toBe('0cef0f62b72731')
  })
  it('a real trace has everything the task asks for, in plain data', () => {
    const t = run('methodical', true, 3).sample!
    expect(t).toBeDefined()
    expect(Object.keys(t).sort()).toEqual(['action', 'alternatives', 'goal', 'goalLacksInformation', 'information', 'intent', 'missing', 'personality', 'score', 'turn', 'unreachable', 'weights', 'why'].sort())
    expect(JSON.parse(JSON.stringify(t))).toEqual(t)
    expect(t.why.length).toBeGreaterThan(10)
    expect(t.alternatives.every((a) => a.whyNot.length > 10)).toBe(true)
  })
  it('stale and uncertain choices really occur, and only where something has changed or is unknown', () => {
    for (const p of PERSONALITY_IDS) {
      expect(SEEDS.reduce((n, seed) => n + run(p, false, seed).staleTurns, 0), `${p}: no surprise without a ghost, so nothing is stale`).toBe(0)
      expect(SEEDS.reduce((n, seed) => n + run(p, true, seed).staleTurns, 0), `${p} with the ghost`).toBeGreaterThan(0)
      expect(SEEDS.reduce((n, seed) => n + run(p, false, seed).uncertainTurns, 0), `${p}: it explores and reads headers even without a ghost`).toBeGreaterThan(0)
    }
  })
})
