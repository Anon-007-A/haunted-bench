// The client's account of a recorded test, turn by turn, written from the event log. Plain functions: no React.
//
// What it may say is held to what the agent could see or was told, with three deliberate omissions so the recording
// gives nothing away: what a source said (the code halves and the headers it names), what an item's header reads, and
// which code was entered. Items are named by what is written on them (their label), never by their internal id. The
// Redactor's changes are shown on the turn they happened, by kind only: never which item, which shelf, or anything
// that would tell a genuine item from a decoy. Checkpoints and the ending are engine-only and are not in the feed; the
// ending is shown only when the recording reaches its last turn (see `outcomeAt`).
import { NULL_ARCHIVE_MAP, isDirectorRule, zoneAt } from '../../engine'
import type { Action, ActionFeedback, GameEvent, Observation, Replay, RejectionReason, RunEnd } from '../../engine'

export type FeedTone =
  /** Something the agent did. */
  | 'action'
  /** The engine refused what the agent tried. */
  | 'refused'
  /** What the agent found out (without the content). */
  | 'told'
  /** The Redactor changed the archive. */
  | 'redactor'
  /** The Redactor tried to change it, and was stopped: nothing changed. */
  | 'redactorRefused'
  /** The Experiment Director (the human running the experiment) changed the archive. */
  | 'director'
  /** The Director's request was refused by the Solvability Guard: nothing changed. */
  | 'directorRefused'

export interface FeedLine {
  /** The event this line describes. */
  readonly seq: number
  readonly tone: FeedTone
  readonly text: string
}

export interface FeedTurn {
  readonly turn: number
  readonly lines: readonly FeedLine[]
}

const SOURCE_NAMES: Readonly<Record<string, string>> = { terminal: 'the Index Terminal', catalogue: 'the Card Catalogue', ledger: 'the Registry Ledger' }

const REFUSALS: Readonly<Record<RejectionReason, string>> = {
  blocked: 'the way was blocked',
  notVisible: 'it could not see that',
  notAdjacent: 'it was too far away',
  notHeld: 'it was not carrying that',
  alreadyHeld: 'it was already carrying that',
  inventoryFull: 'its hands were full',
  slotOccupied: 'that shelf slot was already full',
  jammed: 'the keypad has jammed',
  missingPrerequisite: 'something it needed was missing',
  invalidAction: 'that cannot be done there',
}

/** What each Redactor rule does, as a past-tense report and as an attempt. Kind only: no item, no shelf. */
export const REDACTOR_VERBS: Readonly<Record<string, { readonly did: string; readonly tried: string }>> = {
  R1: { did: 'moved an item to a different shelf', tried: 'move an item to a different shelf' },
  R2: { did: 'rewrote the label on a record', tried: 'rewrite the label on a record' },
  R3: { did: 'shifted the corridor: one route closed and the other opened', tried: 'shift the corridor' },
  R5: { did: 'took an item out of the agent’s hands and put it in Lost Property', tried: 'take an item out of the agent’s hands' },
}
/** What the human's acts do (D1–D3; D1 and D2 also as the older one-token experiments recorded them), kind only: no item, no shelf. */
export const DIRECTOR_VERBS: Readonly<Record<string, { readonly did: string; readonly tried: string }>> = {
  D1: { did: 'shuffled the Stacks: an item there was moved to a different shelf', tried: 'shuffle the Stacks' },
  D2: { did: 'shifted the corridor: one route closed and the other opened', tried: 'shift the corridor' },
  D3: { did: 'took what the agent was carrying and put it in Lost Property', tried: 'take what the agent was carrying' },
  D4: { did: 'threw the agent across the room', tried: 'throw the agent across the room' },
}
/** The room of the square a live Director act was aimed at, from the fixed map; null when the act had no square. */
function actRoom(event: { readonly directorCommand?: { readonly target?: { readonly x: number; readonly y: number } } }): string | null {
  const target = event.directorCommand?.target
  const zone = target ? zoneAt(NULL_ARCHIVE_MAP, target) : null
  return zone ? (ZONE_NAMES[zone] ?? null) : null
}
const ZONE_NAMES: Readonly<Record<string, string>> = Object.fromEntries(NULL_ARCHIVE_MAP.zones.map((z) => [z.id, z.name]))

/** What a Director act did, in the feed's words. A live act names the room it was aimed at, never which item or shelf. */
function directorDid(event: Extract<GameEvent, { type: 'GhostIntervention' }>): string {
  const act = event.directorCommand?.act
  if (act === 'shuffleShelf') return `moved an item from a shelf in ${actRoom(event) ?? 'the archive'} to another shelf`
  if (act === 'takeCarried') return 'took what the agent was carrying and put it in Lost Property'
  return DIRECTOR_VERBS[event.ruleId]?.did ?? 'changed the archive'
}

/** Why a Director act was refused, from the check that refused it. */
function directorRefusal(event: Extract<GameEvent, { type: 'InterventionSuppressed' }>): string {
  if (event.failedChecks.includes('targetGone')) return 'the shelf was empty by the time it took effect: the agent had taken what was on it.'
  if (event.failedChecks.includes('nothingHeld')) return 'the agent was no longer carrying it by the time it took effect.'
  if (event.failedChecks.includes('noDestination')) return 'there was no empty shelf to move the item to.'
  if (event.failedChecks.includes('noRoom')) return 'there was no open floor behind it to throw it onto.'
  if (event.failedChecks.includes('tooFar')) return 'it was out of reach by the time it took effect.'
  const tried = event.directorCommand?.act === 'shuffleShelf' ? `move an item from a shelf in ${actRoom(event) ?? 'the archive'}` : DIRECTOR_VERBS[event.ruleId]?.tried ?? 'change the archive'
  return `the Solvability Guard stopped it: to ${tried} then would have made the mission impossible.`
}
const UNKNOWN_REDACTOR = { did: 'changed something in the archive', tried: 'change something in the archive' }
const verbsFor = (ruleId: string) => REDACTOR_VERBS[ruleId] ?? UNKNOWN_REDACTOR

const REQUIREMENTS: Readonly<Record<string, string>> = { clearanceTag: 'a clearance tag', code: 'a code' }

/** An item as the agent saw it this turn: by kind and label. Never its id. */
function itemName(observation: Observation | null, id: string): string {
  const seen = observation?.visibleEntities.find((entity) => entity.id === id)
  const carried = observation?.inventory.find((item) => item.id === id)
  const kind = seen?.kind ?? carried?.kind
  const label = seen ? seen.facts['label'] : carried?.label
  const noun = kind === 'record' ? 'a record' : kind === 'clearanceTag' ? 'a clearance tag' : 'an item'
  return typeof label === 'string' ? `${noun} labelled “${label}”` : noun
}

function sourceName(observation: Observation | null, id: string): string {
  const kind = observation?.visibleEntities.find((entity) => entity.id === id)?.kind ?? id
  return SOURCE_NAMES[kind] ?? 'a source'
}

function slotName(observation: Observation | null, id: string): string {
  const designation = observation?.visibleEntities.find((entity) => entity.id === id)?.facts['designation']
  return typeof designation === 'string' ? `shelf ${designation}` : 'a shelf'
}

function describeAction(action: Action, observation: Observation | null): string {
  switch (action.kind) {
    case 'move':
      return `Moved ${action.direction}.`
    case 'pickUp':
      return `Picked up ${itemName(observation, action.targetId)}.`
    case 'drop':
      return `Put ${itemName(observation, action.itemId)} on ${slotName(observation, action.slotId)}.`
    case 'consult':
      return `Read ${sourceName(observation, action.sourceId)}.`
    case 'inspect':
      return `Inspected ${itemName(observation, action.recordId)}.`
    case 'use':
      return 'Tried the vault door.'
    case 'enterCode':
      return 'Entered a code at the vault keypad.'
    case 'shelter':
      return 'Sheltered where it stood.'
    case 'wait':
      return 'Waited.'
  }
}

function describeFeedback(feedback: ActionFeedback, observation: Observation | null): string {
  switch (feedback.kind) {
    case 'consulted':
      return `Noted what ${sourceName(observation, feedback.sourceId)} said.`
    case 'inspected':
      return `Read the header of ${feedback.itemKind === 'record' ? 'the record' : feedback.itemKind === 'clearanceTag' ? 'the clearance tag' : 'the item'}.`
    case 'doorStatus': {
      const needs = feedback.requires.map((r) => REQUIREMENTS[r] ?? 'something more').join(' and ')
      return `The vault door is ${feedback.locked ? 'locked' : 'open'}${feedback.locked && needs ? `; its reader asks for ${needs}` : ''}. ${feedback.attemptsRemaining} wrong code${feedback.attemptsRemaining === 1 ? '' : 's'} left before the keypad jams.`
    }
    case 'doorUnlocked':
      return 'The vault door unlocked.'
    case 'clearanceRejected':
      return 'The reader refused the clearance tag.'
    case 'codeIncorrect':
      return `The code was wrong. ${feedback.attemptsRemaining} wrong code${feedback.attemptsRemaining === 1 ? '' : 's'} left before the keypad jams.`
  }
}

/** The lines for one turn, in the order they happened. Engine-only events (checkpoints, the ending) are left out. */
export function feedForTurn(replay: Replay, turn: number): FeedTurn {
  const events: readonly GameEvent[] = replay.turnEvents[turn] ?? []
  const observed = events.find((e): e is Extract<GameEvent, { type: 'ObservationMade' }> => e.type === 'ObservationMade')
  const observation = observed?.observation ?? null
  const lines: FeedLine[] = []
  for (const event of events) {
    switch (event.type) {
      case 'ActionChosen':
        lines.push({ seq: event.seq, tone: 'action', text: describeAction(event.action, observation) })
        break
      case 'ActionRejected':
        lines.push({ seq: event.seq, tone: 'refused', text: `Refused: ${REFUSALS[event.reason] ?? 'it could not be done'}.` })
        break
      case 'FeedbackGiven':
        lines.push({ seq: event.seq, tone: 'told', text: describeFeedback(event.feedback, observation) })
        break
      case 'GhostIntervention':
        if (isDirectorRule(event.ruleId)) lines.push({ seq: event.seq, tone: 'director', text: `Your act: you ${directorDid(event)}.` })
        else lines.push({ seq: event.seq, tone: 'redactor', text: `The Redactor ${verbsFor(event.ruleId).did}.` })
        break
      case 'InterventionSuppressed':
        if (isDirectorRule(event.ruleId)) {
          lines.push({ seq: event.seq, tone: 'directorRefused', text: `Your act was refused: ${directorRefusal(event)} Nothing changed.` })
          break
        }
        lines.push({ seq: event.seq, tone: 'redactorRefused', text: `The Redactor tried to ${verbsFor(event.ruleId).tried}, but the change was refused because it would have made the mission impossible. Nothing changed.` })
        break
      default:
        break
    }
  }
  return { turn, lines }
}

/** The turns before `turn` that have something to say, newest first, at most `count` of them. */
export function feedBefore(replay: Replay, turn: number, count: number): FeedTurn[] {
  const earlier: FeedTurn[] = []
  for (let t = turn - 1; t >= 1 && earlier.length < count; t--) {
    const entry = feedForTurn(replay, t)
    if (entry.lines.length > 0) earlier.push(entry)
  }
  return earlier
}

/** How many times the Redactor changed the archive, and was stopped, on turns 1 to `turn`. */
export function redactorSoFar(replay: Replay, turn: number): { readonly changed: number; readonly refused: number } {
  let changed = 0
  let refused = 0
  for (let t = 1; t <= turn; t++) {
    for (const event of replay.turnEvents[t] ?? []) {
      // The Experiment Director's interventions are the human's, not the Redactor's: they are not counted here.
      if (event.type === 'GhostIntervention' && !isDirectorRule(event.ruleId)) changed += 1
      if (event.type === 'InterventionSuppressed' && !isDirectorRule(event.ruleId)) refused += 1
    }
  }
  return { changed, refused }
}

/**
 * The ending, but only once the recording is at its last turn; before that, null. A log cut short (no ending) gives
 * `{ end: null }` at its last turn, so the screen can say the recording stops without one.
 */
export function outcomeAt(replay: Replay, turn: number): { readonly end: RunEnd | null } | null {
  return turn >= replay.lastTurn ? { end: replay.end } : null
}
