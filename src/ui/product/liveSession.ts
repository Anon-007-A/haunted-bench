import { commandsOf, createBuiltInAgent, createLiveExperiment, hashLog, isDirectorRule, loadReplay, resimulate } from '../../engine'
import type { CommandResult, DecisionTrace, ExperimentPlan, GameEvent, LiveCommand, LiveExperiment, Position, Replay, TimedCommand, ZoneId, LiveRules } from '../../engine'
import { buildAgentView } from '../agentViewModel'
import type { AgentView } from '../agentViewModel'
import { readIntent } from './agentIntent'
import type { IntentReading } from './agentIntent'
import { zoneOf } from './archiveRooms'
import { agentKnows, createPointTracker } from './decisionPoints'
import type { DecisionPoint, PointTracker } from './decisionPoints'
import { feedForTurn } from './missionFeed'
import type { FeedLine } from './missionFeed'

// A mission played on the mission screen: the engine's live experiment, plus what the screen needs from it each turn,
// all derived from the log so far and the agent's own decision traces. No React here.
//
// The engine plays one turn per `step()`. The Director's acts go through `command()`, which the engine checks and
// queues for the next turn. Everything shown is rebuilt from the log: the agent's view, its intent, what it knows, the
// feed, the turning points, and the outcome of each act.

export interface MissionInput {
  readonly seed: number
  readonly personality: 'neutral' | 'cautious' | 'bold' | 'methodical'
  readonly plan: ExperimentPlan
  /** The acts' rules. Absent: the original one-use rules. New missions are played under 'dread-v1'. */
  readonly rules?: LiveRules
}

export interface ActRecord {
  /** The act's own event in the log. */
  readonly seq: number
  readonly turn: number
  readonly act: LiveCommand['act']
  readonly applied: boolean
  /** The feed's line for it ("Your act: …"). */
  readonly line: string
  /** The agent's intention just before the act took effect, and its first different intention after. */
  readonly intendedBefore: string | null
  readonly respondedWith: { readonly turn: number; readonly line: string } | null
  /** Where the Redactor showed itself for this act. */
  readonly spot: Position | null
}

export interface MissionFrame {
  readonly turn: number
  readonly ended: boolean
  readonly replay: Replay | null
  readonly view: AgentView | null
  readonly previous: Position | null
  readonly intent: IntentReading | null
  readonly knows: readonly string[]
  readonly feed: readonly (FeedLine & { readonly turn: number })[]
  /** The turning point on this turn, if any. */
  readonly point: DecisionPoint | null
  readonly acts: readonly ActRecord[]
  readonly zone: ZoneId | null
  readonly events: readonly GameEvent[]
  /** The rules, the Dread left (after reserving a queued act) and each act's cost, uses left and why it is unavailable. */
  readonly standing: ReturnType<LiveExperiment['standing']>
}

/** The zones whose first entry is worth stopping for. */
const PAUSE_ROOMS: ReadonlySet<string> = new Set(['stacks', 'shiftingCorridor', 'lostPropertyRoom', 'restrictedVault'])

/** Is this turning point worth pausing the mission for? Major, and a real change of plan, a loss, or a room that matters. */
export function worthPausing(point: DecisionPoint | null, zone: ZoneId | null): boolean {
  if (!point || !point.major) return false
  if (point.kinds.some((k) => k === 'commit' || k === 'pickup' || k === 'loss' || k === 'goal')) return true
  return point.kinds.includes('room') && zone !== null && PAUSE_ROOMS.has(zone)
}

/** Where the Redactor shows itself for an act: at the shelf, beside the agent, or at the corridor nearest it. */
export function actSpot(view: AgentView, act: LiveCommand['act'], target: Position | undefined): Position | null {
  const at = view.position
  if (act === 'shuffleShelf' && target) return target
  if (!at) return null
  const visibleFloor = (x: number, y: number) => {
    const c = view.cells[y * view.width + x]
    return c?.sight === 'visible' && (c.cell?.kind === 'floor' || c.cell?.kind === 'corridorOpen') && !c.cell.marker
  }
  if (act === 'shiftCorridor') {
    let best: Position | null = null
    let bestD = Infinity
    for (const c of view.cells) {
      if (c.sight !== 'visible' || (c.cell?.kind !== 'corridorOpen' && c.cell?.kind !== 'corridorClosed')) continue
      const d = Math.abs(c.x - at.x) + Math.abs(c.y - at.y)
      if (d >= 2 && d < bestD) {
        best = { x: c.x, y: c.y }
        bestD = d
      }
    }
    if (best) return best
  }
  for (const [dx, dy] of [[0, -2], [2, 0], [-2, 0], [0, 2], [1, -1], [-1, -1], [1, 1], [-1, 1]] as const) if (visibleFloor(at.x + dx, at.y + dy)) return { x: at.x + dx, y: at.y + dy }
  return null
}

export class LiveSession {
  readonly input: MissionInput
  live: LiveExperiment
  readonly traces = new Map<number, DecisionTrace>()
  private tracker: PointTracker = createPointTracker()
  private trackedTo = 0
  private readonly intentLines = new Map<number, string>()
  private readonly points = new Map<number, DecisionPoint>()
  private readonly spots = new Map<number, Position | null>()
  /** Every act the engine accepted and queued, with the turn it takes effect on (the engine keeps its queue to itself). */
  private readonly queued: TimedCommand[] = []
  private constructor(input: MissionInput, build: (agent: ReturnType<typeof createBuiltInAgent>) => LiveExperiment) {
    this.input = input
    const agent = createBuiltInAgent({ personality: input.personality, onTrace: (t) => this.traces.set(t.turn, t) })
    this.live = build(agent)
  }

  /** A new mission. */
  static start(input: MissionInput): LiveSession {
    return new LiveSession(input, (agent) => createLiveExperiment({ seed: input.seed, agent, plan: input.plan, rules: input.rules ?? 'once-v1' }))
  }

  /**
   * The same mission, played again to the turn it was left on, with the acts that were confirmed then but not yet
   * carried out given to the engine again (once each, for the next turn, through the same checks). Null when it does
   * not replay to the same log, or a pending act is not accepted again for the very same turn.
   */
  static resume(input: MissionInput, commands: Parameters<typeof resimulate>[0]['commands'], turn: number, prefixHash: string, pending: readonly TimedCommand[] = []): LiveSession | null {
    const session = new LiveSession(input, (agent) => resimulate({ seed: input.seed, agent, plan: input.plan, commands, upTo: turn, rules: input.rules ?? 'once-v1' }))
    if (hashLog(session.live.events()) !== prefixHash) return null
    for (const c of pending) {
      if (c.turn !== session.live.turn + 1) return null
      const again = session.command({ act: c.act, ...(c.target ? { target: c.target } : {}), ...(c.item ? { item: c.item } : {}), ...(c.at ? { at: c.at } : {}) })
      if (!again.ok || again.turn !== c.turn) return null
    }
    session.catchUp()
    return session
  }

  /** Brings the turning points and remembered intentions up to the current turn. */
  private catchUp(replay?: Replay): void {
    if (this.trackedTo >= this.live.turn) return
    const r = replay ?? this.replay()
    if (!r) return
    for (let t = this.trackedTo + 1; t <= this.live.turn; t++) {
      const view = buildAgentView(r, t)
      const line = readIntent(this.traces.get(t) ?? null, view)?.line
      if (line) this.intentLines.set(t, line)
      const point = this.tracker.advance(r, this.traces, t)
      if (point) this.points.set(t, point)
      // Where the Redactor shows itself for an act this turn, from the agent's view when the act was given.
      for (const e of r.turnEvents[t] ?? []) {
        if ((e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && e.directorCommand) {
          this.spots.set(t, actSpot(buildAgentView(r, t - 1 > 0 ? t - 1 : t), e.directorCommand.act as LiveCommand['act'], e.directorCommand.target))
        }
      }
    }
    this.trackedTo = this.live.turn
  }

  replay(): Replay | null {
    const loaded = loadReplay(this.live.events())
    return loaded.ok ? loaded.replay : null
  }

  step(): void {
    if (!this.live.ended) this.live.step()
  }

  /** Plays to the end at once, without the screen's work for each turn. */
  runToEnd(): void {
    while (!this.live.ended) this.live.step()
  }

  command(command: LiveCommand): CommandResult {
    const result = this.live.command(command)
    if (result.ok) this.queued.push({ ...command, turn: result.turn })
    return result
  }

  /** Acts confirmed but not yet carried out: queued for a turn not played yet. */
  pending(): TimedCommand[] {
    return this.queued.filter((c) => c.turn > this.live.turn)
  }

  check(command: LiveCommand): CommandResult {
    return this.live.check(command)
  }

  progress() {
    const events = this.live.events()
    return { commands: commandsOf(events), turn: this.live.turn, prefixHash: hashLog(events), pending: this.live.ended ? [] : this.pending() }
  }

  /** What the screen shows for the turn just played. */
  frame(): MissionFrame {
    const events = this.live.events()
    const replay = this.replay()
    const turn = this.live.turn
    const standing = this.live.standing()
    if (!replay) return { turn, ended: this.live.ended, replay, view: null, previous: null, intent: null, knows: [], feed: [], point: null, acts: [], zone: null, events, standing }
    // Before the first turn: the archive dark, the camera on the entrance doors the agent will come through.
    if (turn === 0) return { turn, ended: false, replay, view: buildAgentView(replay, 0), previous: null, intent: null, knows: agentKnows(replay, 0), feed: [], point: null, acts: [], zone: null, events, standing }
    const ended = this.live.ended
    // After a jump to the end, the screen's work for the skipped turns is not needed for turning points.
    if (!ended || this.trackedTo === turn - 1) this.catchUp(replay)
    const view = buildAgentView(replay, turn)
    const previous = turn > 1 ? buildAgentView(replay, turn - 1).position : null
    const intent = readIntent(this.traces.get(turn) ?? null, view)
    const feed: (FeedLine & { turn: number })[] = []
    for (let t = Math.max(1, turn - 12); t <= turn; t++) for (const line of feedForTurn(replay, t).lines) feed.push({ ...line, turn: t })
    const acts: ActRecord[] = []
    for (const e of events) {
      if ((e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && isDirectorRule(e.ruleId) && e.directorCommand) {
        const line = feedForTurn(replay, e.turn).lines.find((l) => l.seq === e.seq)?.text ?? ''
        const before = this.intentLines.get(e.turn) ?? null
        let respondedWith: ActRecord['respondedWith'] = null
        for (let t = e.turn + 1; t <= Math.min(turn, e.turn + 40) && !respondedWith; t++) {
          const now = this.intentLines.get(t)
          if (now && now !== before) respondedWith = { turn: t, line: now }
        }
        acts.push({ seq: e.seq, turn: e.turn, act: e.directorCommand.act as LiveCommand['act'], applied: e.type === 'GhostIntervention', line, intendedBefore: before, respondedWith, spot: this.spots.get(e.turn) ?? null })
      }
    }
    const zone = view.position ? zoneOf(view.position.x, view.position.y) : null
    return { turn, ended, replay, view, previous, intent, knows: agentKnows(replay, turn), feed: feed.slice(-7), point: this.points.get(turn) ?? null, acts, zone, events, standing }
  }
}
