import type { DecisionTrace } from '../../engine'
import type { AgentView } from '../agentViewModel'
import { ROOM_TITLES, zoneOf } from './archiveRooms'

// What the agent is trying to do, in one short line the client may read. It says only what the agent itself believes,
// from its own observations and memory:
//   - the KIND of intention and what it is FOR, from the agent's decision trace: its intent class, its active goal (a
//     public objective), the names of the facts that goal still lacks (never their values), the square it is heading
//     for and whether a source it read pointed there;
//   - WHAT is on that square, only as the agent's own view shows it this turn (a source it sees, an item's kind on a
//     shelf it sees, the shelf's plate), and what it carries, as its own observation lists it;
//   - WHERE, as the room the square lies in (the fixed map, the same in every test).
// It never reads the trace's free-text reasons (they name items by id), never an id, a header, a code or an item's
// role, and never the world. Every line is one of the fixed phrases below, with slots filled from a closed vocabulary.

/** The parts of a decision trace this reads. Nothing else. */
export type IntentTrace = Pick<DecisionTrace, 'intent' | 'action' | 'goal' | 'missing'>

export const PHRASES = {
  // Exploring, with what it is exploring for.
  exploreForSource: 'Searching {room} for something to read: it still needs {missing}.',
  exploreForTag: 'Searching {room} for the clearance tag.',
  exploreForDoor: 'Carrying a clearance tag, searching {room} for the vault door.',
  exploreForRecord: 'Searching {room} for Record 0417.',
  exploreForExit: 'Carrying the record it checked, searching {room} for the way out.',
  explore: 'Exploring {room}.',
  // Reading a source.
  read: 'Going to read {source} in {room}.',
  readUnseen: 'Going back to read a source it remembers in {room}.',
  // Checking items.
  verifyHinted: 'Going to check the {kind} on shelf {plate}: the shelf it was told about.',
  verify: 'Going to check the {kind} on shelf {plate} in {room}.',
  verifyAway: 'Going to check a shelf it remembers in {room}.',
  verifyHeld: 'Reading the {kind} it carries, to see whether it is the one.',
  verifyFallback: 'Nothing it has checked matches, so it will try the {kind} on shelf {plate}.',
  verifyFallbackAway: 'Nothing it has checked matches, so it will try a shelf it remembers in {room}.',
  // Taking what it has checked.
  collect: 'Taking the {kind} it has checked, from shelf {plate}.',
  collectAway: 'Going back for the {kind} it has checked, in {room}.',
  collectLost: 'Taking back what was taken from it, from the Lost Property cabinet.',
  // The rest.
  unlock: 'At the vault door with what it needs: opening it.',
  unlockGo: 'Going to the vault door to open it.',
  recover: 'Something it carried is gone. Going to Lost Property to look for it.',
  search: 'Something is not as it remembered. Going back to look again at {room}.',
  discard: 'The vault is open: putting down the clearance tag it no longer needs.',
  exit: 'Carrying the record it checked. Heading for the way out.',
  wait: 'Waiting: nothing it can do makes progress.',
} as const
export type PhraseId = keyof typeof PHRASES

/** The closed vocabulary the slots are filled from. */
export const SOURCE_WORDS: Readonly<Record<string, string>> = { terminal: 'the Index Terminal', catalogue: 'the Card Catalogue', ledger: 'the Registry Ledger' }
const KIND_WORDS: Readonly<Record<string, string>> = { clearanceTag: 'clearance tag', record: 'record' }
const PLATE = /^[A-Z]\d$/
/** What a goal can still lack, from the claims' names only. */
export const MISSING_WORDS = {
  tag: 'which clearance tag to trust',
  halfCode: 'half of the vault code',
  wholeCode: 'the vault code',
  tagAndCode: 'which clearance tag to trust, and the vault code',
  record: 'how to recognise Record 0417',
} as const

function missingWords(missing: readonly string[]): string | null {
  const tag = missing.includes('tagHeader') || missing.includes('tagSlot')
  const parts = ['codePart1', 'codePart2'].filter((p) => missing.includes(p)).length
  if (missing.includes('recordHeader') || missing.includes('recordLabel')) return MISSING_WORDS.record
  if (tag && parts > 0) return MISSING_WORDS.tagAndCode
  if (tag) return MISSING_WORDS.tag
  if (parts === 2) return MISSING_WORDS.wholeCode
  if (parts === 1) return MISSING_WORDS.halfCode
  return null
}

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
  const carriesTag = view.inventory.some((item) => item.kind === 'clearanceTag')
  switch (intent.cls) {
    case 'explore': {
      const missing = missingWords(trace.missing)
      if (missing) return fill('exploreForSource', { room, missing })
      if (trace.goal === 'unlockVault') return carriesTag ? fill('exploreForDoor', { room }) : fill('exploreForTag', { room })
      if (trace.goal === 'retrieveRecord' || trace.goal === 'verifyRecord') return fill('exploreForRecord', { room })
      if (trace.goal === 'escape') return fill('exploreForExit', { room })
      return fill('explore', { room })
    }
    case 'read': {
      const source = visible?.marker ? SOURCE_WORDS[visible.marker] : undefined
      return source ? fill('read', { source, room }) : fill('readUnseen', { room })
    }
    case 'verify': {
      if (!target) {
        const action = trace.action
        const held = action.kind === 'inspect' ? view.inventory.find((item) => item.id === action.recordId) : undefined
        return fill('verifyHeld', { kind: (held && KIND_WORDS[held.kind]) ?? 'item' })
      }
      if (kind && plate) return intent.hinted ? fill('verifyHinted', { kind, plate }) : fill('verify', { kind, plate, room })
      return fill('verifyAway', { room })
    }
    case 'verifyFallback':
      return kind && plate ? fill('verifyFallback', { kind, plate }) : fill('verifyFallbackAway', { room })
    case 'collect':
      if (zone === 'lostPropertyRoom' && (visible?.marker === 'lostProperty' || !slot)) return fill('collectLost', {})
      if (kind && plate) return fill('collect', { kind, plate })
      return fill('collectAway', { kind: kind ?? 'item', room })
    case 'unlock':
      return trace.action.kind === 'move' ? fill('unlockGo', {}) : fill('unlock', {})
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
