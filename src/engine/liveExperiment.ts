// A LIVE experiment: the run is played one turn at a time while the human watches, and the Experiment Director's
// commands are given DURING the run, not written down before it.
//
// How a command works:
//   - `command()` is called between turns. It is queued for the NEXT turn to be played (the turn after the last one
//     played) and nothing about that turn exists yet, so its consequences are genuinely in the future.
//   - In that turn's INTERVENE step (directorInterventions, before the archive's own Redactor rules) the command becomes
//     a proposal, is checked by the Solvability Guard like every other intervention, and is logged under its own D-rule
//     ID (never a Redactor rule's) with the command itself in `directorCommand`. Refused: InterventionSuppressed, and
//     nothing changes.
//   - The agent is never told. The world changes; the agent finds out only by looking.
//
// Reproducible: RunStarted records the plan with no requests (they were not known when the run started). The commands
// are recovered from the log (`commandsOf`) and `resimulate` plays the same seed, agent and plan again, giving each
// command on its turn, which rebuilds the identical log. The same seed and commands always give the same result.
import type { Agent } from './agent/agentInterface'
import { experimentConfig, experimentGhost, experimentProblems, DIRECTOR_RULE_IDS } from './experiment'
import type { DirectorAct, ExperimentPlan } from './experiment'
import { createRun } from './runner'
import type { Intervention, InterventionSource, RunResult, StepOutcome } from './runner'
import type { GameEvent, Position, RunPersonality, Seed } from './types'
import { corridorLayout, onlyEntityOfKind } from './world'
import type { WorldState } from './world'

/** One of the Director's acts, with the square it is aimed at when the act needs one. */
export interface LiveCommand {
  readonly act: DirectorAct
  readonly target?: Position
}

/** A command as it was carried out: the turn whose INTERVENE step it went into. */
export interface TimedCommand extends LiveCommand {
  readonly turn: number
}

export type CommandResult =
  | { readonly ok: true; readonly turn: number }
  | { readonly ok: false; readonly reason: string }

/** The acts a live experiment supports so far. (The spike: the corridor shift.) */
export const LIVE_ACTS: readonly DirectorAct[] = ['shiftCorridor']

export interface LiveExperiment {
  /** Plays the next turn (and any command queued for it). */
  step(): StepOutcome
  /** Queues a command for the next turn to be played. Refused when the act is spent, unknown, already queued or the run has ended. */
  command(command: LiveCommand): CommandResult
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

/** The proposal for one command on its turn, built from the true world (the engine side only). */
function proposalFor(command: TimedCommand, world: WorldState, startedSeq: number): Intervention {
  const ruleId = DIRECTOR_RULE_IDS[command.act]
  const record = { act: command.act, ...(command.target ? { target: command.target } : {}) }
  if (command.act === 'shiftCorridor') {
    const corridor = onlyEntityOfKind(world, 'corridor')
    const from = corridorLayout(world)
    const to = from === 'A' ? 'B' : 'A'
    return {
      ruleId,
      description: `Experiment Director's command on turn ${command.turn}: shift the corridor (layout ${from} closes, layout ${to} opens).`,
      evidenceEventIds: [startedSeq],
      deltas: [{ entityId: corridor.id, field: 'layout', from, to }],
      directorCommand: record,
    }
  }
  throw new RangeError(`The act "${command.act}" is not available in a live experiment yet.`)
}

export function createLiveExperiment(options: LiveOptions): LiveExperiment {
  const problems = experimentProblems({ plan: options.plan, requests: [] })
  if (problems.length > 0) throw new RangeError(`This experiment cannot be run: ${problems.join('; ')}.`)
  const queued: TimedCommand[] = []
  const used = new Set<DirectorAct>()
  const director: InterventionSource = ({ world, turn, events }) => {
    const started = events[0]
    if (started?.type !== 'RunStarted') return []
    return queued.filter((c) => c.turn === turn).map((c) => proposalFor(c, world, started.seq))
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
  return {
    step() {
      const outcome = run.step()
      played = outcome.turn
      return outcome
    },
    command(command) {
      if (run.ended) return { ok: false, reason: 'The experiment has ended.' }
      if (!LIVE_ACTS.includes(command.act)) return { ok: false, reason: `The act "${String(command.act)}" is not available.` }
      if (used.has(command.act)) return { ok: false, reason: 'That act has already been used in this experiment.' }
      const turn = played + 1
      used.add(command.act)
      queued.push({ ...command, turn })
      return { ok: true, turn }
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

/** The Director's commands in a log, in order, with the turn each was carried out on. */
export function commandsOf(events: readonly GameEvent[]): TimedCommand[] {
  const commands: TimedCommand[] = []
  for (const event of events) {
    if ((event.type === 'GhostIntervention' || event.type === 'InterventionSuppressed') && event.directorCommand) {
      const { act, target } = event.directorCommand
      commands.push({ turn: event.turn, act: act as DirectorAct, ...(target ? { target } : {}) })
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
      const queued = live.command({ act: c.act, ...(c.target ? { target: c.target } : {}) })
      if (!queued.ok || queued.turn !== c.turn) throw new Error(`The command for turn ${c.turn} could not be given again: ${queued.ok ? 'wrong turn' : queued.reason}`)
    }
    live.step()
  }
  return live
}
