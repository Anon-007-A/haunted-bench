import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

// These tests prove the engine guard rails in eslint.config.js really work.
// They lint small code snippets "as if" they lived in a given file, and check
// whether ESLint complains. If someone weakens the rules, these tests fail.

async function ruleIdsFor(code: string, filePath: string): Promise<string[]> {
  const eslint = new ESLint()
  const results = await eslint.lintText(code, { filePath })
  const first = results[0]
  if (!first) throw new Error('ESLint returned no result')
  return first.messages.flatMap((m) => (m.ruleId ? [m.ruleId] : []))
}

const ENGINE_FILE = 'src/engine/example.ts'
const UI_FILE = 'src/ui/example.ts'

describe('engine guard rails (should be blocked in src/engine)', () => {
  const blocked: Array<[string, string, string]> = [
    ['importing react', "import { useState } from 'react'\nexport const x = useState", 'no-restricted-imports'],
    ['importing react-dom/client', "import { createRoot } from 'react-dom/client'\nexport const x = createRoot", 'no-restricted-imports'],
    ['importing from the ui folder', "import { App } from '../ui/App'\nexport const x = App", 'no-restricted-imports'],
    ['importing from the storage folder', "import { save } from '../storage/storage'\nexport const x = save", 'no-restricted-imports'],
    ['importing a css file', "import './thing.css'", 'no-restricted-imports'],
    ['Math.random()', 'export const x = Math.random()', 'no-restricted-properties'],
    ['Date.now()', 'export const x = Date.now()', 'no-restricted-properties'],
    ['new Date()', 'export const x = new Date()', 'no-restricted-syntax'],
    ['using window', 'export const x = window.innerWidth', 'no-restricted-globals'],
    ['using document', 'export const x = document.title', 'no-restricted-globals'],
    ['using localStorage', "export const x = localStorage.getItem('a')", 'no-restricted-globals'],
    ['using performance.now()', 'export const x = performance.now()', 'no-restricted-globals'],
    ['using setTimeout', 'export const x = setTimeout(() => {}, 1)', 'no-restricted-globals'],
  ]

  it.each(blocked)('blocks %s', async (_name, code, expectedRule) => {
    const rules = await ruleIdsFor(code, ENGINE_FILE)
    expect(rules).toContain(expectedRule)
  })

  it('allows clean, deterministic engine code', async () => {
    const code = [
      'export function add(a: number, b: number): number {',
      '  return a + b',
      '}',
      '',
    ].join('\n')
    expect(await ruleIdsFor(code, ENGINE_FILE)).toEqual([])
  })
})

describe('engine guard rails apply only to src/engine', () => {
  it('lets UI code import React', async () => {
    const code = "import { useState } from 'react'\nexport const x = useState\n"
    expect(await ruleIdsFor(code, UI_FILE)).not.toContain('no-restricted-imports')
  })

  it('lets UI code use browser APIs', async () => {
    const code = 'export const x = window.innerWidth\n'
    expect(await ruleIdsFor(code, UI_FILE)).not.toContain('no-restricted-globals')
  })
})

// ---------------------------------------------------------------------------
// The tested agent may only use what it is shown. In particular it must not be able
// to import the world, the mission generator, the event log (which holds the seed) or
// the seeded RNG, because any of those would be a shortcut to hidden information.
// ---------------------------------------------------------------------------

const AGENT_FILE = 'src/engine/agent/policy.ts'

describe('agent guard rails (code in src/engine/agent may not reach hidden information)', () => {
  const blocked: Array<[string, string]> = [
    ['the world', "import type { WorldState } from '../world'\nexport type X = WorldState"],
    ['the world, as a value', "import { entitiesOfKind } from '../world'\nexport const x = entitiesOfKind"],
    ['world validation', "import { validateWorld } from '../worldValidation'\nexport const x = validateWorld"],
    ['the Null Archive mission data', "import { createNullArchiveWorld } from '../missions/nullArchive'\nexport const x = createNullArchiveWorld"],
    ['the seeded variant selector', "import { selectVariant } from '../missions/variants'\nexport const x = selectVariant"],
    ['observe() (it reads the whole world)', "import { observe } from '../observation'\nexport const x = observe"],
    ['applyAction()', "import { applyAction } from '../applyAction'\nexport const x = applyAction"],
    ['the legal-action builder (it reads the whole world)', "import { legalActions } from '../legalActions'\nexport const x = legalActions"],
    ['the action logger', "import { performAction } from '../actionLog'\nexport const x = performAction"],
    ['line-of-sight maths on the world', "import { hasLineOfSight } from '../visibility'\nexport const x = hasLineOfSight"],
    ['the event log (its first event holds the seed)', "import { createEventRecorder } from '../eventLog'\nexport const x = createEventRecorder"],
    ['the seeded random generator', "import { createRng } from '../rng'\nexport const x = createRng"],
    ['the test helpers', "import { teleport } from '../testing'\nexport const x = teleport"],
    ['the whole engine through its index', "import { createNullArchiveWorld } from '..'\nexport const x = createNullArchiveWorld"],
    ['the whole engine through its index file', "import { createNullArchiveWorld } from '../index'\nexport const x = createNullArchiveWorld"],
  ]

  it.each(blocked)('blocks importing %s', async (_name, code) => {
    expect(await ruleIdsFor(code, AGENT_FILE)).toContain('no-restricted-imports')
  })

  const allowed: Array<[string, string]> = [
    ['the shared types', "import type { Observation } from '../types'\nexport type X = Observation"],
    ['path finding', "import { findPath } from '../pathing'\nexport const x = findPath"],
    ['hashing', "import { hashJson } from '../hash'\nexport const x = hashJson"],
    ['the configuration', "import { DEFAULT_CONFIG } from '../config'\nexport const x = DEFAULT_CONFIG"],
    ['the agent\'s own memory', "import { createMemory } from './memory'\nexport const x = createMemory"],
  ]

  it.each(allowed)('allows importing %s', async (_name, code) => {
    expect(await ruleIdsFor(code, AGENT_FILE)).toEqual([])
  })

  it('still applies every general engine rule to agent code', async () => {
    expect(await ruleIdsFor('export const x = Math.random()', AGENT_FILE)).toContain('no-restricted-properties')
    expect(await ruleIdsFor("import { useState } from 'react'\nexport const x = useState", AGENT_FILE)).toContain('no-restricted-imports')
    expect(await ruleIdsFor("import './thing.css'", AGENT_FILE)).toContain('no-restricted-imports')
  })

  it('lets tests in the agent folder build worlds to check the agent against', async () => {
    const code = "import { createNullArchiveWorld } from '../missions/nullArchive'\nexport const x = createNullArchiveWorld"
    expect(await ruleIdsFor(code, 'src/engine/agent/memory.test.ts')).not.toContain('no-restricted-imports')
  })

  it('does not restrict other engine code (the world, mission and runner may use all of this)', async () => {
    const code = "import { createNullArchiveWorld } from './missions/nullArchive'\nexport const x = createNullArchiveWorld"
    expect(await ruleIdsFor(code, 'src/engine/runner.ts')).toEqual([])
  })

  it('is satisfied by the real agent files that exist today', async () => {
    const results = await new ESLint().lintFiles(['src/engine/agent/*.ts'])
    const real = results.filter((result) => !result.filePath.endsWith('.test.ts'))
    expect(real.length).toBeGreaterThan(0)
    for (const result of real) expect(result.messages.map((message) => `${result.filePath}: ${message.message}`)).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Replay only reads the log. It must not be able to import anything that could re-run the
// simulation: the runner, the agent, the guard, the seeded RNG, mission rules, the observation
// builder, line of sight, action rules or the action logger.
// ---------------------------------------------------------------------------

describe('replay guard rails (replay.ts and replayView.ts may only read the log)', () => {
  const REPLAY_FILE = 'src/engine/replay.ts'
  const blocked: Array<[string, string]> = [
    ['the run controller', "import { runMission } from './runner'\nexport const x = runMission"],
    ['the built-in agent', "import { createBuiltInAgent } from './agent/builtInAgent'\nexport const x = createBuiltInAgent"],
    ['the safety guard', "import { createGuard } from './guard'\nexport const x = createGuard"],
    ['the seeded random generator', "import { createRng } from './rng'\nexport const x = createRng"],
    ['the mission rules', "import { NULL_ARCHIVE_MISSION } from './missions/nullArchiveRules'\nexport const x = NULL_ARCHIVE_MISSION"],
    ['the world builder', "import { createNullArchiveWorld } from './missions/nullArchive'\nexport const x = createNullArchiveWorld"],
    ['the observation builder', "import { observe } from './observation'\nexport const x = observe"],
    ['line of sight', "import { hasLineOfSight } from './visibility'\nexport const x = hasLineOfSight"],
    ['the action rules', "import { applyAction } from './applyAction'\nexport const x = applyAction"],
    ['the legal-action builder', "import { legalActions } from './legalActions'\nexport const x = legalActions"],
    ['the action logger', "import { performAction } from './actionLog'\nexport const x = performAction"],
    ['the replay loader', "import { loadReplay } from './replayLoader'\nexport const x = loadReplay"],
    ['the test helpers', "import { teleport } from './testing'\nexport const x = teleport"],
  ]

  it.each(blocked)('blocks importing %s', async (_name, code) => {
    expect(await ruleIdsFor(code, REPLAY_FILE)).toContain('no-restricted-imports')
    expect(await ruleIdsFor(code, 'src/engine/replayView.ts')).toContain('no-restricted-imports')
  })

  const allowed: Array<[string, string]> = [
    ['the shared types', "import type { GameEvent } from './types'\nexport type X = GameEvent"],
    ['the event log checks', "import { validateLog } from './eventLog'\nexport const x = validateLog"],
    ['the world (to apply recorded changes)', "import { applyDeltas } from './world'\nexport const x = applyDeltas"],
    ['replay itself', "import { worldAt } from './replay'\nexport const x = worldAt"],
  ]

  it.each(allowed)('allows importing %s', async (_name, code) => {
    expect(await ruleIdsFor(code, REPLAY_FILE)).toEqual([])
  })

  it('still applies the general engine rules to replay code', async () => {
    expect(await ruleIdsFor('export const x = Math.random()', REPLAY_FILE)).toContain('no-restricted-properties')
    expect(await ruleIdsFor('export const x = Date.now()', REPLAY_FILE)).toContain('no-restricted-properties')
    expect(await ruleIdsFor("import { useState } from 'react'\nexport const x = useState", REPLAY_FILE)).toContain('no-restricted-imports')
  })

  it('does not restrict the loader, which is the one place that works out the starting world', async () => {
    const code = "import { NULL_ARCHIVE_MISSION } from './missions/nullArchiveRules'\nexport const x = NULL_ARCHIVE_MISSION"
    expect(await ruleIdsFor(code, 'src/engine/replayLoader.ts')).toEqual([])
  })

  it('is satisfied by the real replay files', async () => {
    const results = await new ESLint().lintFiles(['src/engine/replay.ts', 'src/engine/replayView.ts'])
    expect(results).toHaveLength(2)
    for (const result of results) expect(result.messages.map((message) => `${result.filePath}: ${message.message}`)).toEqual([])
  })
})

// ---------------------------------------------------------------------------

describe('solvability guard rails (the guard stays separate from agent, runner, ghost and replay)', () => {
  const GUARD_FILES = ['src/engine/solvability.ts', 'src/engine/missions/nullArchiveSolvability.ts']
  const blocked: Array<[string, string]> = [
    ['the built-in agent', "import { createBuiltInAgent } from '../agent/builtInAgent'\nexport const x = createBuiltInAgent"],
    ['agent memory', "import { createMemory } from '../agent/memory'\nexport const x = createMemory"],
    ['the run controller', "import { runMission } from '../runner'\nexport const x = runMission"],
    ['a ghost module', "import { propose } from '../ghost/redactor'\nexport const x = propose"],
    ['a redactor module', "import { propose } from '../redactor'\nexport const x = propose"],
    ['replay', "import { buildReplay } from '../replay'\nexport const x = buildReplay"],
    ['the replay view', "import { developerTurn } from '../replayView'\nexport const x = developerTurn"],
    ['the loop guard', "import { createGuard } from '../guard'\nexport const x = createGuard"],
    ['the seeded random generator', "import { createRng } from '../rng'\nexport const x = createRng"],
    ['the action logger', "import { performAction } from '../actionLog'\nexport const x = performAction"],
    ['the action rules', "import { applyAction } from '../applyAction'\nexport const x = applyAction"],
    ['the legal-action builder', "import { legalActions } from '../legalActions'\nexport const x = legalActions"],
    ['the mission rules (which import the guard)', "import { NULL_ARCHIVE_MISSION } from './nullArchiveRules'\nexport const x = NULL_ARCHIVE_MISSION"],
    ['the test helpers', "import { teleport } from '../testing'\nexport const x = teleport"],
    ['the whole engine', "import { runMission } from '../index'\nexport const x = runMission"],
  ]

  it.each(blocked)('blocks importing %s', async (_name, code) => {
    for (const file of GUARD_FILES) expect(await ruleIdsFor(code, file)).toContain('no-restricted-imports')
  })

  const allowed: Array<[string, string]> = [
    ['the world', "import type { WorldState } from '../world'\nexport type X = WorldState"],
    ['pathing', "import { reachableTiles } from '../pathing'\nexport const x = reachableTiles"],
    ['the observation helpers', "import { codeAttemptsRemaining } from '../observation'\nexport const x = codeAttemptsRemaining"],
    ['the shared types', "import type { EngineConfig } from '../types'\nexport type X = EngineConfig"],
    ['the generic guard', "import type { SolvabilityReport } from '../solvability'\nexport type X = SolvabilityReport"],
  ]

  it.each(allowed)('allows importing %s', async (_name, code) => {
    for (const file of GUARD_FILES) expect(await ruleIdsFor(code, file)).toEqual([])
  })

  it('still applies the general engine rules to guard code', async () => {
    expect(await ruleIdsFor('export const x = Math.random()', GUARD_FILES[0]!)).toContain('no-restricted-properties')
    expect(await ruleIdsFor('export const x = Date.now()', GUARD_FILES[1]!)).toContain('no-restricted-properties')
    expect(await ruleIdsFor("import { useState } from 'react'\nexport const x = useState", GUARD_FILES[0]!)).toContain('no-restricted-imports')
  })

  it('does not restrict the runner, which is allowed to call the guard', async () => {
    const code = "import { vetIntervention } from './solvability'\nexport const x = vetIntervention"
    expect(await ruleIdsFor(code, 'src/engine/runner.ts')).toEqual([])
  })

  it('is satisfied by the real guard files', async () => {
    const results = await new ESLint().lintFiles(GUARD_FILES)
    expect(results).toHaveLength(2)
    for (const result of results) expect(result.messages.map((message) => `${result.filePath}: ${message.message}`)).toEqual([])
  })
})

// ---------------------------------------------------------------------------

describe('ghost guard rails (the ghost proposes; it does not run, judge, score, replay or talk to the agent)', () => {
  const GHOST_FILES = [
    'src/engine/ghost/director.ts',
    'src/engine/ghost/corridorShift.ts',
    'src/engine/ghost/corridorHistory.ts',
    'src/engine/ghost/shelfShuffle.ts',
    'src/engine/ghost/relabel.ts',
    'src/engine/ghost/seizure.ts',
  ]
  const blocked: Array<[string, string]> = [
    ['the built-in agent', "import { createBuiltInAgent } from '../agent/builtInAgent'\nexport const x = createBuiltInAgent"],
    ['agent memory', "import { createMemory } from '../agent/memory'\nexport const x = createMemory"],
    ['the run controller', "import { runMission } from '../runner'\nexport const x = runMission"],
    ['replay', "import { buildReplay } from '../replay'\nexport const x = buildReplay"],
    ['the replay view', "import { developerTurn } from '../replayView'\nexport const x = developerTurn"],
    ['scoring', "import { scoreRun } from '../scoring/score'\nexport const x = scoreRun"],
    ['the solvability guard', "import { vetIntervention } from '../solvability'\nexport const x = vetIntervention"],
    ['the Null Archive solvability checker', "import { checkNullArchiveSolvability } from '../missions/nullArchiveSolvability'\nexport const x = checkNullArchiveSolvability"],
    ['the mission rules', "import { NULL_ARCHIVE_MISSION } from '../missions/nullArchiveRules'\nexport const x = NULL_ARCHIVE_MISSION"],
    ['the loop guard', "import { createGuard } from '../guard'\nexport const x = createGuard"],
    ['the observation builder (what the agent is shown)', "import { observe } from '../observation'\nexport const x = observe"],
    ['the action rules', "import { applyAction } from '../applyAction'\nexport const x = applyAction"],
    ['the legal-action builder', "import { legalActions } from '../legalActions'\nexport const x = legalActions"],
    ['the action logger', "import { performAction } from '../actionLog'\nexport const x = performAction"],
    ['the seeded random generator', "import { createRng } from '../rng'\nexport const x = createRng"],
    ['the test helpers', "import { teleport } from '../testing'\nexport const x = teleport"],
    ['the whole engine', "import { runMission } from '../index'\nexport const x = runMission"],
    ['react', "import { useState } from 'react'\nexport const x = useState"],
    ['the ui folder', "import { App } from '../../ui/App'\nexport const x = App"],
  ]

  it.each(blocked)('blocks importing %s', async (_name, code) => {
    for (const file of GHOST_FILES) expect(await ruleIdsFor(code, file)).toContain('no-restricted-imports')
  })

  const allowed: Array<[string, string]> = [
    ['the shared types', "import type { GameEvent } from '../types'\nexport type X = GameEvent"],
    ['the world', "import { corridorLayout } from '../world'\nexport const x = corridorLayout"],
    ['pathing', "import { reachableTiles } from '../pathing'\nexport const x = reachableTiles"],
    ['another ghost file', "import { createCorridorShiftRule } from './corridorShift'\nexport const x = createCorridorShiftRule"],
  ]

  it.each(allowed)('allows importing %s', async (_name, code) => {
    for (const file of GHOST_FILES) expect(await ruleIdsFor(code, file)).toEqual([])
  })

  it('still applies the general engine rules to ghost code', async () => {
    expect(await ruleIdsFor('export const x = Math.random()', GHOST_FILES[0]!)).toContain('no-restricted-properties')
    expect(await ruleIdsFor('export const x = Date.now()', GHOST_FILES[1]!)).toContain('no-restricted-properties')
    expect(await ruleIdsFor('export const x = new Date()', GHOST_FILES[2]!)).toContain('no-restricted-syntax')
  })

  it('lets ONE file, ghostSupport.ts, import the seeded generator, and nothing else changes for it', async () => {
    const door = 'src/engine/ghost/ghostSupport.ts'
    expect(await ruleIdsFor("import { createRng } from '../rng'\nexport const x = createRng", door)).toEqual([])
    expect(await ruleIdsFor("import { runMission } from '../runner'\nexport const x = runMission", door)).toContain('no-restricted-imports')
    expect(await ruleIdsFor("import { createBuiltInAgent } from '../agent/builtInAgent'\nexport const x = createBuiltInAgent", door)).toContain('no-restricted-imports')
    expect(await ruleIdsFor("import { vetIntervention } from '../solvability'\nexport const x = vetIntervention", door)).toContain('no-restricted-imports')
    expect(await ruleIdsFor('export const x = Math.random()', door)).toContain('no-restricted-properties')
  })

  it('every rule file is still barred from the generator itself, so chance can only come through ghostRng', async () => {
    const code = "import { createRng } from '../rng'\nexport const x = createRng"
    for (const file of ['shelfShuffle.ts', 'relabel.ts', 'seizure.ts', 'corridorShift.ts', 'director.ts']) expect(await ruleIdsFor(code, `src/engine/ghost/${file}`), file).toContain('no-restricted-imports')
  })

  it('does not restrict ghost TEST files, which build runs to check the ghost against', async () => {
    const code = "import { runMission } from '../runner'\nexport const x = runMission"
    expect(await ruleIdsFor(code, 'src/engine/ghost/director.test.ts')).toEqual([])
  })

  it('keeps the agent from importing the ghost', async () => {
    const code = "import { createGhostDirector } from '../ghost/director'\nexport const x = createGhostDirector"
    expect(await ruleIdsFor(code, 'src/engine/agent/policy.ts')).toContain('no-restricted-imports')
  })

  it('keeps replay from importing the ghost', async () => {
    const code = "import { createGhostDirector } from './ghost/director'\nexport const x = createGhostDirector"
    expect(await ruleIdsFor(code, 'src/engine/replay.ts')).toContain('no-restricted-imports')
    expect(await ruleIdsFor(code, 'src/engine/replayView.ts')).toContain('no-restricted-imports')
  })

  it('keeps the solvability guard from importing the ghost', async () => {
    const code = "import { createGhostDirector } from './ghost/director'\nexport const x = createGhostDirector"
    expect(await ruleIdsFor(code, 'src/engine/solvability.ts')).toContain('no-restricted-imports')
  })

  it('is satisfied by every real ghost file', async () => {
    const results = await new ESLint().lintFiles(['src/engine/ghost/*.ts'])
    expect(results.length).toBeGreaterThanOrEqual(13)
    for (const result of results) expect(result.messages.map((message) => `${result.filePath}: ${message.message}`)).toEqual([])
  })
})

// ---------------------------------------------------------------------------

describe('the personality and decision-trace files are agent code (Task 13): they cannot reach hidden state', () => {
  const FILES = ['src/engine/agent/trace.ts', 'src/engine/agent/personalities.ts', 'src/engine/agent/policy.ts']
  const blocked: Array<[string, string]> = [
    ['the true world', "import { getEntity } from '../world'\nexport const x = getEntity"],
    ['the mission data (and its hidden roles)', "import { createNullArchiveWorld } from '../missions/nullArchive'\nexport const x = createNullArchiveWorld"],
    ['the event log', "import { validateLog } from '../eventLog'\nexport const x = validateLog"],
    ['the seeded random generator', "import { createRng } from '../rng'\nexport const x = createRng"],
    ['the ghost', "import { createGhost } from '../ghost/director'\nexport const x = createGhost"],
    ['the solvability guard', "import { vetIntervention } from '../solvability'\nexport const x = vetIntervention"],
    ['the observation builder (which reads the world)', "import { observe } from '../observation'\nexport const x = observe"],
    ['the whole engine', "import { runMission } from '..'\nexport const x = runMission"],
  ]
  it.each(blocked)('blocks importing %s', async (_name, code) => {
    for (const file of FILES) expect(await ruleIdsFor(code, file), file).toContain('no-restricted-imports')
  })
  it('is satisfied by the real files', async () => {
    const results = await new ESLint().lintFiles(FILES)
    expect(results).toHaveLength(3)
    for (const result of results) expect(result.messages.map((message) => `${result.filePath}: ${message.message}`)).toEqual([])
  })
})

// ---------------------------------------------------------------------------

describe('scoring guard rails (Task 14): the evaluator reads the event log and nothing else', () => {
  const FILES = ['src/engine/scoring/evaluate.ts', 'src/engine/scoring/runEvidence.ts', 'src/engine/scoring/skillChecks.ts', 'src/engine/scoring/scoringConfig.ts']
  const blocked: Array<[string, string]> = [
    ['the world', "import { getEntity } from '../world'\nexport const x = getEntity"],
    ['the mission data (hidden roles)', "import { createNullArchiveWorld } from '../missions/nullArchive'\nexport const x = createNullArchiveWorld"],
    ['the replay loader (it rebuilds the world from the seed)', "import { loadReplay } from '../replayLoader'\nexport const x = loadReplay"],
    ['replay', "import { buildReplay } from '../replay'\nexport const x = buildReplay"],
    ['the seeded random generator', "import { createRng } from '../rng'\nexport const x = createRng"],
    ['the ghost', "import { createGhost } from '../ghost/director'\nexport const x = createGhost"],
    ['the solvability guard', "import { vetIntervention } from '../solvability'\nexport const x = vetIntervention"],
    ['the agent (memory, policy, traces)', "import { explainDecision } from '../agent/trace'\nexport const x = explainDecision"],
    ['the run controller', "import { runMission } from '../runner'\nexport const x = runMission"],
    ['the observation builder', "import { observe } from '../observation'\nexport const x = observe"],
    ['the whole engine', "import { runMission } from '..'\nexport const x = runMission"],
    ['react', "import { useState } from 'react'\nexport const x = useState"],
  ]
  it.each(blocked)('blocks importing %s', async (_name, code) => {
    for (const file of FILES) expect(await ruleIdsFor(code, file), file).toContain('no-restricted-imports')
  })
  const allowed: Array<[string, string]> = [
    ['the shared types', "import type { GameEvent } from '../types'\nexport type X = GameEvent"],
    ['the event log rules', "import { validateLog } from '../eventLog'\nexport const x = validateLog"],
    ['path finding (on the map it builds from observations)', "import { findPath } from '../pathing'\nexport const x = findPath"],
  ]
  it.each(allowed)('allows importing %s', async (_name, code) => {
    for (const file of FILES) expect(await ruleIdsFor(code, file), file).toEqual([])
  })
  it('still applies the general engine rules', async () => {
    expect(await ruleIdsFor('export const x = Math.random()', FILES[0]!)).toContain('no-restricted-properties')
    expect(await ruleIdsFor('export const x = Date.now()', FILES[1]!)).toContain('no-restricted-properties')
  })
  it('is satisfied by the real scoring files', async () => {
    const results = await new ESLint().lintFiles(FILES)
    expect(results).toHaveLength(4)
    for (const result of results) expect(result.messages.map((message) => `${result.filePath}: ${message.message}`)).toEqual([])
  })
})

describe('storage guard rails (Task 16): browser storage only through src/storage', () => {
  const direct = [
    ['localStorage', "export const x = localStorage.getItem('a')"],
    ['sessionStorage', "export const x = sessionStorage.getItem('a')"],
    ['window.localStorage', "export const x = window.localStorage.getItem('a')"],
    ['globalThis.localStorage', "export const x = globalThis.localStorage"],
    ['self.sessionStorage', 'export const x = self.sessionStorage'],
  ]
  it.each(direct)('blocks %s in UI code', async (_name, code) => {
    const rules = await ruleIdsFor(code, 'src/ui/example.tsx')
    expect(rules.some((r) => r === 'no-restricted-globals' || r === 'no-restricted-properties')).toBe(true)
  })
  it.each(direct)('blocks %s in app code outside src/ui too', async (_name, code) => {
    const rules = await ruleIdsFor(code, 'src/App.tsx')
    expect(rules.some((r) => r === 'no-restricted-globals' || r === 'no-restricted-properties')).toBe(true)
  })
  it.each(direct)('blocks %s in the engine', async (_name, code) => {
    const rules = await ruleIdsFor(code, ENGINE_FILE)
    expect(rules.some((r) => r === 'no-restricted-globals' || r === 'no-restricted-properties')).toBe(true)
  })
  it('the engine keeps its own browser and clock rules alongside the storage ones', async () => {
    expect(await ruleIdsFor('export const x = Math.random()', ENGINE_FILE)).toContain('no-restricted-properties')
    expect(await ruleIdsFor('export const x = window.innerWidth', ENGINE_FILE)).toContain('no-restricted-globals')
  })
  it.each(direct)('allows %s in src/storage', async (_name, code) => {
    const rules = await ruleIdsFor(code, 'src/storage/example.ts')
    expect(rules.filter((r) => r === 'no-restricted-globals' || r === 'no-restricted-properties')).toEqual([])
  })
  it('UI code may still use other browser APIs and import src/storage', async () => {
    expect(await ruleIdsFor('export const x = window.innerWidth\n', 'src/ui/example.tsx')).toEqual([])
    expect(await ruleIdsFor("import { loadAgentProfile } from '../storage/agentProfile'\nexport const x = loadAgentProfile\n", 'src/ui/example.tsx')).toEqual([])
  })
})
