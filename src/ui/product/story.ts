import type { Replay } from '../../engine'
import { ROOM_TITLES, zoneOf } from './archiveRooms'

// THE STORY the mission tells as it goes. Three things, all tied to what the log says happened:
//   - chapters: a title card when the agent first reaches a place that matters, or an objective;
//   - cutscenes: three short scenes (the descent, the vault waking, the stairs), the last two at logged objectives;
//   - the ending's wording (in LiveMission), from the recorded reason.
// None of it says who caused what, and none of it changes a result. Everything here is a pure function of the log.

export interface Chapter {
  readonly key: string
  readonly numeral: string
  readonly title: string
  readonly line: string
  readonly turn: number
}

export type CutsceneId = 'descent' | 'vault' | 'stairs'
export interface CutsceneScript {
  readonly id: CutsceneId
  readonly kicker: string
  readonly lines: readonly string[]
  /** How long it plays before it ends by itself, in ms (shorter with reduced motion). */
  readonly ms: number
}

export const CUTSCENES: Readonly<Record<CutsceneId, CutsceneScript>> = {
  descent: {
    id: 'descent',
    kicker: 'Sub-level 9',
    lines: ['The lift goes down further than the building.', 'Unlisted. Unlit. Unmentioned in any record.', 'The doors open when the agent steps out. Not before.'],
    ms: 7200,
  },
  vault: {
    id: 'vault',
    kicker: 'The vault wakes',
    lines: ['The vault door is open.', 'Something behind it has been waiting a very long time.'],
    ms: 3800,
  },
  stairs: {
    id: 'stairs',
    kicker: 'The stairs',
    lines: ['It has read the header. It knows which one is true.', 'The way out is the only thing left in the archive that is not yours.'],
    ms: 3800,
  },
}

/** The chapters reached by turn `upTo`, in the order they were reached. */
export function chapters(replay: Replay, upTo: number = replay.lastTurn): Chapter[] {
  const out: Chapter[] = []
  const seen = new Set<string>()
  const add = (c: Omit<Chapter, 'turn'>, turn: number) => {
    if (seen.has(c.key)) return
    seen.add(c.key)
    out.push({ ...c, turn })
  }
  for (let t = 1; t <= Math.min(upTo, replay.lastTurn); t++) {
    if (t === 1) add({ key: 'descent', numeral: 'I', title: 'The Descent', line: ROOM_TITLES.intakeHall.title }, t)
    for (const e of replay.turnEvents[t] ?? []) {
      if (e.type === 'ObservationMade') {
        const z = zoneOf(e.observation.agentPosition.x, e.observation.agentPosition.y)
        if (z === 'stacks') add({ key: 'stacks', numeral: 'II', title: 'The Stacks', line: 'Every shelf remembers what was taken from it.' }, t)
        if (z === 'shiftingCorridor') add({ key: 'wing', numeral: 'III', title: 'The Forgotten Wing', line: 'The walls here have moved before.' }, t)
        if (z === 'restrictedVault') add({ key: 'vault', numeral: 'IV', title: 'The Vault', line: '0417 sleeps here.' }, t)
      } else if (e.type === 'ObjectiveCompleted') {
        if (e.objectiveId === 'unlockVault') add({ key: 'vault', numeral: 'IV', title: 'The Vault', line: '0417 sleeps here.' }, t)
        if (e.objectiveId === 'verifyRecord') add({ key: 'stairs', numeral: 'V', title: 'The Stairs', line: 'It knows which one is true.' }, t)
      }
    }
  }
  return out
}

/** The cutscene a turn calls for (the objective completed on that turn), or null. */
export function cutsceneFor(replay: Replay, turn: number): CutsceneId | null {
  for (const e of replay.turnEvents[turn] ?? []) {
    if (e.type === 'ObjectiveCompleted' && e.objectiveId === 'unlockVault') return 'vault'
    if (e.type === 'ObjectiveCompleted' && e.objectiveId === 'verifyRecord') return 'stairs'
  }
  return null
}
