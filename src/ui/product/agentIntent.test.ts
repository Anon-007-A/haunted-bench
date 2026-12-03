import { describe, expect, it } from 'vitest'
import { STANDARD_PLAN, commandsOf, createBuiltInAgent, createLiveExperiment, loadReplay, resimulate } from '../../engine'
import type { DecisionTrace, ExperimentPlan, PersonalityId, Replay } from '../../engine'
import { buildAgentView } from '../agentViewModel'
import { MISSING_WORDS, PHRASES, SOURCE_WORDS, readIntent } from './agentIntent'
import { ROOM_TITLES } from './archiveRooms'
import { agentKnows, decisionPoints } from './decisionPoints'

// The agent's intention, what it knows and the turns that matter, as the client reads them: only the agent's own
// belief, in fixed phrases. Measured on real runs with every Redactor rule on (the standard plan).

const INTENT_SOURCE = Object.values(import.meta.glob<string>('./agentIntent.ts', { query: '?raw', import: 'default', eager: true }))[0] ?? ''
const POINTS_SOURCE = Object.values(import.meta.glob<string>('./decisionPoints.ts', { query: '?raw', import: 'default', eager: true }))[0] ?? ''
const LEAK = /tag-\d|record-\d|folder-\d|lost-property|stacks-[A-C]\d|vault-V\d|genuine|decoy|filler|\btarget\b|NA-0417-|CL2-|\b\d{4}\b(?<!0417)|\b(37|58|72|14|09|46|81|63)\b/i

interface Run {
  readonly replay: Replay
  readonly traces: ReadonlyMap<number, DecisionTrace>
}
function runOf(seed: number, personality: PersonalityId = 'neutral', plan: ExperimentPlan = STANDARD_PLAN): Run {
  const traces = new Map<number, DecisionTrace>()
  const live = createLiveExperiment({ seed, agent: createBuiltInAgent({ personality, onTrace: (t) => traces.set(t.turn, t) }), plan })
  while (!live.ended) live.step()
  const replay = loadReplay(live.events())
  if (!replay.ok) throw new Error('not replayable')
  return { replay: replay.replay, traces }
}

const ROOMS = new Set([...Object.values(ROOM_TITLES).map((r) => r.title), 'the archive'])
const SLOT_VALUES: Readonly<Record<string, (v: string) => boolean>> = {
  room: (v) => ROOMS.has(v),
  source: (v) => Object.values(SOURCE_WORDS).includes(v),
  kind: (v) => v === 'clearance tag' || v === 'record' || v === 'item',
  plate: (v) => /^[A-Z]\d$/.test(v),
  missing: (v) => (Object.values(MISSING_WORDS) as string[]).includes(v),
}

// Twenty runs, every turn: seeds 0-19 with the neutral agent, and seeds 0-4 with each other personality.
const RUNS: { name: string; run: Run }[] = [
  ...Array.from({ length: 20 }, (_, seed) => ({ name: `neutral ${seed}`, run: runOf(seed) })),
  ...(['cautious', 'bold', 'methodical'] as const).flatMap((p) => [0, 1, 2, 3, 4].map((seed) => ({ name: `${p} ${seed}`, run: runOf(seed, p) }))),
]

describe('the agent’s intention, as the client reads it', () => {
  it('on every turn of 35 runs: a fixed phrase, slots only from the closed vocabulary, nothing hidden', () => {
    const used = new Map<string, number>()
    let lines = 0
    for (const { name, run } of RUNS) {
      for (let turn = 1; turn <= run.replay.lastTurn; turn++) {
        const reading = readIntent(run.traces.get(turn) ?? null, buildAgentView(run.replay, turn))
        if (!reading) continue
        lines += 1
        used.set(reading.phrase, (used.get(reading.phrase) ?? 0) + 1)
        expect(reading.line, `${name} turn ${turn}`).not.toMatch(LEAK)
        for (const [key, value] of Object.entries(reading.slots)) expect(SLOT_VALUES[key]?.(value), `${name} turn ${turn} ${key}=${value}`).toBe(true)
        expect(reading.line).toBe(PHRASES[reading.phrase].replace(/\{(\w+)\}/g, (_, k: string) => reading.slots[k] ?? ''))
      }
    }
    expect(lines).toBeGreaterThan(10000)
    expect([...used.keys()].sort()).toEqual(expect.arrayContaining(['collect', 'collectLost', 'exit', 'exploreForSource', 'exploreForTag', 'read', 'recover', 'search', 'unlock', 'unlockGo', 'verify', 'verifyFallback']))
    // Generic lines are rare: exploring is almost always "for" something its goal lacks or needs.
    const exploring = ['exploreForSource', 'exploreForTag', 'exploreForDoor', 'exploreForRecord', 'exploreForExit', 'explore'].reduce((n, p) => n + (used.get(p) ?? 0), 0)
    expect((used.get('explore') ?? 0) / exploring).toBeLessThan(0.02)
  }, 600_000)

  it('names a shelf, an item’s kind or a source only when the agent can see that square right now', () => {
    const { replay, traces } = RUNS[3]?.run as Run
    for (let turn = 1; turn <= replay.lastTurn; turn++) {
      const trace = traces.get(turn)
      const view = buildAgentView(replay, turn)
      const reading = readIntent(trace ?? null, view)
      const target = trace?.intent?.target
      if (!reading || !target) continue
      const cell = view.cells[target.y * view.width + target.x]
      if ('plate' in reading.slots) expect(cell?.sight).toBe('visible')
      if ('source' in reading.slots) expect(cell?.sight === 'visible' && cell.cell?.marker).toBeTruthy()
    }
  })

  it('what the goal still lacks is named by kind only, from the trace’s claim names, never their values', () => {
    const { traces } = RUNS[3]?.run as Run
    for (const trace of traces.values()) for (const m of trace.missing) expect(['tagHeader', 'tagSlot', 'codePart1', 'codePart2', 'recordHeader', 'recordLabel']).toContain(m)
  })

  it('reads only the trace and the agent view: no world, replay, log or engine values, and never the trace’s free text', () => {
    const imports = [...INTENT_SOURCE.matchAll(/^import (type )?.*from\s+'([^']+)'/gm)].map((m) => ({ type: Boolean(m[1]), path: m[2] ?? '' }))
    for (const i of imports.filter((x) => /engine/.test(x.path))) expect(i, i.path).toEqual({ type: true, path: '../../engine' })
    const code = INTENT_SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    expect(code).not.toMatch(/\.reason\b|\.why\b|\.id\b(?!\s*===)|world|replay|entities/)
  })
})

describe('what the agent knows, and its decision points', () => {
  it('every decision point and every line of what it knows, on every run: fixed words, nothing hidden', () => {
    for (const { name, run } of RUNS) {
      for (const point of decisionPoints(run.replay, run.traces)) expect(point.line, `${name} turn ${point.turn}`).not.toMatch(LEAK)
      for (const turn of [1, Math.floor(run.replay.lastTurn / 2), run.replay.lastTurn]) for (const line of agentKnows(run.replay, turn)) expect(line, `${name} turn ${turn}`).not.toMatch(LEAK)
    }
  }, 600_000)

  it('decision points read only the agent-facing log and the traces: no world, no entity truth', () => {
    const code = POINTS_SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    expect(code).not.toMatch(/worldAt|\.worlds\b|initialWorld|\.entities\b|\.role\b|\.header\b/)
  })

  it('walking is never a decision point; each point has a reason the agent itself could see', () => {
    const majors: number[] = []
    for (const { name, run } of RUNS.slice(0, 20)) {
      const points = decisionPoints(run.replay, run.traces)
      for (const p of points) {
        expect(p.kinds.length, `${name} turn ${p.turn}`).toBeGreaterThan(0)
        if (p.kinds.every((k) => k === 'commit' || k === 'retarget')) expect(run.traces.get(p.turn)?.intent?.cls).not.toBe('explore')
      }
      // Points are a small share of turns; major ones (worth stopping for) fewer still, never closer than 4 turns unless urgent.
      // Measured over these 20 runs: all points at most about one turn in six, major ones about one in twenty-five.
      expect(points.length / run.replay.lastTurn, name).toBeLessThan(0.2)
      const major = points.filter((p) => p.major)
      expect(major.length / run.replay.lastTurn, name).toBeLessThan(0.06)
      majors.push(major.length)
      for (let i = 1; i < major.length; i++) {
        const p = major[i] as (typeof major)[number]
        if (!p.kinds.includes('loss') && !p.kinds.includes('goal')) expect(p.turn - (major[i - 1]?.turn ?? 0), `${name} turn ${p.turn}`).toBeGreaterThan(3)
      }
    }
    // A typical run has between 12 and 25 points worth stopping for.
    majors.sort((a, b) => a - b)
    expect(majors[10]).toBeGreaterThanOrEqual(12)
    expect(majors[10]).toBeLessThanOrEqual(25)
  })

  it('seed 3 (neutral, every rule on): the measured decision points', () => {
    const { replay, traces } = RUNS[3]?.run as Run
    const points = decisionPoints(replay, traces)
    expect(points.filter((p) => p.major).map((p) => `${p.turn}:${p.kinds.join('+')}`)).toEqual([
      '21:room', '41:room', '48:commit+pickup', '76:room', '91:room', '99:room', '139:loss', '167:room', '202:commit', '221:commit', '266:commit',
      '361:room', '367:commit+pickup', '412:goal', '431:commit+pickup', '432:goal+commit', '458:loss',
    ])
    expect(points.find((p) => p.turn === 48)?.line).toBe('Taking the clearance tag it has checked, from shelf B1. Took it.')
    expect(points.find((p) => p.turn === 139)?.line).toBe('Something it was carrying is gone.')
    expect(points.find((p) => p.turn === 172)?.line).toBe('Read the Registry Ledger.')
    expect(agentKnows(replay, 300)).toEqual(['Has read the Index Terminal, the Card Catalogue, the Registry Ledger.', 'Has read the headers of 4 items.', 'Carries nothing.'])
  })

  it('deterministic: the same seed and commands give the same intent lines and decision points, live or re-simulated', () => {
    const plan: ExperimentPlan = { rules: [], intensity: 'standard', lighting: 'lit' }
    const traces = new Map<number, DecisionTrace>()
    const live = createLiveExperiment({ seed: 3, agent: createBuiltInAgent({ personality: 'neutral', onTrace: (t) => traces.set(t.turn, t) }), plan })
    while (!live.ended) {
      if (live.turn === 295) live.command({ act: 'shiftCorridor' })
      live.step()
    }
    const again = new Map<number, DecisionTrace>()
    const re = resimulate({ seed: 3, agent: createBuiltInAgent({ personality: 'neutral', onTrace: (t) => again.set(t.turn, t) }), plan, commands: commandsOf(live.events()) })
    const a = loadReplay(live.events()), b = loadReplay(re.events())
    if (!a.ok || !b.ok) throw new Error('not replayable')
    expect(decisionPoints(b.replay, again)).toEqual(decisionPoints(a.replay, traces))
    for (const turn of [50, 296, 297, 300, a.replay.lastTurn]) expect(readIntent(again.get(turn) ?? null, buildAgentView(b.replay, turn))).toEqual(readIntent(traces.get(turn) ?? null, buildAgentView(a.replay, turn)))
  })
})
