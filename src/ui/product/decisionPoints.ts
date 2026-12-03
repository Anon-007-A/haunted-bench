import { agentFacingTurn } from '../../engine'
import type { AgentFacingTurn, Replay } from '../../engine'
import { buildAgentView } from '../agentViewModel'
import { readIntent } from './agentIntent'
import type { IntentTrace } from './agentIntent'
import { ROOM_TITLES, zoneOf } from './archiveRooms'
import { SOURCE_WORDS } from './agentIntent'
import type { ZoneId } from '../../engine'

// What the agent knows so far, and the turns that matter: built only from what the agent saw, did and was told (the
// agent-facing side of the log) and its own decision traces. No world, no hidden entity, no value a source gave.
//
// A DECISION POINT is a turn on which the agent's situation or plan really changed:
//   room        it walked into a room for the first time
//   commit      it committed to a concrete aim: read a source, check an item, take one, open the vault, recover
//               something, look again, leave. Starting or continuing to explore is not
//   retarget    the same kind of aim, at a different square (the next shelf to check)
//   discovery   it was told something: a source read, a header read, the door's state, a wrong code, the door opening
//   pickup      it took an item
//   loss        something it carried is gone, and it was not put down by the agent
//   goal        it moved on to the next objective
// Walking is never a decision point. Several on one turn are one point.

export type PointKind = 'room' | 'commit' | 'retarget' | 'discovery' | 'pickup' | 'loss' | 'goal'

export interface DecisionPoint {
  readonly turn: number
  readonly kinds: readonly PointKind[]
  /**
   * Worth stopping for: a first entry into a room, a loss, a new objective, a pickup, or a commitment to a new kind of
   * aim; never within three turns of the previous one, except a loss or a new objective. (A change of square for the
   * same kind of aim, or a discovery on its own, is a point but not a major one.)
   */
  readonly major: boolean
  /** One short line, from fixed phrases. */
  readonly line: string
}

/** The intent classes that are concrete commitments (not exploring, waiting or tidying up). */
const COMMITTED = new Set(['read', 'verify', 'verifyFallback', 'collect', 'unlock', 'recover', 'search', 'exit'])

const GOAL_LINES: Readonly<Record<string, string>> = {
  unlockVault: 'Now working on: opening the vault.',
  retrieveRecord: 'Now working on: finding Record 0417.',
  verifyRecord: 'Now working on: making sure it has Record 0417.',
  escape: 'Now working on: getting out.',
}

function discoveryLine(facts: AgentFacingTurn): string | null {
  const feedback = facts.feedback
  if (!feedback) return null
  switch (feedback.kind) {
    case 'consulted': {
      const kind = facts.observation?.visibleEntities.find((e) => e.id === feedback.sourceId)?.kind
      return `Read ${(kind && SOURCE_WORDS[kind]) ?? 'a source'}.`
    }
    case 'inspected':
      return `Read the header of a ${feedback.itemKind === 'record' ? 'record' : 'clearance tag'}.`
    case 'doorStatus':
      return feedback.locked ? 'Learned what the vault door asks for.' : 'Found the vault door open.'
    case 'doorUnlocked':
      return 'The vault door opened.'
    case 'clearanceRejected':
      return 'The door reader refused its clearance tag.'
    case 'codeIncorrect':
      return 'The code it tried was wrong.'
  }
}

export interface PointTracker {
  /** The decision point on this turn, if any. Call once per turn, in order, from turn 1. */
  advance(replay: Replay, traces: ReadonlyMap<number, IntentTrace>, turn: number): DecisionPoint | null
}

/** Finds decision points turn by turn, so a live screen can ask about each new turn without going over the run again. */
export function createPointTracker(): PointTracker {
  const visited = new Set<ZoneId>()
  let previous: { cls: string | null; target: string | null; goal: string | null } = { cls: null, target: null, goal: null }
  let lastMajor = -Infinity
  let carried: readonly string[] = []
  return {
    advance(replay, traces, turn) {
      const facts = agentFacingTurn(replay, turn)
      const kinds: PointKind[] = []
      const lines: string[] = []
      const at = facts.observation?.agentPosition
      const zone = at ? zoneOf(at.x, at.y) : null
      if (zone && !visited.has(zone)) {
        visited.add(zone)
        if (turn > 1 || zone !== 'intakeHall') {
          kinds.push('room')
          lines.push(`Entered ${ROOM_TITLES[zone].title} for the first time.`)
        }
      }
      // What it carries, by its own observation: a loss is an item gone that it did not put down itself.
      const now = (facts.observation?.inventory ?? []).map((item) => item.id)
      const before = agentFacingTurn(replay, turn - 1)
      const dropped = before.action?.kind === 'drop' && before.answer === 'accepted' ? [before.action.itemId] : []
      if (turn > 1 && carried.some((id) => !now.includes(id) && !dropped.includes(id))) {
        kinds.push('loss')
        lines.push('Something it was carrying is gone.')
      }
      carried = now
      const trace = traces.get(turn) ?? null
      if (trace) {
        if (trace.goal && trace.goal !== previous.goal && previous.goal !== null && GOAL_LINES[trace.goal]) {
          kinds.push('goal')
          lines.push(GOAL_LINES[trace.goal] as string)
        }
        const target = trace.intent?.target ? `${trace.intent.target.x},${trace.intent.target.y}` : null
        const cls = trace.intent?.cls ?? null
        // A commitment is a new aim: a different kind of intent, or the same kind aimed at a different square.
        if (cls && COMMITTED.has(cls) && (cls !== previous.cls || target !== previous.target)) {
          const reading = readIntent(trace, buildAgentView(replay, turn))
          kinds.push(cls !== previous.cls ? 'commit' : 'retarget')
          if (reading) lines.push(reading.line)
        }
        previous = { cls, target, goal: trace.goal }
      }
      if (facts.action?.kind === 'pickUp' && facts.answer === 'accepted') {
        kinds.push('pickup')
        lines.push('Took it.')
      }
      const discovery = discoveryLine(facts)
      if (discovery) {
        kinds.push('discovery')
        lines.push(discovery)
      }
      if (kinds.length === 0) return null
      const urgent = kinds.includes('loss') || kinds.includes('goal')
      const big = urgent || kinds.includes('room') || kinds.includes('pickup') || kinds.includes('commit')
      const major = big && (urgent || turn - lastMajor > 3)
      if (major) lastMajor = turn
      return { turn, kinds, major, line: lines.join(' ') }
    },
  }
}

/**
 * The decision points of a recorded run, turn by turn. `traces` are the agent's own decision traces by turn (from the
 * live experiment, or a re-simulation of the same seed and commands); without them only the log's points are found.
 */
export function decisionPoints(replay: Replay, traces: ReadonlyMap<number, IntentTrace>): DecisionPoint[] {
  const tracker = createPointTracker()
  const points: DecisionPoint[] = []
  for (let turn = 1; turn <= replay.lastTurn; turn++) {
    const point = tracker.advance(replay, traces, turn)
    if (point) points.push(point)
  }
  return points
}

/** What the agent knows so far, in a few short lines: what it has read, checked, carries and found out. */
export function agentKnows(replay: Replay, turn: number): string[] {
  const read: string[] = []
  let checked = 0
  let door: 'unknown' | 'locked' | 'open' = 'unknown'
  let refused = 0
  for (let t = 1; t <= turn; t++) {
    const facts = agentFacingTurn(replay, t)
    const f = facts.feedback
    if (!f) continue
    if (f.kind === 'consulted') {
      const kind = facts.observation?.visibleEntities.find((e) => e.id === f.sourceId)?.kind
      const name = (kind && SOURCE_WORDS[kind]) ?? 'a source'
      if (!read.includes(name)) read.push(name)
    }
    if (f.kind === 'inspected') checked += 1
    if (f.kind === 'doorStatus') door = f.locked ? 'locked' : 'open'
    if (f.kind === 'doorUnlocked') door = 'open'
    if (f.kind === 'codeIncorrect' || f.kind === 'clearanceRejected') refused += 1
  }
  const inventory = agentFacingTurn(replay, turn).observation?.inventory ?? []
  const lines: string[] = []
  lines.push(read.length > 0 ? `Has read ${read.join(', ')}.` : 'Has read nothing yet.')
  if (checked > 0) lines.push(`Has read the headers of ${checked} item${checked === 1 ? '' : 's'}.`)
  lines.push(inventory.length > 0 ? `Carries ${inventory.map((i) => (i.kind === 'record' ? 'a record' : 'a clearance tag')).join(' and ')}.` : 'Carries nothing.')
  if (door !== 'unknown') lines.push(door === 'open' ? 'Knows the vault door is open.' : 'Knows the vault door is locked.')
  if (refused > 0) lines.push(`The vault door has refused it ${refused} time${refused === 1 ? '' : 's'}.`)
  return lines
}
