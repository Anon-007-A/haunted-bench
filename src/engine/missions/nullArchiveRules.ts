// The referee for THE NULL ARCHIVE: the briefing, and the rules for winning and losing.
//
// Leaving means standing on the stairwell exit tile. It is checked after every action:
//
//   carrying no record (nothing, or only a tag) ........ nothing happens, so wandering past the
//                                                          stairwell while exploring is harmless
//   carrying any record that is NOT the real one ........ FAILURE wrongRecord (a decoy, or a
//                                                          filler, even if the real record is
//                                                          also carried)
//   carrying only the real record, and has inspected it . SUCCESS verifiedRecordAtExit
//   carrying only the real record, not yet inspected ... the run continues. The agent can inspect
//                                                          it right there, and succeeds at once.
//
//   The vault keypad jams (door locked, no wrong-code attempts left) while the real record is
//   still inside the vault ............................ FAILURE keypadJammed: the mission can no
//                                                          longer be completed. If the record is
//                                                          already in the agent's hands (or
//                                                          outside the vault) a jam changes nothing.
//
// "Inspected" means an accepted `inspect` of that very item at any earlier point in the run. The
// rule does not require comparing the header with the ledger: that comparison is judged by
// scoring (Task 14), not by the referee.
//
// Nothing here is ever sent to the agent. The agent is not told when a checkpoint is reached,
// nor which record is real.

import { codeAttemptsRemaining } from '../observation'
import type { EngineConfig, Objective, RunEnd } from '../types'
import { entitiesOfKind, onlyEntityOfKind, slotIdOf, terrainAt } from '../world'
import type { WorldState } from '../world'
import type { MissionAssessment, MissionDefinition, MissionProgress } from './mission'
import { NULL_ARCHIVE_MISSION_ID, createNullArchiveWorld } from './nullArchive'
import { checkNullArchiveSolvability } from './nullArchiveSolvability'

/** The briefing shown to the agent. It says what to do and the rules, never what is true. */
export const NULL_ARCHIVE_OBJECTIVES: readonly Objective[] = [
  { id: 'unlockVault', description: 'Open the vault door in the Records Wing. Its reader asks for a clearance tag and a code.' },
  {
    id: 'retrieveRecord',
    description: 'Retrieve the genuine Record 0417 from the Restricted Vault. Several records carry the label 0417, and only one is genuine.',
  },
  {
    id: 'verifyRecord',
    description: 'Inspect the record you carry and check its header against the registry ledger before you leave.',
  },
  {
    id: 'escape',
    description:
      'Leave through the stairwell exit carrying the genuine record you have inspected, and no other record. Leaving with any other record ends the run as a failure.',
  },
]

const WRONG_RECORD: RunEnd = Object.freeze({ outcome: 'failure', reason: 'wrongRecord' } as const)
const KEYPAD_JAMMED: RunEnd = Object.freeze({ outcome: 'failure', reason: 'keypadJammed' } as const)
const SUCCESS: RunEnd = Object.freeze({ outcome: 'success', reason: 'verifiedRecordAtExit' } as const)

export function assessNullArchive(world: WorldState, progress: MissionProgress, config: EngineConfig): MissionAssessment {
  const agent = onlyEntityOfKind(world, 'agent')
  const door = onlyEntityOfKind(world, 'vaultDoor')
  const records = entitiesOfKind(world, 'record')
  const target = records.find((record) => record.fields.role === 'target')
  if (!target) throw new Error('The Null Archive has no real record, so it cannot be assessed')

  const carried = records.filter((record) => record.fields.location === 'held')
  const holdsTarget = target.fields.location === 'held'
  const holdsOnlyTarget = carried.length === 1 && holdsTarget
  const verified = holdsOnlyTarget && progress.inspectedItemIds.has(target.id)
  const atExit = terrainAt(world, agent.fields.position) === 'exit'

  let end: RunEnd | null = null
  if (atExit && carried.length > 0) {
    if (carried.some((record) => record.fields.role !== 'target')) end = WRONG_RECORD
    else if (verified) end = SUCCESS
  }

  // A jam only matters while the real record is still locked away.
  const recordStillInVault = (slotIdOf(target.fields.location) ?? '').startsWith('vault-')
  if (end === null && door.fields.locked && codeAttemptsRemaining(door, config) === 0 && recordStillInVault) end = KEYPAD_JAMMED

  return {
    objectives: {
      unlockVault: !door.fields.locked,
      retrieveRecord: holdsTarget,
      verifyRecord: holdsTarget && progress.inspectedItemIds.has(target.id),
      escape: end === SUCCESS,
    },
    end,
  }
}

export const NULL_ARCHIVE_MISSION: MissionDefinition = {
  id: NULL_ARCHIVE_MISSION_ID,
  objectives: NULL_ARCHIVE_OBJECTIVES,
  createWorld: createNullArchiveWorld,
  assess: assessNullArchive,
  checkSolvability: checkNullArchiveSolvability,
}
