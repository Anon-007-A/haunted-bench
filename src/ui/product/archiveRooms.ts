import { NULL_ARCHIVE_MAP, NULL_ARCHIVE_ROWS, zoneAt } from '../../engine'
import type { ZoneId } from '../../engine'

// The rooms of the Null Archive, as the recording draws them. Built only from the mission's fixed map, which is the
// same for every test: its walls, its named zones and the character each square is written with (tall shelving, a
// desk, a cage...). It knows nothing that changes during a test: no items, no corridor layout, nothing the Redactor
// does. It decides how a square the agent has seen is finished (its room's floor, walls and light) and what the
// recording calls the room the agent is in.

export type RoomTheme = 'intake' | 'index' | 'stacks' | 'lost' | 'wing' | 'records' | 'registry' | 'vault' | 'exit'

const THEMES: Readonly<Record<ZoneId, RoomTheme>> = {
  intakeHall: 'intake',
  indexHall: 'index',
  stacks: 'stacks',
  lostPropertyRoom: 'lost',
  shiftingCorridor: 'wing',
  recordsHall: 'records',
  registryOffice: 'registry',
  restrictedVault: 'vault',
  serviceExit: 'exit',
}

/** What the recording calls each room, and one line about it. */
export const ROOM_TITLES: Readonly<Record<ZoneId, { readonly title: string; readonly place: string }>> = {
  intakeHall: { title: 'Intake Hall', place: 'The security desk, the guard booth, the doors shut behind you.' },
  indexHall: { title: 'Index Hall', place: 'The terminal and the card catalogue. Nobody has filed anything here in years.' },
  stacks: { title: 'The Stacks', place: 'Long aisles of shelving, and the dark between them.' },
  lostPropertyRoom: { title: 'Lost Property', place: 'Everything the archive ever took from anyone, in cages.' },
  shiftingCorridor: { title: 'The Forgotten Wing', place: 'Pumps, pipes and standing water. The way through is not always where it was.' },
  recordsHall: { title: 'Records Hall', place: 'Heavy storage. Restricted beyond this point.' },
  registryOffice: { title: 'Registry Office', place: 'The night ledger, and someone’s portrait.' },
  restrictedVault: { title: 'Restricted Vault', place: 'Authorised operatives only.' },
  serviceExit: { title: 'Service Exit', place: 'The loading bay. The stair up is in the south wall.' },
}

/** The named zone a square lies in, from the mission's map; null for walls outside every zone. */
export function zoneOf(x: number, y: number): ZoneId | null {
  return zoneAt(NULL_ARCHIVE_MAP, { x, y })
}

/** The finish of a square: its room's theme. */
export function themeAt(x: number, y: number): RoomTheme | null {
  const zone = zoneOf(x, y)
  return zone ? THEMES[zone] : null
}

/** The character the fixed map writes a square with ('#' outside the map): what kind of wall or furniture it is. */
export function dressingAt(x: number, y: number): string {
  return NULL_ARCHIVE_ROWS[y]?.[x] ?? '#'
}

/** The heavy entrance doors in the Intake Hall's south wall (the middle one): where the camera waits before the agent looks. */
export const ENTRANCE: { readonly x: number; readonly y: number } = (() => {
  const y = NULL_ARCHIVE_ROWS.length - 1
  const row = NULL_ARCHIVE_ROWS[y] ?? ''
  const first = row.indexOf('n')
  return { x: first + 1, y }
})()
