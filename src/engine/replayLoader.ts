// Getting a replay from a log: the one place that works out the STARTING world.
//
// The log stores changes, not the starting world, so a replay needs the starting world as well.
// Everything about it is in the log's first event (which mission, which seed), and the mission's own
// world builder turns that into the starting world. This runs once, before replay begins. It sets up
// the starting state; it does not simulate anything. The replay itself (replay.ts) only applies the
// changes the log recorded, and never calls the world builder, an agent, the ghost or a random number.

import { EventLogError, parseLog } from './eventLog'
import type { MissionDefinition } from './missions/mission'
import { NULL_ARCHIVE_MISSION } from './missions/nullArchiveRules'
import { buildReplay } from './replay'
import type { ReplayResult } from './replay'
import type { GameEvent } from './types'

/** The missions a log may belong to. */
const KNOWN_MISSIONS: readonly MissionDefinition[] = [NULL_ARCHIVE_MISSION]

/** Builds a replay from a list of events. Never throws: problems come back as `ok: false`. */
export function loadReplay(events: readonly GameEvent[]): ReplayResult {
  try {
    const first = Array.isArray(events) ? events[0] : undefined
    if (first?.type !== 'RunStarted') {
      return { ok: false, problems: ['the log does not start with RunStarted, so the starting world cannot be found'] }
    }
    const { missionId, seed } = first.parameters ?? {}
    const mission = KNOWN_MISSIONS.find((candidate) => candidate.id === missionId)
    if (!mission) return { ok: false, problems: [`the log is for a mission this program does not have: ${String(missionId)}`] }

    let initialWorld
    try {
      initialWorld = mission.createWorld(seed as number)
    } catch (error) {
      return { ok: false, problems: [`the starting world could not be built from the log's seed: ${error instanceof Error ? error.message : String(error)}`] }
    }
    return buildReplay(initialWorld, events)
  } catch (error) {
    return { ok: false, problems: [`the log could not be read: ${error instanceof Error ? error.message : String(error)}`] }
  }
}

/** Builds a replay from saved log text (what serialiseLog wrote). Never throws. */
export function loadReplayFromText(text: string): ReplayResult {
  let events: GameEvent[]
  try {
    // A log cut short is allowed here: replay marks it incomplete instead of refusing it.
    events = parseLog(text, { requireComplete: false })
  } catch (error) {
    return { ok: false, problems: [error instanceof EventLogError ? error.message : `the log could not be read: ${String(error)}`] }
  }
  return loadReplay(events)
}
