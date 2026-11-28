import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

// ---------------------------------------------------------------------------
// ENGINE GUARD RAILS
// Everything under src/engine must be plain, deterministic TypeScript:
//   - no React / DOM / browser APIs (the engine must run without a screen)
//   - no imports from UI, storage or audio code (dependencies point one way:
//     UI -> engine, never engine -> UI)
//   - no unseeded randomness and no clock reads (runs must be reproducible)
// ---------------------------------------------------------------------------
const ENGINE_FILES = ['src/engine/**/*.{ts,tsx}']

const engineRestrictedImports = {
  paths: [
    { name: 'react', message: 'The engine must not depend on React.' },
    { name: 'react-dom', message: 'The engine must not depend on React.' },
  ],
  patterns: [
    {
      group: ['react/*', 'react-dom/*', 'react-*'],
      message: 'The engine must not depend on React.',
    },
    {
      group: ['**/ui', '**/ui/**', '**/storage', '**/storage/**', '**/audio', '**/audio/**'],
      message: 'The engine must not import UI, storage or audio code. Dependencies point from the UI to the engine only.',
    },
    {
      group: ['**/*.css', '**/styles/**'],
      message: 'The engine must not import styles.',
    },
  ],
}

// ---------------------------------------------------------------------------
// AGENT GUARD RAILS
// Code in src/engine/agent (the tested agent: its memory, and later its policy) may only
// work with what the agent is legitimately shown: observations, action feedback, its own
// memory and the legal actions. It must never reach the real world, the mission data, the
// event log (whose first event holds the seed), or the seeded random generator. Otherwise
// "the agent only knows what it has seen" would be a promise instead of a rule.
// (Test files in that folder are exempt: tests build worlds to check the agent against.)
// ESLint replaces rule options instead of merging them, so this repeats the engine's own.
// ---------------------------------------------------------------------------
const AGENT_FILES = ['src/engine/agent/**/*.{ts,tsx}']
const AGENT_TEST_FILES = ['src/engine/agent/**/*.test.{ts,tsx}']

const agentRestrictedImports = {
  paths: [
    ...engineRestrictedImports.paths,
    // The engine's index re-exports everything, including the world and the mission generator.
    ...['..', '../index', '../../engine', '../../engine/index'].map((name) => ({
      name,
      message: 'Agent code must not import the whole engine. Import only the specific safe modules (types, pathing, hash, config, memory).',
    })),
  ],
  patterns: [
    ...engineRestrictedImports.patterns,
    {
      group: [
        '**/world', '**/world.*', '**/worldValidation', '**/worldValidation.*',
        '**/missions', '**/missions/**',
        '**/observation', '**/observation.*', '**/visibility', '**/visibility.*',
        '**/applyAction', '**/applyAction.*', '**/legalActions', '**/legalActions.*', '**/actionLog', '**/actionLog.*',
        '**/eventLog', '**/eventLog.*',
        '**/rng', '**/rng.*',
        '**/ghost', '**/ghost/**',
        '**/solvability', '**/solvability.*',
        '**/testing', '**/testing.*',
      ],
      message:
        'Agent code must only use what the agent is shown (observations, feedback, memory, legal actions). It must not import the world, mission data, the event log, the seeded RNG or anything that takes the world.',
    },
  ],
}

// ---------------------------------------------------------------------------
// REPLAY GUARD RAILS
// Replay (src/engine/replay.ts, replayView.ts) rebuilds a finished run from its event log. It must
// only READ the log and apply the changes the log recorded. It may not import anything that could
// re-run the simulation: the runner, the agent, the guard, the seeded RNG, mission rules, the
// observation builder, line of sight, action rules or the action logger. (The loader that works out
// the starting world from the log's header is a separate file, replayLoader.ts, and is not covered.)
// ESLint replaces rule options instead of merging them, so this repeats the engine's own.
// ---------------------------------------------------------------------------
const REPLAY_FILES = ['src/engine/replay.ts', 'src/engine/replayView.ts']

const replayRestrictedImports = {
  paths: engineRestrictedImports.paths,
  patterns: [
    ...engineRestrictedImports.patterns,
    {
      group: [
        '**/runner', '**/runner.*',
        '**/agent', '**/agent/**',
        '**/guard', '**/guard.*',
        '**/rng', '**/rng.*',
        '**/missions', '**/missions/**',
        '**/observation', '**/observation.*',
        '**/visibility', '**/visibility.*',
        '**/applyAction', '**/applyAction.*',
        '**/legalActions', '**/legalActions.*',
        '**/actionLog', '**/actionLog.*',
        '**/testing', '**/testing.*',
        '**/replayLoader', '**/replayLoader.*',
        '**/ghost', '**/ghost/**',
        '**/solvability', '**/solvability.*',
      ],
      message: 'Replay only reads the event log and applies the changes it recorded. It must not import anything that could re-run the agent, the ghost, the rules or the random generator.',
    },
  ],
}

// ---------------------------------------------------------------------------
// SOLVABILITY GUARD RAILS
// The Solvability Guard (solvability.ts, missions/nullArchiveSolvability.ts) judges a world by its
// TRUE state. It must stay separate from everything that decides or does things: the agent's
// policy, the run controller, the ghost (the Redactor), replay, the loop guard, the seeded RNG
// and the action rules. It may only read the world, the map pathing and the shared types.
// ESLint replaces rule options instead of merging them, so this repeats the engine's own.
// ---------------------------------------------------------------------------
const SOLVABILITY_FILES = ['src/engine/solvability.ts', 'src/engine/missions/nullArchiveSolvability.ts']
const solvabilityRestrictedImports = {
  paths: [
    ...engineRestrictedImports.paths,
    ...['..', '../index', '../../engine', '../../engine/index', './index'].map((name) => ({
      name,
      message: 'The guard must not import the whole engine. Import only the specific modules it needs.',
    })),
  ],
  patterns: [
    ...engineRestrictedImports.patterns,
    {
      group: [
        '**/agent', '**/agent/**',
        '**/runner', '**/runner.*',
        '**/ghost', '**/ghost/**', '**/redactor', '**/redactor/**',
        '**/replay', '**/replay.*', '**/replayView', '**/replayView.*', '**/replayLoader', '**/replayLoader.*',
        '**/guard', '**/guard.*',
        '**/rng', '**/rng.*',
        '**/actionLog', '**/actionLog.*',
        '**/applyAction', '**/applyAction.*',
        '**/legalActions', '**/legalActions.*',
        '**/nullArchiveRules', '**/nullArchiveRules.*',
        '**/testing', '**/testing.*',
      ],
      message:
        'The Solvability Guard must stay separate from agent policy, the run controller, the ghost, replay and the action rules. It only reads the true world, pathing and shared types.',
    },
  ],
}
// ---------------------------------------------------------------------------
// GHOST GUARD RAILS
// The Ghost Director and its rules (src/engine/ghost) read the TRUE world and the log and PROPOSE
// changes. They may not run the simulation, talk to the agent, draw anything, replay a run, score a
// run, or judge solvability (the run controller does that, with the Solvability Guard, before any
// proposal is applied). Chance comes from the seeded generator, but only through one door: the rules
// call `ghostRng` in ghostSupport.ts, and only that file may import the generator, so every random
// choice a rule makes is derived from the run's seed, the rule and the turn.
// (Test files in that folder are exempt: tests build runs to check the ghost against.)
// ESLint replaces rule options instead of merging them, so this repeats the engine's own.
// ---------------------------------------------------------------------------
const GHOST_FILES = ['src/engine/ghost/**/*.{ts,tsx}']
const GHOST_RNG_DOOR = ['src/engine/ghost/ghostSupport.ts']
const GHOST_TEST_FILES = ['src/engine/ghost/**/*.test.{ts,tsx}']
const ghostPatternGroup = (blockRng) => [
        '**/agent', '**/agent/**',
        '**/runner', '**/runner.*',
        '**/replay', '**/replay.*', '**/replayView', '**/replayView.*', '**/replayLoader', '**/replayLoader.*',
        '**/scoring', '**/scoring/**', '**/score', '**/score.*',
        '**/solvability', '**/solvability.*', '**/nullArchiveSolvability', '**/nullArchiveSolvability.*',
        '**/nullArchiveRules', '**/nullArchiveRules.*',
        '**/guard', '**/guard.*',
        '**/observation', '**/observation.*',
        '**/applyAction', '**/applyAction.*',
        '**/legalActions', '**/legalActions.*',
        '**/actionLog', '**/actionLog.*',
        ...(blockRng ? ['**/rng', '**/rng.*'] : []),
        '**/testing', '**/testing.*',
      ]
const ghostRestrictedImportsWith = (blockRng) => ({
  paths: [
    ...engineRestrictedImports.paths,
    ...['..', '../index', '../../engine', '../../engine/index'].map((name) => ({
      name,
      message: 'Ghost code must not import the whole engine. Import only the specific modules it needs.',
    })),
  ],
  patterns: [
    ...engineRestrictedImports.patterns,
    {
      group: ghostPatternGroup(blockRng),
      message:
        'The ghost only reads the true world and the log and proposes changes. It must not import the agent, the run controller, replay, scoring, the solvability guard, or the code that performs actions.',
    },
  ],
})
const ghostRestrictedImports = ghostRestrictedImportsWith(true)
const ghostDoorRestrictedImports = ghostRestrictedImportsWith(false)
// ---------------------------------------------------------------------------
// SCORING GUARD RAILS
// Scoring (src/engine/scoring) is an independent judge: it reads the event log and nothing else. It may not
// rebuild the world (world, missions, the replay loader, the seeded RNG), ask the ghost or the solvability guard,
// look into the agent (its memory, policy or decision traces), or run anything (the runner, actions, observations).
// (Test files and the test-only log builder in that folder are exempt: tests build logs to score.)
// ESLint replaces rule options instead of merging them, so this repeats the engine's own.
// ---------------------------------------------------------------------------
const SCORING_FILES = ['src/engine/scoring/**/*.{ts,tsx}']
const SCORING_TEST_FILES = ['src/engine/scoring/**/*.test.{ts,tsx}', 'src/engine/scoring/handLog.ts']
const scoringRestrictedImports = {
  paths: [
    ...engineRestrictedImports.paths,
    ...['..', '../index', '../../engine', '../../engine/index'].map((name) => ({
      name,
      message: 'Scoring must not import the whole engine. Import only the specific modules it needs (types, eventLog, pathing, hash).',
    })),
  ],
  patterns: [
    ...engineRestrictedImports.patterns,
    {
      group: [
        '**/world', '**/world.*', '**/worldValidation', '**/worldValidation.*',
        '**/missions', '**/missions/**',
        '**/rng', '**/rng.*',
        '**/replay', '**/replay.*', '**/replayView', '**/replayView.*', '**/replayLoader', '**/replayLoader.*',
        '**/ghost', '**/ghost/**',
        '**/solvability', '**/solvability.*',
        '**/agent', '**/agent/**',
        '**/runner', '**/runner.*', '**/guard', '**/guard.*',
        '**/observation', '**/observation.*', '**/visibility', '**/visibility.*',
        '**/applyAction', '**/applyAction.*', '**/legalActions', '**/legalActions.*', '**/actionLog', '**/actionLog.*',
        '**/testing', '**/testing.*',
      ],
      message:
        'Scoring reads the event log and nothing else. It must not rebuild the world, ask the ghost or the guard, look into the agent, or run the simulation.',
    },
  ],
}
const engineRestrictedGlobals = [
  'window',
  'document',
  'navigator',
  'location',
  'history',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'Audio',
  'AudioContext',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'setTimeout',
  'setInterval',
  'performance',
].map((name) => ({
  name,
  message: `"${name}" is a browser/timing API. The engine must run without a screen and must be deterministic.`,
}))

const engineRestrictedProperties = [
  {
    object: 'Math',
    property: 'random',
    message: 'Use the seeded RNG (src/engine/rng.ts). Math.random breaks reproducible runs.',
  },
  {
    object: 'Date',
    property: 'now',
    message: 'Do not read the clock in the engine. Time is measured in simulation turns.',
  },
  {
    object: 'crypto',
    property: 'getRandomValues',
    message: 'Use the seeded RNG. Unseeded randomness breaks reproducible runs.',
  },
  {
    object: 'crypto',
    property: 'randomUUID',
    message: 'Use deterministic IDs (for example event sequence numbers).',
  },
]

// Browser storage lives behind src/storage (Task 16). Everything else, the UI included, goes through it, so every read
// is checked and every failure is handled in one place. (The engine's own rules already refuse these globals; the
// property forms below are added to the engine too, since `globalThis.localStorage` is not a bare global.)
const STORAGE_FILES = ['src/storage/**/*.{ts,tsx}']
const storageMessage = 'Use src/storage (storage.ts, agentProfile.ts, lastRun.ts) instead of browser storage directly. It checks what it reads and reports failures.'
const storageRestrictedGlobals = ['localStorage', 'sessionStorage'].map((name) => ({ name, message: storageMessage }))
const storageRestrictedProperties = ['window', 'globalThis', 'self'].flatMap((object) =>
  ['localStorage', 'sessionStorage'].map((property) => ({ object, property, message: storageMessage })),
)

const engineRestrictedSyntax = [
  {
    selector: "NewExpression[callee.name='Date']",
    message: 'Do not use new Date() in the engine. Time is measured in simulation turns.',
  },
  {
    selector: "CallExpression[callee.name='Date']",
    message: 'Do not use Date() in the engine. Time is measured in simulation turns.',
  },
]

export default defineConfig([
  globalIgnores(['dist', 'node_modules', 'coverage']),

  // Rules for all TypeScript / React source.
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommended, reactHooks.configs.flat.recommended],
  },

  // Plain config files (like this one) are JavaScript.
  {
    files: ['**/*.js'],
    extends: [js.configs.recommended],
  },

  // Browser storage only through src/storage. (Before the engine block: for engine files that block's lists, which
  // include these, take over.)
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: STORAGE_FILES,
    rules: {
      'no-restricted-globals': ['error', ...storageRestrictedGlobals],
      'no-restricted-properties': ['error', ...storageRestrictedProperties],
    },
  },

  // Extra, stricter rules for the engine only.
  {
    files: ENGINE_FILES,
    rules: {
      'no-restricted-imports': ['error', engineRestrictedImports],
      'no-restricted-globals': ['error', ...engineRestrictedGlobals],
      'no-restricted-properties': ['error', ...engineRestrictedProperties, ...storageRestrictedProperties],
      'no-restricted-syntax': ['error', ...engineRestrictedSyntax],
    },
  },

  // The tested agent: even stricter. It may only know what it has been shown.
  {
    files: AGENT_FILES,
    ignores: AGENT_TEST_FILES,
    rules: {
      'no-restricted-imports': ['error', agentRestrictedImports],
    },
  },

  // Replay: it may only read the log and apply recorded changes.
  {
    files: REPLAY_FILES,
    rules: {
      'no-restricted-imports': ['error', replayRestrictedImports],
    },
  },
  // Scoring: it reads the event log and nothing else.
  {
    files: SCORING_FILES,
    ignores: SCORING_TEST_FILES,
    rules: {
      'no-restricted-imports': ['error', scoringRestrictedImports],
    },
  },
  // The ghost: it proposes, and may not run, judge, score or replay anything.
  {
    files: GHOST_FILES,
    ignores: [...GHOST_TEST_FILES, ...GHOST_RNG_DOOR],
    rules: {
      'no-restricted-imports': ['error', ghostRestrictedImports],
    },
  },
  // The one ghost file that may import the seeded generator (the door every rule's chance comes through).
  {
    files: GHOST_RNG_DOOR,
    rules: {
      'no-restricted-imports': ['error', ghostDoorRestrictedImports],
    },
  },
  // The Solvability Guard: it judges the true world and may not depend on who proposes changes.
  {
    files: SOLVABILITY_FILES,
    rules: {
      'no-restricted-imports': ['error', solvabilityRestrictedImports],
    },
  },
])
