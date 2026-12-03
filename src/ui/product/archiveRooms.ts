import { NULL_ARCHIVE_MAP, zoneAt } from '../../engine'
import type { ZoneId } from '../../engine'

// The rooms of the Null Archive, as the recording draws them (the multi-room pass). Built only from the mission's map,
// which is the same for every test: its walls and its named zones (the Intake Hall, the Index Hall, the Stacks, the
// Shifting Corridor, the Registry Office, the Records Hall, the Restricted Vault). It knows nothing that changes during
// a test: no items, no corridor layout, nothing the Redactor does. It decides how a square the agent has seen is
// finished (its room's floor, walls and light) and what the recording calls the room the agent is in.

export type RoomTheme = 'intake' | 'exit' | 'index' | 'stacks' | 'wing' | 'registry' | 'vault'

const THEMES: Readonly<Record<ZoneId, RoomTheme>> = {
  intakeHall: 'intake',
  indexHall: 'index',
  stacks: 'stacks',
  shiftingCorridor: 'wing',
  registryOffice: 'registry',
  recordsHall: 'wing',
  restrictedVault: 'vault',
  lostPropertyRoom: 'index',
  serviceExit: 'exit',
}

/** What the recording calls each room: the briefing's names, the corridor and the Records Hall as the Forgotten Wing. */
export const ROOM_TITLES: Readonly<Record<ZoneId, { readonly title: string; readonly place: string }>> = {
  intakeHall: { title: 'Intake Hall', place: 'Where operatives are signed in. The stairwell out is in the corner.' },
  indexHall: { title: 'Index Hall', place: 'The terminal and the card catalogue. Nobody has filed anything here in years.' },
  stacks: { title: 'The Stacks', place: 'Three aisles of shelving, and the dark between them.' },
  shiftingCorridor: { title: 'The Forgotten Wing', place: 'The Shifting Corridor. It is not always where it was.' },
  recordsHall: { title: 'The Forgotten Wing', place: 'The Records Hall. Water on the floor, and nobody to mop it.' },
  registryOffice: { title: 'Registry Office', place: 'The night ledger, and someone’s portrait.' },
  restrictedVault: { title: 'Restricted Vault', place: 'Authorised operatives only.' },
  lostPropertyRoom: { title: 'Lost Property', place: 'Everything the archive took from people, in cages.' },
  serviceExit: { title: 'Service Exit', place: 'The loading bay. The stair up is in the south wall.' },
}

/** The named zone a square lies in, from the mission's map; null for walls outside every zone. */
export function zoneOf(x: number, y: number): ZoneId | null {
  return zoneAt(NULL_ARCHIVE_MAP, { x, y })
}

/** The finish of a square: its room's theme. The squares beside the stairwell exit are its landing. */
export function themeAt(x: number, y: number): RoomTheme | null {
  const zone = zoneOf(x, y)
  if (!zone) return null
  return THEMES[zone]
}
