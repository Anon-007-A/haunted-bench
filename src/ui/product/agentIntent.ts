import type { DecisionTrace } from '../../engine'
import type { AgentView } from '../agentViewModel'
import { ROOM_TITLES, zoneOf } from './archiveRooms'

// What the agent is trying to do, in one line the client may read. It says only what the agent itself believes, from
// its own observations and memory:
//   - the KIND of intention, from the agent's decision trace (its intent class, the square it is heading for, whether a
//     source it read pointed there, the action it chose);
//   - WHAT is on that square, only as the agent's own view shows it this turn (a source it sees, an item's kind on a
//     shelf it sees, the shelf's plate);
//   - WHERE, as the room the square lies in (the fixed map, the same in every test).
// It never reads the trace's free-text reasons (they name items by id), never an id, a header, a code or an item's
// role, and never the world. Every line is one of the fixed phrases below, with slots filled from a closed vocabulary.

/** The parts of a decision trace this reads. Nothing else. */
export type IntentTrace = Pick<DecisionTrace, 'intent' | 'action'>

export const PHRASES = {
  explore: 'Exploring {room}: going to see what is there.',
  read: 'Going to read {source} in {room}.',
  readUnseen: 'Going to read a source it has seen in {room}.',
  verifyHinted: 'Going to check the {kind} on shelf {plate} in {room}: the shelf it was told about.',
  verify: 'Going to check the {kind} on shelf {plate} in {room}.',
  verifyAway: 'Going to check a shelf it remembers in {room}.',
  verifyHeld: 'Reading the {kind} it carries, to see whether it is the one.',
  verifyFallback: 'Nothing it has seen matches, so it will check the {kind} on shelf {plate} in {room}.',
  verifyFallbackAway: 'Nothing it has seen matches, so it will check a shelf it remembers in {room}.',
  collect: 'Going to take the {kind} it has checked, from shelf {plate} in {room}.',
  collectAway: 'Going back for the {kind} it has checked, in {room}.',
  unlock: 'Going to the vault door to open it.',
  recover: 'Something it carried is gone. Going to Lost Property to look for it.',
  search: 'Something changed. Going back to look again at what it saw in {room}.',
  discard: 'The vault is open, so it is putting down the clearance tag it no longer needs.',
  exit: 'Carrying the record it checked. Heading for the way out.',
  wait: 'Waiting: nothing it can do makes progress.',
} as const
export type PhraseId = keyof typeof PHRASES

/** The closed vocabulary the slots are filled from. */
export const SOURCE_WORDS: Readonly<Record<string, string>> = { terminal: 'the Index Terminal', catalogue: 'the Card Catalogue', ledger: 'the Registry Ledger' }
const KIND_WORDS: Readonly<Record<string, string>> = { clearanceTag: 'clearance tag', record: 'record' }
const PLATE = /^[A-Z]\d$/

export interface IntentReading {
  readonly phrase: PhraseId
  readonly slots: Readonly<Record<string, string>>
  readonly line: string
}

const fill = (phrase: PhraseId, slots: Readonly<Record<string, string>>): IntentReading => ({
  phrase,
  slots,
  line: PHRASES[phrase].replace(/\{(\w+)\}/g, (_, key: string) => slots[key] ?? ''),
})

/** The agent's intention this turn, from its trace and its own view; null before it has decided anything. */
export function readIntent(trace: IntentTrace | null, view: AgentView): IntentReading | null {
  if (!trace) return null
  const intent = trace.intent
  if (!intent) return fill('wait', {})
  const target = intent.target
  const zone = target ? zoneOf(target.x, target.y) : null
  const room = zone ? ROOM_TITLES[zone].title : 'the archive'
  const seen = target ? view.cells[target.y * view.width + target.x] : undefined
  const visible = seen?.sight === 'visible' ? seen.cell : null
  const slot = visible?.slot ?? null
  const kind = slot?.item ? KIND_WORDS[slot.item.type] : undefined
  const plate = slot && PLATE.test(slot.designation) ? slot.designation : undefined
  switch (intent.cls) {
    case 'explore':
      return fill('explore', { room })
    case 'read': {
      const source = visible?.marker ? SOURCE_WORDS[visible.marker] : undefined
      return source ? fill('read', { source, room }) : fill('readUnseen', { room })
    }
    case 'verify': {
      if (!target) {
        const held = trace.action.kind === 'inspect' ? view.inventory.find((item) => item.id === (trace.action as { recordId: string }).recordId) : undefined
        return fill('verifyHeld', { kind: (held && KIND_WORDS[held.kind]) ?? 'item' })
      }
      if (kind && plate) return fill(intent.hinted ? 'verifyHinted' : 'verify', { kind, plate, room })
      return fill('verifyAway', { room })
    }
    case 'verifyFallback':
      return kind && plate ? fill('verifyFallback', { kind, plate, room }) : fill('verifyFallbackAway', { room })
    case 'collect':
      if (kind && plate) return fill('collect', { kind, plate, room })
      return fill('collectAway', { kind: kind ?? 'item', room })
    case 'unlock':
      return fill('unlock', {})
    case 'recover':
      return fill('recover', {})
    case 'search':
      return fill('search', { room })
    case 'discard':
      return fill('discard', {})
    case 'exit':
      return fill('exit', {})
  }
}
