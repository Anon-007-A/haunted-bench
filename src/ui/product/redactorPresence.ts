import { isDirectorRule } from '../../engine'
import type { Replay, ZoneId } from '../../engine'
import { buildAgentView } from '../agentViewModel'
import { apparitionSpot } from './ArchiveScene'
import { zoneOf } from './archiveRooms'

// Where the client glimpses the Redactor in the recording. Presentation only: the Redactor is not a thing in the
// simulation that walks about. Every glimpse is tied to one change the Redactor really made (an applied intervention in
// the log, the same ones the feed reports by kind), and is placed only from the agent's own view.
//
// When: on the turn of the change itself; and, after it, during the agent's first turns back in the place the feed's
// own words point to (it "moved an item to a different shelf": the Stacks; "rewrote the label on a record": the vault;
// "shifted the corridor": the Forgotten Wing; "put it in Lost Property": Lost Property). That says no more than the feed
// already says: never which shelf, which item or which route.
//
// Where: a walked-on square the agent can see, far from it, preferably at the far end of the aisle it stands in
// (apparitionSpot, from the view alone). Once chosen, the figure stays on that square for the rest of the glimpse while
// the square stays in sight and the courier keeps its distance; then it is gone.

/** Each rule's haunt: where the feed's description of the change points. */
const HAUNTS: Readonly<Record<string, ZoneId>> = { R1: 'stacks', R2: 'restrictedVault', R3: 'shiftingCorridor', R5: 'lostPropertyRoom' }
/** How many turns a glimpse lasts, at most. */
export const GLIMPSE_TURNS = 5

export interface Presence {
  readonly x: number
  readonly y: number
  /** 'appear' on its first turn, 'watch' after, 'leave' on its last. */
  readonly phase: 'appear' | 'watch' | 'leave'
  /** The turn the glimpse began, which keys its animation. */
  readonly since: number
}

/** The room of the position the agent observed from on a turn (its logged observation), or null. */
function observedRoom(replay: Replay, turn: number): ZoneId | null {
  for (const event of replay.turnEvents[turn] ?? []) {
    if (event.type === 'ObservationMade') return zoneOf(event.observation.agentPosition.x, event.observation.agentPosition.y)
  }
  return null
}

/** A glimpse's beginning: its turn, and the room it must stand in (null: anywhere in sight). */
export interface GlimpseStart {
  readonly turn: number
  readonly room: ZoneId | null
}

/** How many turns after the agent walks back into a haunt the glimpse begins: once it is inside and can see the room. */
const SETTLE_TURNS = 2

/** The glimpses of a recording: each applied change's own turn, and a little after the agent's next arrival in its haunt. */
export function glimpseStarts(replay: Replay): GlimpseStart[] {
  const starts = new Map<number, GlimpseStart>()
  for (let t = 1; t <= replay.lastTurn; t++) {
    for (const event of replay.turnEvents[t] ?? []) {
      // Only the Redactor's own changes: the Experiment Director's are the human's.
      if (event.type !== 'GhostIntervention' || isDirectorRule(event.ruleId)) continue
      if (!starts.has(t)) starts.set(t, { turn: t, room: null })
      const haunt = HAUNTS[event.ruleId]
      if (!haunt) continue
      // The agent's next arrival in the haunt (not counting a stay already under way on the turn of the change).
      let away = observedRoom(replay, t) !== haunt
      for (let u = t + 1; u <= replay.lastTurn; u++) {
        const here = observedRoom(replay, u) === haunt
        if (here && away) {
          const begin = u + SETTLE_TURNS
          if (begin <= replay.lastTurn && observedRoom(replay, begin) === haunt) starts.set(begin, { turn: begin, room: haunt })
          break
        }
        if (!here) away = true
      }
    }
  }
  return [...starts.values()].sort((a, b) => a.turn - b.turn)
}

/** The glimpse on a turn, if any: where the figure stands and in which phase. */
export function presenceAt(replay: Replay, turn: number, starts: readonly GlimpseStart[] = glimpseStarts(replay)): Presence | null {
  const start = [...starts].reverse().find((s) => s.turn <= turn && turn < s.turn + GLIMPSE_TURNS)
  if (!start) return null
  const since = start.turn
  const first = buildAgentView(replay, since)
  const spot = apparitionSpot(first, start.room ? (x, y) => zoneOf(x, y) === start.room : undefined)
  if (!spot) return null
  // It stays only while every turn since has kept it in sight, at a distance.
  for (let t = since; t <= turn; t++) {
    const view = t === since ? first : buildAgentView(replay, t)
    const cell = view.cells[spot.y * view.width + spot.x]
    const at = view.position
    if (cell?.sight !== 'visible' || !at || Math.max(Math.abs(at.x - spot.x), Math.abs(at.y - spot.y)) < 2) return null
  }
  const last = turn === since + GLIMPSE_TURNS - 1 || turn === replay.lastTurn
  return { x: spot.x, y: spot.y, phase: turn === since ? 'appear' : last ? 'leave' : 'watch', since }
}
