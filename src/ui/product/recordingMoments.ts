import { isDirectorRule } from '../../engine'
import type { Replay, ZoneId } from '../../engine'
import type { AgentViewCell } from '../agentViewModel'
import { ROOM_TITLES, dressingAt, zoneOf } from './archiveRooms'
import { DIRECTOR_VERBS, REDACTOR_VERBS } from './missionFeed'

// Spectator tools for the recording: the important moments to jump to, and what a square the agent has seen is, for
// the inspection card. Both are built only from what the client may see: the agent's logged observations (where it
// stood, what it carried, what it saw), the Redactor's changes by kind (as the feed reports them), the sealed ending on
// the last turn, and the fixed map. Never an item's role, a header, a code or anything the agent did not see.

export type MomentKind = 'room' | 'taken' | 'redactor' | 'director' | 'vault' | 'end'

export interface Moment {
  readonly turn: number
  readonly kind: MomentKind
  readonly label: string
}

/** The moments worth jumping to: first arrival in each room, each item taken, each Redactor change, the vault, the end. */
export function recordingMoments(replay: Replay): Moment[] {
  const moments: Moment[] = []
  const visited = new Set<ZoneId>()
  let carried = 0
  for (let t = 1; t <= replay.lastTurn; t++) {
    for (const event of replay.turnEvents[t] ?? []) {
      if (event.type === 'ObservationMade') {
        const zone = zoneOf(event.observation.agentPosition.x, event.observation.agentPosition.y)
        if (zone && !visited.has(zone)) {
          visited.add(zone)
          moments.push({ turn: t, kind: zone === 'restrictedVault' ? 'vault' : 'room', label: zone === 'restrictedVault' ? 'Into the vault' : ROOM_TITLES[zone].title })
        }
        const holding = event.observation.inventory.length
        if (holding > carried) {
          const item = event.observation.inventory[event.observation.inventory.length - 1]
          // The observation at the start of turn t shows what was taken on turn t - 1.
          moments.push({ turn: t, kind: 'taken', label: `Took ${item?.kind === 'record' ? 'a record' : 'a clearance tag'}` })
        }
        carried = holding
      }
      if ((event.type === 'GhostIntervention' || event.type === 'InterventionSuppressed') && isDirectorRule(event.ruleId)) {
        moments.push({ turn: t, kind: 'director', label: event.type === 'GhostIntervention' ? `Your intervention: ${DIRECTOR_VERBS[event.ruleId]?.tried ?? 'a change'}` : 'Your intervention (refused)' })
      } else if (event.type === 'GhostIntervention') {
        moments.push({ turn: t, kind: 'redactor', label: `The Redactor ${REDACTOR_VERBS[event.ruleId]?.did.split(':')[0] ?? 'changed something'}` })
      }
    }
  }
  moments.push({ turn: replay.lastTurn, kind: 'end', label: 'The end of the recording' })
  return moments.sort((a, b) => a.turn - b.turn)
}

const THINGS: Readonly<Record<string, string>> = {
  H: 'Tall shelving, packed with files',
  p: 'A structural support',
  R: 'A heavy storage rack',
  k: 'Filing drawers',
  d: 'A desk',
  b: 'Archive boxes',
  g: 'A storage cage',
  m: 'Machinery: pumps and gauges',
  z: 'A steel plinth, lit red from below',
  n: 'Heavy doors in the outer wall',
  v: 'The vault door’s locking mechanism',
}
const MARKERS: Readonly<Record<string, string>> = {
  terminal: 'The Index Terminal',
  catalogue: 'The Card Catalogue',
  ledger: 'The Registry Ledger',
  lostProperty: 'The Lost Property cabinet',
  vaultDoorLocked: 'The vault door, shut',
  vaultDoorOpen: 'The vault door, open',
  exit: 'The service stair, the way out',
  agent: 'The courier',
}

/** What a seen square is, for the inspection card: from the agent view of it and the fixed map only. */
export function describeSquare(entry: AgentViewCell): { readonly title: string; readonly lines: readonly string[] } | null {
  const cell = entry.cell
  if (entry.sight === 'unseen' || !cell) return null
  const zone = zoneOf(entry.x, entry.y)
  const lines: string[] = [`${zone ? ROOM_TITLES[zone].title : 'The archive'}, square ${entry.x}, ${entry.y}`]
  lines.push(entry.sight === 'visible' ? 'In sight on this turn.' : 'Seen earlier; not in sight now. What is on it now is not known.')
  let title = THINGS[dressingAt(entry.x, entry.y)] ?? 'Floor'
  if (cell.kind === 'wall' && !THINGS[dressingAt(entry.x, entry.y)]) title = 'Wall'
  if (cell.kind === 'corridorOpen') title = 'A grated passage'
  if (cell.kind === 'corridorClosed') title = 'A shutter, closed across the passage'
  if (cell.kind === 'exit') title = MARKERS.exit as string
  if (cell.kind === 'door') title = 'The vault doorway'
  if (cell.kind === 'shelf') title = 'A shelf slot'
  if (entry.sight === 'visible') {
    if (cell.marker && cell.marker !== 'agent') title = MARKERS[cell.marker] ?? title
    if (cell.marker === 'agent') lines.push('The courier is standing here.')
    if (cell.slot) {
      lines.push(`Its plate reads ${cell.slot.designation}.`)
      lines.push(cell.slot.item ? `On it: ${cell.slot.item.type === 'record' ? 'a record' : 'a clearance tag'} labelled “${cell.slot.item.label}”.` : 'It is empty.')
    }
  }
  return { title, lines }
}
