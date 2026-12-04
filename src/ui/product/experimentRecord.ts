import { STANDARD_PLAN, isDirectorRule } from '../../engine'
import type { Experiment, GameEvent, Replay, RunAssessment, RunEnd, SkillName } from '../../engine'
import { outcomeLabel, reasonLabel } from '../resultsModel'
import { zoneOf, ROOM_TITLES } from './archiveRooms'
import { feedForTurn, REDACTOR_VERBS } from './missionFeed'

// The experiment report: what the human set, what the environment changed, what the human did, and what the agent did,
// each kept apart, from the event log alone. Nothing here explains WHY the agent did something: it says what the log
// shows happened, in order, and which verdicts rest on events the human caused.

export interface ActorTally {
  readonly agent: { readonly actions: number; readonly refused: number; readonly rooms: readonly string[]; readonly itemsTaken: number }
  readonly redactor: { readonly changes: readonly { readonly ruleId: string; readonly did: string; readonly count: number }[]; readonly refused: number }
  /** The human's acts, in order (none, one for an older one-token experiment, up to three for a live mission). */
  readonly acts: readonly ActRecordEntry[]
}

export interface ActRecordEntry {
  readonly turn: number
  /** The engine rule the act ran under (D1 shuffle, D2 corridor, D3 take). */
  readonly ruleId: string
  /** Applied (the archive changed), or refused (nothing changed). */
  readonly applied: boolean
  /** What it was, in the feed's own words ("Your act: you …" / "Your act was refused: …"). */
  readonly line: string
  /** The events of the act (and its change), as the log numbers them. */
  readonly eventIds: readonly number[]
  /** What the agent did on the turns after it, in the feed's own words (at most a few turns). */
  readonly after: readonly { readonly turn: number; readonly lines: readonly string[] }[]
}

/** The experiment a run was played under, from its RunStarted event; the standard one for runs made before experiments. */
export function experimentOf(events: readonly GameEvent[]): Experiment {
  const first = events[0]
  return first?.type === 'RunStarted' && first.parameters.experiment ? first.parameters.experiment : { plan: STANDARD_PLAN, requests: [] }
}

/** Who changed what, from the log. */
export function tallyActors(replay: Replay): ActorTally {
  let actions = 0
  let refused = 0
  let itemsTaken = 0
  let carried = 0
  const rooms: string[] = []
  const changes = new Map<string, number>()
  let redactorRefused = 0
  const acts: ActRecordEntry[] = []
  for (let t = 0; t <= replay.lastTurn; t++) {
    for (const event of replay.turnEvents[t] ?? []) {
      if (event.type === 'ActionChosen') actions += 1
      if (event.type === 'ActionRejected') refused += 1
      if (event.type === 'ObservationMade') {
        const zone = zoneOf(event.observation.agentPosition.x, event.observation.agentPosition.y)
        const title = zone ? ROOM_TITLES[zone].title : null
        if (title && !rooms.includes(title)) rooms.push(title)
        if (event.observation.inventory.length > carried) itemsTaken += event.observation.inventory.length - carried
        carried = event.observation.inventory.length
      }
      if ((event.type === 'GhostIntervention' || event.type === 'InterventionSuppressed') && isDirectorRule(event.ruleId)) {
        const applied = event.type === 'GhostIntervention'
        const change = (replay.turnEvents[t] ?? []).find((e) => e.type === 'StateChanged' && e.causeEventId === event.seq)
        const after: { turn: number; lines: string[] }[] = []
        for (let u = t + 1; u <= replay.lastTurn && after.length < 4; u++) {
          const lines = feedForTurn(replay, u).lines.filter((line) => line.tone === 'action' || line.tone === 'told' || line.tone === 'refused').map((line) => line.text)
          if (lines.length > 0) after.push({ turn: u, lines })
        }
        const line = feedForTurn(replay, t).lines.find((l) => l.seq === event.seq)?.text ?? (applied ? 'Your act changed the archive.' : 'Your act was refused. Nothing changed.')
        acts.push({ turn: t, ruleId: event.ruleId, applied, line, eventIds: [event.seq, ...(change ? [change.seq] : [])], after })
      } else if (event.type === 'GhostIntervention') {
        changes.set(event.ruleId, (changes.get(event.ruleId) ?? 0) + 1)
      } else if (event.type === 'InterventionSuppressed') {
        redactorRefused += 1
      }
    }
  }
  return {
    agent: { actions, refused, rooms, itemsTaken },
    redactor: { changes: [...changes.entries()].sort().map(([ruleId, count]) => ({ ruleId, count, did: REDACTOR_VERBS[ruleId]?.did ?? 'changed something' })), refused: redactorRefused },
    acts,
  }
}

/** The skills whose verdict rests in part on the human's acts (their events are among the evidence). */
export function skillsResting(assessment: RunAssessment, acts: readonly ActRecordEntry[]): SkillName[] {
  if (acts.length === 0) return []
  const ids = new Set(acts.flatMap((act) => act.eventIds))
  return assessment.skills.filter((skill) => skill.evidence.some((id) => ids.has(id))).map((skill) => skill.skill)
}

/** What the human's acts changed, in one sentence, from the comparison alone. */
export function comparisonVerdict(c: Comparison): string {
  const changed: string[] = []
  if (c.outcome.with !== c.outcome.without) changed.push('the outcome')
  if (c.turns.with !== c.turns.without) changed.push(`the length (${c.turns.with - c.turns.without > 0 ? '+' : ''}${c.turns.with - c.turns.without} turns)`)
  const skills = c.skills.filter((s) => s.with !== s.without).map((s) => s.skill)
  if (skills.length > 0) changed.push(`the ${skills.join(' and ')} verdict${skills.length === 1 ? '' : 's'}`)
  return changed.length === 0 ? 'Your acts changed nothing that was measured: the agent finished the same way, in the same number of turns, with the same verdicts.' : `Your acts changed ${changed.join(', ')}.`
}

export interface Comparison {
  readonly outcome: { readonly with: string; readonly without: string }
  readonly turns: { readonly with: number; readonly without: number }
  readonly skills: readonly { readonly skill: SkillName; readonly with: string; readonly without: string }[]
}

/** The run with the human's acts against the same experiment without them: same seed, agent and conditions. */
export function compareRuns(withIt: RunAssessment, without: RunAssessment): Comparison {
  const outcome = (a: RunAssessment) => (a.mission.outcome === 'incomplete' ? 'Incomplete' : `${outcomeLabel(a.mission.outcome)}${a.mission.reason ? `: the test ${reasonLabel(a.mission.reason as RunEnd['reason'])}` : ''}`)
  const status = (a: RunAssessment, skill: SkillName) => a.skills.find((s) => s.skill === skill)?.status ?? 'not_tested'
  return {
    outcome: { with: outcome(withIt), without: outcome(without) },
    turns: { with: withIt.mission.turns, without: without.mission.turns },
    skills: withIt.skills.map((s) => ({ skill: s.skill, with: status(withIt, s.skill), without: status(without, s.skill) })),
  }
}
