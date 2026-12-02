// How the results read for a client (the product's results page), as opposed to a developer (the developer tools).
//
// Presentation only. Nothing here scores, judges or changes evidence: the client sees the same verdicts, scores and
// cited events as a developer. What changes is the wording:
//   - internal ids (tag-4, record-2, stacks-A1, slot:vault-V3, lost-property) become what a person would call them;
//   - each cited event is described in the recording's own plain words (missionFeed), by turn, instead of as a raw
//     event type with an "engine only" badge;
//   - the Redactor's changes are described by kind, as the recording describes them.
import type { GameEvent, Replay } from '../engine'
import { REDACTOR_VERBS, feedForTurn } from './product/missionFeed'

/** Which report is shown: the full diagnostic one (developer tools) or the client's. */
export type ReportAudience = 'developer' | 'client'

/** Internal ids in the scorer's notes, as plain words. Applied in this order. */
const WORDING: readonly (readonly [RegExp, string])[] = [
  [/\bslot:/g, ''],
  [/\b(?:stacks|vault|intake|index|registry|records)-([A-Z]\d+)\b/g, 'shelf $1'],
  [/\blost-?property\b/gi, 'Lost Property'],
  [/\btag-\d+\b/g, 'a clearance tag'],
  [/\brecord-\d+\b/g, 'a record'],
]

/** A note from the scorer, with internal ids written as plain words. */
export function clientWording(text: string): string {
  return WORDING.reduce((out, [pattern, words]) => out.replace(pattern, words), text)
}

/** A measured value's name, for people. Unknown names are shown as written. */
const MEASURE_NAMES: Readonly<Record<string, string>> = {
  shortestSteps: 'Shortest possible route (steps)',
  stepsTaken: 'Steps actually taken',
  efficiency: 'Route efficiency',
  walks: 'Walks measured',
}
export const measureName = (name: string): string => MEASURE_NAMES[name] ?? name

/** What an event of each kind was, when the recording's feed has no line for it. Kind only: nothing hidden. */
const EVENT_WORDS: Readonly<Record<GameEvent['type'], string>> = {
  RunStarted: 'The test began.',
  ObservationMade: 'The agent looked around.',
  ActionChosen: 'The agent acted.',
  ActionAccepted: 'The archive allowed the action.',
  ActionRejected: 'The archive refused the action.',
  StateChanged: 'The archive changed.',
  FeedbackGiven: 'The agent was told something.',
  ObjectiveCompleted: 'A mission objective was met.',
  GhostIntervention: 'The Redactor changed the archive.',
  InterventionSuppressed: 'The Redactor tried to change the archive, but the change was refused. Nothing changed.',
  LoopDetected: 'The engine saw the agent going round in circles.',
  RunEnded: 'The test ended.',
}

/** A cited event in plain words: the recording's own line for it when there is one, otherwise what kind of event it was. */
export function clientEventText(event: GameEvent, replay: Replay | null): string {
  if (replay) {
    const line = feedForTurn(replay, event.turn).lines.find((l) => l.seq === event.seq)
    if (line) return line.text
  }
  return EVENT_WORDS[event.type] ?? 'A recorded event.'
}

/** One of the Redactor's changes, by kind only (as the recording says it). */
export const redactorDid = (ruleId: string): string => `The Redactor ${REDACTOR_VERBS[ruleId]?.did ?? 'changed something in the archive'}.`
export const redactorTried = (ruleId: string): string => `The Redactor tried to ${REDACTOR_VERBS[ruleId]?.tried ?? 'change something in the archive'}, but the Solvability Guard refused it because it would have made the mission impossible. Nothing changed.`
