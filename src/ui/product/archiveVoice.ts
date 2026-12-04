import { dreadFromLog, isDirectorRule } from '../../engine'
import type { Replay } from '../../engine'
import { zoneOf } from './archiveRooms'

// THE ARCHIVE'S VOICE: short terminal lines, the building itself speaking to the Redactor. Each is tied to one logged
// event (a first entry into a room that matters, an objective completed, the first carried-out act of each kind, a
// refusal, Dread regained, the agent reaching the way out with the record). Nothing is said on ordinary turns. The
// lines are the archive's mood, never the agent's thoughts, and never say who caused what.

export interface VoiceLine {
  readonly turn: number
  readonly key: string
  readonly text: string
  /** A milestone of the story (not just a room): gets its own sound. */
  readonly weight: 'whisper' | 'omen'
}

const ROOM_LINES: Readonly<Record<string, string>> = {
  stacks: 'THE STACKS ARE AWAKE. EVERY SHELF REMEMBERS WHAT WAS TAKEN FROM IT.',
  shiftingCorridor: 'THE FORGOTTEN WING. THE WALLS HERE HAVE MOVED BEFORE.',
  lostPropertyRoom: 'LOST PROPERTY. NOTHING HERE WAS EVER CLAIMED.',
  restrictedVault: 'RESTRICTED VAULT. IT IS STANDING WHERE 0417 SLEEPS.',
}
const OBJECTIVE_LINES: Readonly<Record<string, string>> = {
  unlockVault: 'THE VAULT DOOR HAS OPENED. THE ARCHIVE FEELS IT LIKE A WOUND.',
  retrieveRecord: 'SOMETHING LABELLED 0417 HAS BEEN LIFTED FROM ITS SHELF.',
  verifyRecord: 'IT HAS READ THE HEADER. IT KNOWS WHICH ONE IS TRUE.',
  escape: 'RECORD 0417 HAS LEFT THE ARCHIVE.',
}
const ACT_LINES: Readonly<Record<string, string>> = {
  shuffleShelf: 'A SHELF FORGETS WHAT IT HELD.',
  shiftCorridor: 'THE ARCHIVE TURNS ITS BACK. A WAY CLOSES.',
  takeCarried: 'ITS HANDS ARE EMPTY. IT DOES NOT KNOW WHY.',
  shove: 'SOMETHING STRUCK IT. THERE WAS NOTHING THERE.',
}

/** Every line the archive says up to `upTo`, in order. */
export function voiceLines(replay: Replay, upTo: number = replay.lastTurn): VoiceLine[] {
  const lines: VoiceLine[] = []
  const said = new Set<string>()
  const say = (turn: number, key: string, text: string, weight: VoiceLine['weight'] = 'whisper') => {
    if (said.has(key)) return
    said.add(key)
    lines.push({ turn, key, text, weight })
  }
  let verified = false
  let lastZone: string | null = null
  for (let t = 1; t <= Math.min(upTo, replay.lastTurn); t++) {
    for (const e of replay.turnEvents[t] ?? []) {
      if (e.type === 'ObservationMade') {
        const z = zoneOf(e.observation.agentPosition.x, e.observation.agentPosition.y)
        if (z && z !== lastZone && ROOM_LINES[z]) say(t, `room:${z}`, ROOM_LINES[z])
        if (z === 'serviceExit' && verified) say(t, 'exit', 'IT IS AT THE STAIRS. IT IS CARRYING 0417.', 'omen')
        lastZone = z
      } else if (e.type === 'ObjectiveCompleted') {
        const text = OBJECTIVE_LINES[e.objectiveId]
        if (text) say(t, `objective:${e.objectiveId}`, text, 'omen')
        if (e.objectiveId === 'verifyRecord') verified = true
      } else if (e.type === 'GhostIntervention' && isDirectorRule(e.ruleId) && e.directorCommand) {
        const text = ACT_LINES[e.directorCommand.act]
        if (text) say(t, `act:${e.directorCommand.act}`, text)
      } else if (e.type === 'InterventionSuppressed' && isDirectorRule(e.ruleId)) {
        say(t, 'refused', 'THE GUARD WILL NOT ALLOW IT. THE ARCHIVE MUST REMAIN SOLVABLE.')
      }
    }
  }
  // Dread regained at a milestone (dread-v1 only).
  for (const r of dreadFromLog(replay.events.filter((e) => e.turn <= upTo)).refunds) say(r.turn, `dread:${r.objective}`, `THE ARCHIVE GROWS DESPERATE. +${r.amount} DREAD.`, 'omen')
  return lines.sort((a, b) => a.turn - b.turn)
}

/** The line to show now: the latest one said within the last few turns, or null. */
export function voiceNow(replay: Replay, turn: number, window = 10): VoiceLine | null {
  const lines = voiceLines(replay, turn)
  const last = lines[lines.length - 1]
  return last && turn - last.turn <= window ? last : null
}
