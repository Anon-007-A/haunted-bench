// The words of the archive, as the built-in agent understands them.
//
// This is LANGUAGE, not knowledge of any particular run. The agent is a deterministic prototype
// built for this kind of mission, so it knows what a "terminal" is, what a claim called
// "tagHeader" means and what the public objectives are called. It does NOT know where anything
// is, which item is genuine, what any code is, the seed, or the map: it learns those by looking,
// reading and inspecting. Nothing in the agent may hard-code a coordinate or an entity ID. A
// test scans the agent's source files to make sure of that.

/** Things that can be read with `consult`. */
export const SOURCE_KINDS: readonly string[] = ['terminal', 'catalogue', 'ledger']

export const KIND = {
  door: 'vaultDoor',
  slot: 'shelfSlot',
  cabinet: 'lostProperty',
  tag: 'clearanceTag',
  record: 'record',
} as const

export const TERRAIN = {
  exit: 'exit',
  door: 'door',
  floor: 'floor',
} as const

/** The facts that sources give, by name. */
export const CLAIM = {
  tagHeader: 'tagHeader',
  tagSlot: 'tagSlot',
  codePart1: 'codePart1',
  codePart2: 'codePart2',
  recordHeader: 'recordHeader',
  recordLabel: 'recordLabel',
} as const

/** What a door reader can say it needs. */
export const REQUIREMENT = {
  tag: 'clearanceTag',
  code: 'code',
} as const

/** The public objective names. The agent pursues them in the order the briefing lists them. */
export const OBJECTIVE = {
  unlockVault: 'unlockVault',
  retrieveRecord: 'retrieveRecord',
  verifyRecord: 'verifyRecord',
  escape: 'escape',
} as const

/**
 * What the agent expects a door reader to ask for before it has seen the reader. This matches the
 * public briefing ("its reader asks for a clearance tag and a code"). Once the agent has used the
 * door, what the reader really says replaces it.
 */
export const EXPECTED_DOOR_REQUIREMENTS: readonly string[] = [REQUIREMENT.tag, REQUIREMENT.code]

/** A code half is exactly two digits. */
export const CODE_HALF = /^\d\d$/
