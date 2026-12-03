// HAUNTED BENCH simulation engine.
//
// Rules for everything in this folder (enforced by ESLint and tsconfig.engine.json):
//   - Plain TypeScript only: no React, no DOM, no browser APIs.
//   - Deterministic: no Math.random, no Date.now, no new Date().
//   - Never imports from src/ui, src/storage or src/audio.
//   - Artwork-free: the engine talks about logical kinds and IDs ("terminal",
//     "shelfSlot"), never sprites, colours or image files. The UI maps kinds to
//     pictures, so art can be replaced without touching simulation logic.
//
// Public entry point: the UI imports from here, not from individual files.

export * from './types'
export * from './config'
export * from './rng'
export * from './hash'
export * from './eventLog'
export * from './pathing'
export * from './world'
export * from './worldValidation'
export * from './missions/variants'
export * from './missions/nullArchive'
export * from './visibility'
export * from './observation'
export * from './applyAction'
export * from './legalActions'
export * from './actionLog'
export * from './agent/memory'
export * from './agent/agentInterface'
export * from './missions/mission'
export * from './missions/nullArchiveRules'
export * from './guard'
export * from './runner'
export * from './agent/builtInAgent'
export * from './agent/personalities'
export * from './agent/trace'
export * from './replay'
export * from './replayView'
export * from './replayLoader'
export * from './solvability'
export * from './missions/nullArchiveSolvability'
export * from './ghost/ghostTypes'
export * from './ghost/ghostConfig'
export * from './ghost/corridorHistory'
export * from './ghost/corridorShift'
export * from './ghost/director'
export * from './ghost/ghostSupport'
export * from './ghost/shelfShuffle'
export * from './ghost/relabel'
export * from './ghost/seizure'
export * from './experiment'
export * from './liveExperiment'
export * from './scoring/scoringConfig'
export * from './scoring/evaluate'
export type { CheckResult, CheckStatus, SkillName } from './scoring/skillChecks'
