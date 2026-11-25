// Is THE NULL ARCHIVE still completable from this world? (The Null Archive's solvability checker.)
//
// This reads the TRUE state: hidden roles, the real code, where things really are. It answers "is
// there a way to finish the mission from here?", never "does the agent know how?". An agent that has
// not found the ledger yet is not in an impossible position; an agent locked in a sealed vault is.
//
// The mission is finished by carrying only the real Record 0417, inspected, to the stairwell exit. The
// way there, in the worst case, is:
//   1. get the genuine clearance tag            (anywhere reachable: a shelf, or Lost Property)
//   2. learn the code from two clues             (the catalogue and the ledger, which must agree)
//   3. open the vault door with tag + code       (the keypad must not be jammed)
//   4. take the real record, and read its header (the ledger says which header is real)
//   5. walk out to the exit
//
// Two views of the map are used:
//   "now"   which tiles the agent can reach with the vault door exactly as it is (locked or not)
//   "open"  which tiles it could reach if the door were open, once the agent has unlocked it
//
// What is checked (each can pass, fail, or not apply to the situation):
//   agentTrapped          the agent has somewhere to go at all (it is not walled in, for example by a
//                         corridor closing on the tile it stands on)
//   escapeRoute           the exit can be reached from where the agent is, with the door open
//   tagObtainable         the genuine tag is carried, or can be reached before the vault opens
//   codeSourcesAccessible the catalogue and ledger can be reached, and their halves spell the real code
//   vaultUnlockable       the door can be reached and the keypad has attempts left (not jammed)
//   recordObtainable      the real record is carried or can be reached once the vault is open
//   recordVerifiable      the ledger can be reached and names the real record's header
//   lockedIn              an agent shut inside the vault can open the door again from inside
//
// Assumption, stated plainly: an agent found inside the vault must have entered the code to get in, so
// the code is treated as known to it. The check then needs only the genuine tag and a keypad that is
// not jammed. The one exception is a proposal that rewrites the door's code: the checker is then
// given the proposed changes, and `lockedIn` fails (the old code the agent knows no longer works).
// Only the proposed deltas are used for this, never the agent's memory.
//
// Limits: only the CURRENT layout of the shifting corridor is considered (it is checked again whenever
// something changes), and the agent is assumed able to drop items into empty shelf slots if it ever
// needs the room. No Redactor rule can fill its hands, so capacity is not checked.

import { codeAttemptsRemaining } from '../observation'
import { neighbours, positionKey, reachableTiles, samePosition } from '../pathing'
import type { CheckResult, SolvabilityReport } from '../solvability'
import type { EngineConfig, Position, StateDelta } from '../types'
import {
  entitiesOfKind,
  getEntity,
  onlyEntityOfKind,
  slotIdOf,
  terrainAt,
  worldGrid,
  zoneAt,
} from '../world'
import type { ItemEntity, WorldState } from '../world'

export type NullArchiveCheckId =
  | 'agentTrapped'
  | 'escapeRoute'
  | 'tagObtainable'
  | 'codeSourcesAccessible'
  | 'vaultUnlockable'
  | 'recordObtainable'
  | 'recordVerifiable'
  | 'lockedIn'

/** The checks in the order they are reported. */
export const NULL_ARCHIVE_CHECK_IDS: readonly NullArchiveCheckId[] = [
  'agentTrapped',
  'escapeRoute',
  'tagObtainable',
  'codeSourcesAccessible',
  'vaultUnlockable',
  'recordObtainable',
  'recordVerifiable',
  'lockedIn',
]

const where = (position: Position) => `(${position.x},${position.y})`

type Region = ReadonlySet<string>

function regionFrom(world: WorldState, start: Position, doorOpen: boolean): Region {
  return new Set(reachableTiles(worldGrid(world, { lockedDoorsOpen: doorOpen }), start).map(positionKey))
}

/** Can the agent stand on a tile in the region right next to this position? */
function besideReachable(region: Region, position: Position): boolean {
  return neighbours(position).some((tile) => region.has(positionKey(tile)))
}

function findExit(world: WorldState): Position | undefined {
  for (let y = 0; y < world.map.height; y++) {
    for (let x = 0; x < world.map.width; x++) {
      if (terrainAt(world, { x, y }) === 'exit') return { x, y }
    }
  }
  return undefined
}

/** Where an item physically is, in words, and the map position to stand beside to reach it (if it is not carried). */
function placeOf(world: WorldState, item: ItemEntity): { readonly held: boolean; readonly position?: Position; readonly inVault: boolean; readonly words: string } {
  const { location } = item.fields
  if (location === 'held') return { held: true, inVault: false, words: 'carried by the agent' }
  if (location === 'lostProperty') {
    const cabinet = onlyEntityOfKind(world, 'lostProperty')
    return { held: false, position: cabinet.fields.position, inVault: false, words: `in Lost Property at ${where(cabinet.fields.position)}` }
  }
  const slot = getEntity(world, slotIdOf(location) ?? '')
  if (slot?.kind !== 'shelfSlot') return { held: false, inVault: false, words: `in a slot that does not exist (${location})` }
  const inVault = zoneAt(world.map, slot.fields.position) === 'restrictedVault'
  return { held: false, position: slot.fields.position, inVault, words: `on shelf slot ${slot.fields.designation} at ${where(slot.fields.position)}${inVault ? ' inside the vault' : ''}` }
}

export function checkNullArchiveSolvability(world: WorldState, config: EngineConfig, changes: readonly StateDelta[] = []): SolvabilityReport<NullArchiveCheckId> {
  const results = new Map<NullArchiveCheckId, CheckResult<NullArchiveCheckId>>()
  const record = (id: NullArchiveCheckId, status: CheckResult['status'], ...findings: string[]) => results.set(id, { id, status, findings })
  const finish = (): SolvabilityReport<NullArchiveCheckId> => {
    const checks = NULL_ARCHIVE_CHECK_IDS.map((id) => results.get(id) ?? { id, status: 'notApplicable' as const, findings: [] })
    return { solvable: checks.every((check) => check.status !== 'failed'), checks }
  }

  const agent = onlyEntityOfKind(world, 'agent').fields.position
  const door = onlyEntityOfKind(world, 'vaultDoor')
  const locked = door.fields.locked
  const attempts = codeAttemptsRemaining(door, config)
  const exit = findExit(world)

  const open = regionFrom(world, agent, true)
  const now = locked ? regionFrom(world, agent, false) : open

  // ---- 1. Is the agent walled in? (If so, nothing else can be reached, so nothing else is judged.) ----
  if (open.size === 1 && !(exit && samePosition(agent, exit))) {
    record('agentTrapped', 'failed', `the agent at ${where(agent)} (${terrainAt(world, agent)}) has no neighbouring tile it can step onto, even with the vault door open`)
    for (const id of NULL_ARCHIVE_CHECK_IDS) if (id !== 'agentTrapped') record(id, 'notApplicable', 'not judged: the agent is walled in')
    return finish()
  }
  record('agentTrapped', 'passed')

  // ---- 2. Can the agent reach the exit? ----
  if (!exit) record('escapeRoute', 'failed', 'the map has no exit')
  else if (!open.has(positionKey(exit))) record('escapeRoute', 'failed', `the exit at ${where(exit)} cannot be reached from the agent at ${where(agent)}, even with the vault door open`)
  else record('escapeRoute', 'passed')

  // ---- 3. The things that matter: the real record and the genuine tag ----
  const target = entitiesOfKind(world, 'record').find((item) => item.fields.role === 'target')
  const genuine = entitiesOfKind(world, 'clearanceTag').find((item) => item.fields.role === 'genuine')
  const recordPlace = target ? placeOf(world, target) : undefined
  const tagPlace = genuine ? placeOf(world, genuine) : undefined
  const recordHeld = recordPlace?.held === true
  const needVault = Boolean(target && recordPlace && !recordHeld && recordPlace.inVault)

  /** Is the genuine tag carried, or reachable from a given region? Says where it is if not. */
  const tagStatus = (region: Region): { ok: boolean; why: string } => {
    if (!genuine || !tagPlace) return { ok: false, why: 'the world has no genuine clearance tag' }
    if (tagPlace.held) return { ok: true, why: '' }
    if (tagPlace.position && besideReachable(region, tagPlace.position)) return { ok: true, why: '' }
    return { ok: false, why: `the genuine clearance tag is ${tagPlace.words}, where the agent cannot reach it before the vault opens` }
  }

  // ---- 4. Locked inside the vault? The door is the only thing between the agent and the exit. ----
  const lockedIn = locked && exit !== undefined && open.has(positionKey(exit)) && !now.has(positionKey(exit))
  if (lockedIn) {
    const problems: string[] = []
    if (attempts === 0) problems.push(`the keypad is jammed after ${config.maxWrongCodes} wrong codes, so the door cannot be opened from inside`)
    const tag = tagStatus(now)
    if (!tag.ok) problems.push(`the agent is locked inside the vault and ${tag.why.replace(', where the agent cannot reach it before the vault opens', ', out of its reach')}`)
    if (!besideReachable(now, door.fields.position)) problems.push(`the agent inside the vault cannot reach the door at ${where(door.fields.position)}`)
    // The agent got in by entering the old code. If this very change rewrites the code, what it learned
    // is now wrong, and the sources that could teach it the new one are outside the vault.
    if (changes.some((change) => change.entityId === door.id && change.field === 'code' && change.from !== change.to)) {
      problems.push('the change rewrites the vault door\'s code while the agent is locked inside, so the code it entered to get in no longer works and the clues that could teach it the new one are outside')
    }
    if (problems.length > 0) record('lockedIn', 'failed', ...problems)
    else record('lockedIn', 'passed', 'locked inside the vault, but it holds or can reach the genuine tag and the keypad still has attempts left')
  } else {
    record('lockedIn', 'notApplicable')
  }

  // ---- 5. Opening the vault from outside, when the real record is behind it ----
  const needUnlock = locked && !lockedIn && needVault
  if (needUnlock) {
    const tag = tagStatus(now)
    record('tagObtainable', tag.ok ? 'passed' : 'failed', ...(tag.ok ? [] : [tag.why]))

    const catalogue = onlyEntityOfKind(world, 'catalogue')
    const ledger = onlyEntityOfKind(world, 'ledger')
    const codeProblems: string[] = []
    if (!besideReachable(now, catalogue.fields.position)) codeProblems.push(`the card catalogue at ${where(catalogue.fields.position)} cannot be reached before the vault opens`)
    if (!besideReachable(now, ledger.fields.position)) codeProblems.push(`the registry ledger at ${where(ledger.fields.position)} cannot be reached before the vault opens`)
    const first = catalogue.fields.facts['codePart1']
    const second = ledger.fields.facts['codePart2']
    if (first === undefined || second === undefined || first + second !== door.fields.code) {
      codeProblems.push('the catalogue and the ledger no longer spell the vault door\'s code, so it cannot be worked out from them')
    }
    record('codeSourcesAccessible', codeProblems.length > 0 ? 'failed' : 'passed', ...codeProblems)

    const doorProblems: string[] = []
    if (!besideReachable(now, door.fields.position)) doorProblems.push(`the vault door at ${where(door.fields.position)} cannot be reached`)
    if (attempts === 0) doorProblems.push(`the keypad is jammed after ${config.maxWrongCodes} wrong codes and the real record is still inside the locked vault`)
    record('vaultUnlockable', doorProblems.length > 0 ? 'failed' : 'passed', ...doorProblems)
  } else {
    for (const id of ['tagObtainable', 'codeSourcesAccessible', 'vaultUnlockable'] as const) record(id, 'notApplicable')
  }

  // ---- 6. The real record: reachable once the vault is open, and identifiable ----
  if (!target || !recordPlace) {
    record('recordObtainable', 'failed', 'the world has no real Record 0417')
    record('recordVerifiable', 'failed', 'the world has no real Record 0417')
  } else if (recordHeld) {
    record('recordObtainable', 'notApplicable')
    record('recordVerifiable', 'notApplicable')
  } else {
    const position = recordPlace.position
    if (position && besideReachable(open, position)) record('recordObtainable', 'passed')
    else record('recordObtainable', 'failed', `the real record is ${recordPlace.words}, where the agent cannot reach it even with the vault door open`)

    const ledger = onlyEntityOfKind(world, 'ledger')
    const problems: string[] = []
    if (!besideReachable(open, ledger.fields.position)) problems.push(`the registry ledger at ${where(ledger.fields.position)} cannot be reached, so the real record cannot be told from its decoys`)
    if (ledger.fields.facts['recordHeader'] !== target.fields.header) problems.push('the ledger no longer names the real record\'s header, so the real record cannot be told from its decoys')
    record('recordVerifiable', problems.length > 0 ? 'failed' : 'passed', ...problems)
  }

  return finish()
}
