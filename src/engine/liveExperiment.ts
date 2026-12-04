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
// Two sets of rules (`rules`, recorded in RunStarted as `liveRules`):
//   once-v1   the original: each act may be carried out once. Logs made before `liveRules` existed are these.
//   dread-v1  a shared budget of Dread (DREAD_RULES): each act costs Dread and may be carried out up to twice. An act
//             that is refused, or could not be carried out, costs nothing. The archive gives Dread back when the agent
//             reaches its milestones (the vault opened, the record verified): it grows more desperate as the agent
//             closes in. Everything is counted from the log (`dreadFromLog`), so a replay counts it the same way.
//
// Reproducible: RunStarted records the plan with no requests. The commands are recovered from the log (`commandsOf`)
// and `resimulate` plays the same seed, agent and plan again, giving each command on its turn: the identical log.
import type { Agent } from './agent/agentInterface'
import { experimentConfig, experimentGhost, experimentProblems } from './experiment'
import type { ExperimentPlan } from './experiment'
import { validDestinations } from './ghost/ghostSupport'
import { heldItems } from './observation'
import { createRng } from './rng'
import { AGENT_START, NULL_ARCHIVE_MAP } from './missions/nullArchive'
import { createRun } from './runner'
import type { Intervention, InterventionSource, RunResult, StepOutcome } from './runner'
import type { DirectorCommandRecord, GameEvent, Observation, Position, RunPersonality, Seed } from './types'
import { corridorLayout, entitiesOfKind, isPassable, itemInSlot, onlyEntityOfKind, zoneAt } from './world'
import type { ItemEntity, ShelfSlotEntity, WorldState } from './world'

export type LiveAct = 'shuffleShelf' | 'shiftCorridor' | 'takeCarried' | 'shove'
type BaseAct = 'shuffleShelf' | 'shiftCorridor' | 'takeCarried'
/** The original three acts (once-v1 and dread-v1). */
export const LIVE_ACTS: readonly LiveAct[] = ['shuffleShelf', 'shiftCorridor', 'takeCarried']
/** Under the haunt rules the Redactor also has the poltergeist shove. */
export const HAUNT_ACTS: readonly LiveAct[] = ['shuffleShelf', 'shiftCorridor', 'takeCarried', 'shove']
/** The rule IDs the live acts are logged under. Never a Redactor rule's. */
export const LIVE_RULE_IDS: Readonly<Record<LiveAct, string>> = { shuffleShelf: 'D1', shiftCorridor: 'D2', takeCarried: 'D3', shove: 'D4' }
export type CarriedKind = 'clearanceTag' | 'record'

/** One of the Director's acts, with what it is aimed at when the act needs it. */
export interface LiveCommand {
  readonly act: LiveAct
  /** shuffleShelf: the shelf square. */
  readonly target?: Position
  /** takeCarried: which kind of item, needed only when the agent carries two kinds. */
  readonly item?: CarriedKind
  /** haunt-v1: the square the Redactor stands on when it gives the command (required under those rules). */
  readonly at?: Position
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
  /** The acts carried out so far (spent, once per use), those queued, and those still available. */
  acts(): { readonly spent: readonly LiveAct[]; readonly available: readonly LiveAct[]; readonly queued: readonly LiveAct[] }
  /** The rules, the Dread left (after reserving queued acts), and each act's standing. */
  standing(): { readonly rules: LiveRules; readonly dread: number | null; readonly max: number | null; readonly reserved: number; readonly acts: Readonly<Record<LiveAct, ActStanding>> }
  /** The log so far (a copy). */
  events(): readonly GameEvent[]
  /** The last turn played (0 before the first). */
  readonly turn: number
  readonly ended: boolean
  result(): RunResult
}

export type LiveRules = 'once-v1' | 'dread-v1' | 'haunt-v1'

export interface LiveOptions {
  readonly seed: Seed
  readonly agent: Agent
  readonly personality?: RunPersonality
  readonly plan: ExperimentPlan
  /** The acts' rules. Default: 'once-v1' (the original rules, and what logs without `liveRules` were played under). */
  readonly rules?: LiveRules
}

/** The Dread budget (dread-v1). */
export const DREAD_RULES = {
  start: 10,
  max: 10,
  cost: { shuffleShelf: 2, takeCarried: 3, shiftCorridor: 4 } as Readonly<Record<BaseAct, number>>,
  maxUses: 2,
  /** Dread the archive regains when the agent completes these objectives. */
  milestones: { unlockVault: 2, verifyRecord: 2 } as Readonly<Record<string, number>>,
} as const

/**
 * The haunt rules (haunt-v1): the Redactor is a ghost that roams the archive. Dread regenerates, acts have cooldowns
 * instead of a use limit, and every act must be given from a square the Redactor could have reached, within reach of
 * what it acts on. All of it is counted from the log. One object, so it is easy to tune.
 */
export const HAUNT_RULES = {
  start: 10,
  max: 10,
  /** One Dread comes back every this many turns. */
  regenEvery: 8,
  cost: { shuffleShelf: 2, takeCarried: 3, shiftCorridor: 4, shove: 3 } as Readonly<Record<LiveAct, number>>,
  /** Turns before the same act can be carried out again (counted from its last carried-out use; a refusal starts none). */
  cooldown: { shuffleShelf: 10, takeCarried: 20, shiftCorridor: 30, shove: 25 } as Readonly<Record<LiveAct, number>>,
  /** Squares the Redactor can cover each turn (through walls). */
  speed: 2,
  /** How close the Redactor must be (in squares, either direction) to act. */
  reach: { shuffleShelf: 3, takeCarried: 2, shiftCorridor: 4, shove: 3 } as Readonly<Record<LiveAct, number>>,
  /** The poltergeist shove throws the agent this many squares, at most. */
  shoveDistance: 3,
  milestones: { unlockVault: 2, verifyRecord: 2 } as Readonly<Record<string, number>>,
} as const
/** Where the Redactor stands when the mission begins: the entrance, where the agent comes in. */
export const HAUNT_START: Position = { x: AGENT_START.x, y: AGENT_START.y }

const costOf = (rules: LiveRules, act: LiveAct): number => (rules === 'haunt-v1' ? HAUNT_RULES.cost[act] : DREAD_RULES.cost[act as BaseAct] ?? 0)
const chebyshev = (a: Position, b: Position) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))

/** The rules a live log was played under, from its RunStarted event. */
export function liveRulesOf(events: readonly GameEvent[]): LiveRules {
  const first = events[0]
  if (first?.type !== 'RunStarted') return 'once-v1'
  const rules = first.parameters.liveRules
  return rules === 'dread-v1' || rules === 'haunt-v1' ? rules : 'once-v1'
}

export interface DreadState {
  readonly rules: LiveRules
  /** Dread left (dread-v1); null under once-v1, which has no budget. */
  readonly dread: number | null
  readonly max: number | null
  /** Acts carried out, by kind. */
  readonly uses: Readonly<Record<LiveAct, number>>
  /** The turn each kind was last carried out on. */
  readonly lastUse: Readonly<Partial<Record<LiveAct, number>>>
  /** Dread regained at milestones, in order. */
  readonly refunds: readonly { readonly turn: number; readonly objective: string; readonly amount: number }[]
  /** Dread spent on carried-out acts, in total. */
  readonly spent: number
}

/** The Dread state after a log: what was spent on acts carried out, regained at milestones (and over time, under haunt-v1). Refused acts cost nothing. */
export function dreadFromLog(events: readonly GameEvent[], rules: LiveRules = liveRulesOf(events)): DreadState {
  const uses: Record<LiveAct, number> = { shuffleShelf: 0, shiftCorridor: 0, takeCarried: 0, shove: 0 }
  const lastUse: Partial<Record<LiveAct, number>> = {}
  const refunds: { turn: number; objective: string; amount: number }[] = []
  const haunt = rules === 'haunt-v1'
  const max = haunt ? HAUNT_RULES.max : DREAD_RULES.max
  let dread: number = haunt ? HAUNT_RULES.start : DREAD_RULES.start
  let spent = 0
  let at = 0
  const advance = (turn: number) => {
    if (haunt) for (let k = at + 1; k <= turn; k++) if (k % HAUNT_RULES.regenEvery === 0) dread = Math.min(max, dread + 1)
    at = Math.max(at, turn)
  }
  for (const e of events) {
    advance(e.turn)
    if (e.type === 'GhostIntervention' && e.directorCommand) {
      const act = e.directorCommand.act as LiveAct
      if (!(act in uses)) continue
      uses[act] += 1
      lastUse[act] = e.turn
      spent += costOf(rules, act)
      dread -= costOf(rules, act)
    } else if (e.type === 'ObjectiveCompleted' && rules !== 'once-v1') {
      const amount = (haunt ? HAUNT_RULES.milestones : DREAD_RULES.milestones)[e.objectiveId]
      if (amount) {
        const gained = Math.min(amount, max - dread)
        if (gained > 0) {
          dread += gained
          refunds.push({ turn: e.turn, objective: e.objectiveId, amount: gained })
        }
      }
    }
  }
  return rules === 'once-v1' ? { rules, dread: null, max: null, uses, lastUse, refunds: [], spent: 0 } : { rules, dread, max, uses, lastUse, refunds, spent }
}
/** One act's standing now: its cost, uses left, and why it cannot be given (null when it can, before aiming). */
export interface ActStanding {
  readonly cost: number | null
  /** Uses left; null when there is no limit (haunt-v1 limits by cooldown instead). */
  readonly usesLeft: number | null
  readonly reason: string | null
  /** haunt-v1: turns until the act is ready again (0 when it is). */
  readonly readyIn?: number
}

const same = (a: Position, b: Position) => a.x === b.x && a.y === b.y
const slotAt = (world: WorldState, at: Position): ShelfSlotEntity | undefined => entitiesOfKind(world, 'shelfSlot').find((slot) => same(slot.fields.position, at))
/** The carried item a take would take: of the given kind, or the only kind carried. Sorted by id, so it is always the same one. */
function carriedFor(world: WorldState, kind: CarriedKind | undefined): ItemEntity | undefined {
  const held = heldItems(world).sort((a, b) => (a.id < b.id ? -1 : 1))
  return kind ? held.find((item) => item.kind === kind) : held[0]
}
const recordOf = (command: LiveCommand): DirectorCommandRecord => ({ act: command.act, ...(command.target ? { target: { ...command.target } } : {}), ...(command.item ? { item: command.item } : {}), ...(command.at ? { at: { ...command.at } } : {}) })

/** Why a command cannot be given now, or null. From the true world and the agent's own latest observation. */
function problemWith(command: LiveCommand, world: WorldState, seen: Observation | null): string | null {
  if (!HAUNT_ACTS.includes(command.act)) return `There is no act called "${String(command.act)}".`
  if (command.act === 'shove') return null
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
  // Under the haunt rules the agent must still be within the Redactor's reach when the act lands (two squares of slack:
  // the Redactor measured from where the agent was last seen, and the agent has moved since).
  if (command.at && (command.act === 'takeCarried' || command.act === 'shove')) {
    const agentAt = onlyEntityOfKind(world, 'agent').fields.position
    if (chebyshev(agentAt, command.at) > HAUNT_RULES.reach[command.act] + 2) return refuse('tooFar', `${intro}: ${command.act === 'shove' ? 'shove the agent' : 'take what the agent carries'}.`, 'The agent was out of reach by the time the act took effect.')
  }
  switch (command.act) {
    case 'shove': {
      const agent = onlyEntityOfKind(world, 'agent')
      const from = agent.fields.position
      const ghostAt = command.at ?? from
      let dx = Math.sign(from.x - ghostAt.x)
      let dy = Math.sign(from.y - ghostAt.y)
      if (dx === 0 && dy === 0) {
        const away = createRng(seed).fork(`director:shove:turn${command.turn}`).pick([[1, 0], [-1, 0], [0, 1], [0, -1]] as const)
        dx = away[0]
        dy = away[1]
      }
      let to: Position = from
      for (let k = 1; k <= HAUNT_RULES.shoveDistance; k++) {
        const next = { x: from.x + dx * k, y: from.y + dy * k }
        if (!isPassable(world, next)) break
        to = next
      }
      if (same(to, from)) return refuse('noRoom', `${intro}: shove the agent.`, 'There was no open floor behind it to throw it onto.')
      return { ...base, description: `${intro}: shove the agent from (${from.x},${from.y}) to (${to.x},${to.y}).`, deltas: [{ entityId: agent.id, field: 'position', from, to }] }
    }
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
  const rules: LiveRules = options.rules ?? 'once-v1'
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
    ...(rules !== 'once-v1' ? { liveRules: rules } : {}),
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
  /** Why this kind of act cannot be given now, whatever it is aimed at (null when it can). */
  const budgetProblem = (act: LiveAct): string | null => {
    if (run.ended) return 'The experiment has ended.'
    if (pending().includes(act)) return 'That act is already on its way: it takes effect this turn.'
    if (rules === 'once-v1') return spentIn(run.events()).includes(act) ? 'You have already used that act in this experiment.' : null
    if (!kinds.includes(act)) return 'That act is not part of these rules.'
    const state = dreadFromLog(run.events(), rules)
    if (rules === 'dread-v1' && state.uses[act] >= DREAD_RULES.maxUses) return `You have used that act ${DREAD_RULES.maxUses === 2 ? 'twice' : `${DREAD_RULES.maxUses} times`}.`
    if (rules === 'haunt-v1') {
      const last = state.lastUse[act]
      const wait = last === undefined ? 0 : last + HAUNT_RULES.cooldown[act] - (played + 1)
      if (wait > 0) return `Ready in ${wait} turn${wait === 1 ? '' : 's'}.`
    }
    const left = (state.dread ?? 0) - reserved()
    const cost = costOf(rules, act)
    return cost > left ? `Not enough Dread (needs ${cost}, you have ${left}).` : null
  }
  const reserved = () => (rules !== 'once-v1' ? pending().reduce((sum, act) => sum + costOf(rules, act), 0) : 0)
  /** Haunt rules: where the Redactor says it stands must be reachable in the time since it last acted, and in reach of its target. */
  const positionProblem = (command: LiveCommand): string | null => {
    const at = command.at
    if (!at || !Number.isInteger(at.x) || !Number.isInteger(at.y)) return 'Say where the Redactor is standing.'
    if (at.x < 0 || at.y < 0 || at.x >= NULL_ARCHIVE_MAP.width || at.y >= NULL_ARCHIVE_MAP.height) return 'The Redactor cannot stand outside the archive.'
    let lastAt: Position = HAUNT_START
    let lastTurn = 0
    for (const e of run.events()) if ((e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && e.directorCommand?.at) { lastAt = e.directorCommand.at; lastTurn = e.turn }
    for (const c of queued) if (c.turn > played && c.at && c.turn >= lastTurn) { lastAt = c.at; lastTurn = c.turn }
    if (chebyshev(at, lastAt) > HAUNT_RULES.speed * Math.max(0, played + 1 - lastTurn)) return `The Redactor cannot get there that fast: it covers ${HAUNT_RULES.speed} squares a turn.`
    const reach = HAUNT_RULES.reach[command.act]
    if (command.act === 'shuffleShelf' && command.target && chebyshev(at, command.target) > reach) return `Too far from that shelf: come within ${reach} squares of it.`
    if (command.act === 'takeCarried' || command.act === 'shove') {
      // Measured from where the agent was last seen (what the Redactor sees); the act is checked again when it lands.
      const agentAt = lastObservation()?.agentPosition ?? onlyEntityOfKind(run.world(), 'agent').fields.position
      if (chebyshev(at, agentAt) > reach) return `Too far from the agent: come within ${reach} squares of it.`
    }
    if (command.act === 'shiftCorridor') {
      // The Forgotten Wing: its zone, and the two routes through it.
      let near = [...NULL_ARCHIVE_MAP.corridorLayouts.A, ...NULL_ARCHIVE_MAP.corridorLayouts.B].some((tile) => chebyshev(at, tile) <= reach)
      for (let y = at.y - reach; y <= at.y + reach && !near; y++) for (let x = at.x - reach; x <= at.x + reach && !near; x++) if (zoneAt(NULL_ARCHIVE_MAP, { x, y }) === 'shiftingCorridor') near = true
      if (!near) return `Too far from the corridor: come within ${reach} squares of the Forgotten Wing.`
    }
    return null
  }
  const kinds: readonly LiveAct[] = rules === 'haunt-v1' ? HAUNT_ACTS : LIVE_ACTS
  const check = (command: LiveCommand): CommandResult => {
    if (!HAUNT_ACTS.includes(command.act)) return { ok: false, reason: `There is no act called "${String(command.act)}".` }
    const budget = budgetProblem(command.act)
    if (budget) return { ok: false, reason: budget }
    if (rules === 'haunt-v1') {
      const where = positionProblem(command)
      if (where) return { ok: false, reason: where }
    }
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
      if (rules === 'once-v1') return { spent, queued: waiting, available: LIVE_ACTS.filter((a) => !spent.includes(a) && !waiting.includes(a)) }
      return { spent, queued: waiting, available: kinds.filter((a) => budgetProblem(a) === null) }
    },
    standing() {
      const state = dreadFromLog(run.events(), rules)
      const standingOf = (act: LiveAct): ActStanding => {
        if (rules === 'haunt-v1') {
          const last = state.lastUse[act]
          const readyIn = last === undefined ? 0 : Math.max(0, last + HAUNT_RULES.cooldown[act] - (played + 1))
          return { cost: HAUNT_RULES.cost[act], usesLeft: null, reason: budgetProblem(act), readyIn }
        }
        return { cost: rules === 'dread-v1' ? costOf(rules, act) : null, usesLeft: rules === 'dread-v1' ? Math.max(0, DREAD_RULES.maxUses - state.uses[act]) : state.uses[act] > 0 ? 0 : 1, reason: budgetProblem(act) }
      }
      // Only the acts these rules have (the original three, or four under the haunt rules).
      const acts = Object.fromEntries(kinds.map((act) => [act, standingOf(act)])) as Record<LiveAct, ActStanding>
      return { rules, dread: state.dread === null ? null : state.dread - reserved(), max: state.max, reserved: reserved(), acts }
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
      const { act, target, item, at } = event.directorCommand
      commands.push({ turn: event.turn, act: act as LiveAct, ...(target ? { target } : {}), ...(item ? { item: item as CarriedKind } : {}), ...(at ? { at } : {}) })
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
      const queued = live.command({ act: c.act, ...(c.target ? { target: c.target } : {}), ...(c.item ? { item: c.item } : {}), ...(c.at ? { at: c.at } : {}) })
      if (!queued.ok || queued.turn !== c.turn) throw new Error(`The command for turn ${c.turn} could not be given again: ${queued.ok ? 'wrong turn' : queued.reason}`)
    }
    live.step()
  }
  return live
}
