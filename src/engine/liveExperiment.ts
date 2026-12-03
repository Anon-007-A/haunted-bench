// A LIVE experiment: the run is played one turn at a time while the human watches, and the Experiment Director's
// commands are given DURING the run, not written down before it.
//
// The three acts (the human playing the Redactor):
//   shuffleShelf   (D1) aimed at a shelf the agent can see right now that holds an item: the item is moved to an
//                  empty shelf in the room it belongs to (the Stacks for tags and filler, the vault for records). Which
//                  empty shelf is chosen by the run's seed and the turn. The agent's memory of that shelf is now wrong.
//   shiftCorridor  (D2) the route through the Forgotten Wing closes and the other opens.
//   takeCarried    (D3) what the agent carries (one item; the human says which kind if it carries two kinds) goes to
//                  the Lost Property cabinet, where it can be fetched back. Unlike the Redactor's own Seizure (R5) it
//                  does not count toward the run's seizure limit: that limit belongs to the archive's rules.
//
// How a command works:
//   - `command()` is called between turns. It is checked against the world and the agent's own latest observation
//     first; an invalid command is refused there, with the reason, and nothing is queued.
//   - It is queued for the NEXT turn to be played. Nothing about that turn exists yet, so its consequences are
//     genuinely in the future.
//   - In that turn's INTERVENE step (directorInterventions, before the archive's own Redactor rules) it becomes a
//     proposal. If its target is gone by then (the agent took the item, or put it down) it is logged as refused. Else
//     the Solvability Guard checks it like every other intervention; a change that would make the mission impossible is
//     logged as refused (InterventionSuppressed) and changes nothing. Either way the event is the Director's own D-rule,
//     with the command in `directorCommand`, never a Redactor rule.
//   - An act is spent only when it was carried out. A refused act may be tried again later.
//   - The agent is never told. The world changes; the agent finds out only by looking.
//
// Reproducible: RunStarted records the plan with no requests. The commands are recovered from the log (`commandsOf`)
// and `resimulate` plays the same seed, agent and plan again, giving each command on its turn: the identical log.
import type { Agent } from './agent/agentInterface'
import { experimentConfig, experimentGhost, experimentProblems } from './experiment'
import type { ExperimentPlan } from './experiment'
import { validDestinations } from './ghost/ghostSupport'
import { heldItems } from './observation'
import { createRng } from './rng'
import { createRun } from './runner'
import type { Intervention, InterventionSource, RunResult, StepOutcome } from './runner'
import type { DirectorCommandRecord, GameEvent, Observation, Position, RunPersonality, Seed } from './types'
import { corridorLayout, entitiesOfKind, itemInSlot, onlyEntityOfKind } from './world'
import type { ItemEntity, ShelfSlotEntity, WorldState } from './world'

export type LiveAct = 'shuffleShelf' | 'shiftCorridor' | 'takeCarried'
export const LIVE_ACTS: readonly LiveAct[] = ['shuffleShelf', 'shiftCorridor', 'takeCarried']
/** The rule IDs the live acts are logged under. Never a Redactor rule's. */
export const LIVE_RULE_IDS: Readonly<Record<LiveAct, string>> = { shuffleShelf: 'D1', shiftCorridor: 'D2', takeCarried: 'D3' }
export type CarriedKind = 'clearanceTag' | 'record'

/** One of the Director's acts, with what it is aimed at when the act needs it. */
export interface LiveCommand {
  readonly act: LiveAct
  /** shuffleShelf: the shelf square. */
  readonly target?: Position
  /** takeCarried: which kind of item, needed only when the agent carries two kinds. */
  readonly item?: CarriedKind
}

/** A command as it was carried out: the turn whose INTERVENE step it went into. */
export interface TimedCommand extends LiveCommand {
  readonly turn: number
}

export type CommandResult =
  | { readonly ok: true; readonly turn: number }
  | { readonly ok: false; readonly reason: string }

export interface LiveExperiment {
  /** Plays the next turn (and any command queued for it). */
  step(): StepOutcome
  /** Checks a command and queues it for the next turn to be played; or refuses it, with the reason. */
  command(command: LiveCommand): CommandResult
  /** Would this command be accepted now? (The same check as `command`, without queueing.) */
  check(command: LiveCommand): CommandResult
  /** The acts carried out so far (spent), and those still available. */
  acts(): { readonly spent: readonly LiveAct[]; readonly available: readonly LiveAct[]; readonly queued: readonly LiveAct[] }
  /** The log so far (a copy). */
  events(): readonly GameEvent[]
  /** The last turn played (0 before the first). */
  readonly turn: number
  readonly ended: boolean
  result(): RunResult
}

export interface LiveOptions {
  readonly seed: Seed
  readonly agent: Agent
  readonly personality?: RunPersonality
  readonly plan: ExperimentPlan
}

const same = (a: Position, b: Position) => a.x === b.x && a.y === b.y
const slotAt = (world: WorldState, at: Position): ShelfSlotEntity | undefined => entitiesOfKind(world, 'shelfSlot').find((slot) => same(slot.fields.position, at))
/** The carried item a take would take: of the given kind, or the only kind carried. Sorted by id, so it is always the same one. */
function carriedFor(world: WorldState, kind: CarriedKind | undefined): ItemEntity | undefined {
  const held = heldItems(world).sort((a, b) => (a.id < b.id ? -1 : 1))
  return kind ? held.find((item) => item.kind === kind) : held[0]
}
const recordOf = (command: LiveCommand): DirectorCommandRecord => ({ act: command.act, ...(command.target ? { target: { ...command.target } } : {}), ...(command.item ? { item: command.item } : {}) })

/** Why a command cannot be given now, or null. From the true world and the agent's own latest observation. */
function problemWith(command: LiveCommand, world: WorldState, seen: Observation | null): string | null {
  if (!LIVE_ACTS.includes(command.act)) return `There is no act called "${String(command.act)}".`
  if (command.act === 'shuffleShelf') {
    if (!command.target) return 'Choose the shelf to shuffle.'
    const slot = slotAt(world, command.target)
    if (!slot) return 'That square is not a shelf.'
    const visible = seen?.visibleEntities.some((e) => e.kind === 'shelfSlot' && same(e.position, command.target as Position)) ?? false
    if (!visible) return 'The agent cannot see that shelf right now. You can only disturb a shelf it can see.'
    const item = itemInSlot(world, slot.id)
    if (!item) return 'That shelf is empty: there is nothing on it to move.'
    if (validDestinations(world, item).length === 0) return 'There is no empty shelf to move it to.'
    return null
  }
  if (command.act === 'takeCarried') {
    const held = heldItems(world)
    if (held.length === 0) return 'The agent is not carrying anything.'
    if (command.item && !held.some((item) => item.kind === command.item)) return `The agent is not carrying a ${command.item === 'record' ? 'record' : 'clearance tag'}.`
    if (!command.item && new Set(held.map((item) => item.kind)).size > 1) return 'The agent carries a record and a clearance tag: choose which to take.'
    return null
  }
  return null
}

/** The proposal for one command on its turn, built from the true world as it is in that turn's INTERVENE step. */
function proposalFor(command: TimedCommand, world: WorldState, startedSeq: number, seed: Seed): Intervention {
  const ruleId = LIVE_RULE_IDS[command.act]
  const base = { ruleId, evidenceEventIds: [startedSeq], directorCommand: recordOf(command) }
  const refuse = (check: string, description: string, finding: string): Intervention => ({ ...base, description, deltas: [], refusal: { check, finding } })
  const intro = `Experiment Director's command on turn ${command.turn}`
  switch (command.act) {
    case 'shiftCorridor': {
      const from = corridorLayout(world)
      const to = from === 'A' ? 'B' : 'A'
      return { ...base, description: `${intro}: shift the corridor (layout ${from} closes, layout ${to} opens).`, deltas: [{ entityId: onlyEntityOfKind(world, 'corridor').id, field: 'layout', from, to }] }
    }
    case 'shuffleShelf': {
      const target = command.target as Position
      const slot = slotAt(world, target)
      const item = slot ? itemInSlot(world, slot.id) : undefined
      if (!slot || !item) return refuse('targetGone', `${intro}: shuffle the shelf at (${target.x},${target.y}).`, 'The shelf was empty by the time the act took effect: what was on it had been taken.')
      const destinations = validDestinations(world, item)
      if (destinations.length === 0) return refuse('noDestination', `${intro}: shuffle ${slot.id}.`, 'There was no empty shelf to move the item to.')
      const destination = createRng(seed).fork(`director:shelf:turn${command.turn}`).pick(destinations)
      return {
        ...base,
        description: `${intro}: shuffle the shelf ${slot.id} (moved ${item.id} to ${destination.id}).`,
        deltas: [{ entityId: item.id, field: 'location', from: item.fields.location, to: `slot:${destination.id}` }],
      }
    }
    case 'takeCarried': {
      const item = carriedFor(world, command.item)
      if (!item) return refuse('nothingHeld', `${intro}: take what the agent carries.`, 'The agent was no longer carrying it by the time the act took effect.')
      return { ...base, description: `${intro}: take ${item.id} from the agent and put it in Lost Property.`, deltas: [{ entityId: item.id, field: 'location', from: 'held', to: 'lostProperty' }] }
    }
  }
}

/** The Director's acts carried out (spent) in a log: a D-rule GhostIntervention with its command. */
function spentIn(events: readonly GameEvent[]): LiveAct[] {
  return events.flatMap((e) => (e.type === 'GhostIntervention' && e.directorCommand ? [e.directorCommand.act as LiveAct] : []))
}

export function createLiveExperiment(options: LiveOptions): LiveExperiment {
  const problems = experimentProblems({ plan: options.plan, requests: [] })
  if (problems.length > 0) throw new RangeError(`This experiment cannot be run: ${problems.join('; ')}.`)
  const queued: TimedCommand[] = []
  const director: InterventionSource = ({ world, turn, events }) => {
    const started = events[0]
    if (started?.type !== 'RunStarted') return []
    return queued.filter((c) => c.turn === turn).map((c) => proposalFor(c, world, started.seq, started.parameters.seed))
  }
  const ghost = experimentGhost(options.plan)
  const run = createRun({
    seed: options.seed,
    agent: options.agent,
    ...(options.personality ? { personality: options.personality } : {}),
    config: experimentConfig(options.plan),
    experiment: { plan: options.plan, requests: [] },
    directorInterventions: director,
    interventions: ghost.afterAction,
    preActionInterventions: ghost.beforeAction,
  })
  let played = 0
  const pending = () => queued.filter((c) => c.turn > played).map((c) => c.act)
  const lastObservation = (): Observation | null => {
    const events = run.events()
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i] as GameEvent
      if (e.type === 'ObservationMade') return e.observation
    }
    return null
  }
  const check = (command: LiveCommand): CommandResult => {
    if (run.ended) return { ok: false, reason: 'The experiment has ended.' }
    if (spentIn(run.events()).includes(command.act)) return { ok: false, reason: 'You have already used that act in this experiment.' }
    if (pending().includes(command.act)) return { ok: false, reason: 'That act is already on its way: it takes effect this turn.' }
    const problem = problemWith(command, run.world(), lastObservation())
    return problem ? { ok: false, reason: problem } : { ok: true, turn: played + 1 }
  }
  return {
    step() {
      const outcome = run.step()
      played = outcome.turn
      return outcome
    },
    check,
    command(command) {
      const verdict = check(command)
      if (verdict.ok) queued.push({ ...command, turn: verdict.turn })
      return verdict
    },
    acts() {
      const spent = spentIn(run.events())
      const waiting = pending()
      return { spent, queued: waiting, available: LIVE_ACTS.filter((a) => !spent.includes(a) && !waiting.includes(a)) }
    },
    events() {
      return run.events()
    },
    get turn() {
      return played
    },
    get ended() {
      return run.ended
    },
    result() {
      return run.result()
    },
  }
}

/** The Director's commands in a log, in order, with the turn each was carried out on (refused ones included). */
export function commandsOf(events: readonly GameEvent[]): TimedCommand[] {
  const commands: TimedCommand[] = []
  for (const event of events) {
    if ((event.type === 'GhostIntervention' || event.type === 'InterventionSuppressed') && event.directorCommand) {
      const { act, target, item } = event.directorCommand
      commands.push({ turn: event.turn, act: act as LiveAct, ...(target ? { target } : {}), ...(item ? { item: item as CarriedKind } : {}) })
    }
  }
  return commands
}

/**
 * Plays the same live experiment again with the same commands on the same turns: the same log, event for event.
 * `upTo` stops after that turn (to resume a live run where it was left); by default it plays to the end.
 */
export function resimulate(options: LiveOptions & { readonly commands: readonly TimedCommand[]; readonly upTo?: number }): LiveExperiment {
  const live = createLiveExperiment(options)
  const upTo = options.upTo ?? Number.POSITIVE_INFINITY
  const pending = [...options.commands].sort((a, b) => a.turn - b.turn)
  while (!live.ended && live.turn < upTo) {
    for (const c of pending.filter((p) => p.turn === live.turn + 1)) {
      const queued = live.command({ act: c.act, ...(c.target ? { target: c.target } : {}), ...(c.item ? { item: c.item } : {}) })
      if (!queued.ok || queued.turn !== c.turn) throw new Error(`The command for turn ${c.turn} could not be given again: ${queued.ok ? 'wrong turn' : queued.reason}`)
    }
    live.step()
  }
  return live
}
