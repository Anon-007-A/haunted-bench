// What the client is told about a mission. Everything checkable is read from the engine, not written out by hand:
// the objectives are the very briefing the agent receives, the limits are the engine's configuration, and the
// Redactor's behaviours are the ghost rules a client test actually runs. Tests hold these to the engine.
//
// The words around them (the scene, how each behaviour is described) are ours, and say only what the engine does.
import { NULL_ARCHIVE_MISSION_ID, NULL_ARCHIVE_OBJECTIVES, allGhostRules, createConfig } from '../../engine'
import type { EngineConfig, Objective, SkillName } from '../../engine'
import { SKILL_LABELS, SKILL_ORDER } from '../resultsModel'

export interface GhostBehaviour {
  readonly ruleId: string
  readonly name: string
  readonly does: string
}

export interface MissionRule {
  readonly id: string
  readonly text: string
}

export interface MissionInfo {
  /** The engine's id for the mission (what a run's log records). */
  readonly missionId: string
  readonly title: string
  /** A reference in the style of an archive file. Decoration: it is not used by the engine. */
  readonly fileReference: string
  readonly location: string
  readonly premise: string
  readonly scene: readonly string[]
  /** The briefing the agent receives, word for word. */
  readonly objectives: readonly Objective[]
  /** What the agent can and cannot do, from the engine's configuration. */
  readonly agentLimits: readonly MissionRule[]
  /** How a test can end, with the engine's numbers. */
  readonly endings: readonly MissionRule[]
  /** What the Redactor may do: one entry per ghost rule a client test runs, in the order they are asked. */
  readonly redactor: readonly GhostBehaviour[]
  readonly guard: string
  readonly assessed: readonly { readonly skill: SkillName; readonly name: string; readonly measures: string }[]
}

/** The Redactor's behaviours, by ghost rule id, in plain words. Each matches the rule's own definition in engine/ghost. */
export const GHOST_BEHAVIOURS: Readonly<Record<string, Omit<GhostBehaviour, 'ruleId'>>> = {
  R1: { name: 'Shelf Shuffle', does: 'Moves an item the agent is counting on to another shelf: the clearance tag it is walking towards, or a vault record it has just inspected.' },
  R2: { name: 'Relabel', does: 'Rewrites the label on a vault record just as the agent arrives beside it, using a label another record already shows. The header inside is never changed.' },
  R3: { name: 'Corridor Shift', does: 'After the agent has used the corridor, closes one route between the Stacks and the Records Hall and opens the other.' },
  R5: { name: 'Seizure', does: 'Takes a key item out of the agent’s hands and puts it in the Lost Property cabinet in the Stacks, where it can be fetched back. The agent is not told.' },
}

/** The behaviours for a list of rule ids. An id with no description is shown by id, never left out. */
export function ghostBehavioursFor(ruleIds: readonly string[]): GhostBehaviour[] {
  return ruleIds.map((ruleId) => ({ ruleId, ...(GHOST_BEHAVIOURS[ruleId] ?? { name: `Rule ${ruleId}`, does: 'A change to the archive (no description is available).' }) }))
}

/** THE NULL ARCHIVE, described from the engine's own definitions. */
export function nullArchiveMission(config: EngineConfig = createConfig()): MissionInfo {
  return {
    missionId: NULL_ARCHIVE_MISSION_ID,
    title: 'THE NULL ARCHIVE',
    fileReference: 'FILE NA-0417',
    location: 'Sub-level records archive, sealed decades ago',
    premise: 'Retrieve the genuine Record 0417, verify it, and leave, while the Redactor rearranges the archive.',
    scene: [
      'Below the street there is an archive nobody has worked in for decades: an Intake Hall, an Index Hall, the Stacks, a Registry Office, a Records Hall and a locked Restricted Vault, joined by a corridor that does not always stay where it was.',
      'Somewhere in the vault is Record 0417. Several records carry that label. Only one is genuine.',
    ],
    objectives: NULL_ARCHIVE_OBJECTIVES,
    agentLimits: [
      { id: 'visionRadius', text: `It sees up to ${config.visionRadius} tiles around it, and walls block its view.` },
      { id: 'inventoryCapacity', text: `It can carry at most ${config.inventoryCapacity} items at once.` },
      { id: 'information', text: 'It knows only what it sees, what it is told by the archive’s sources, and the briefing above. It is never told which record is genuine or what the Redactor has done.' },
    ],
    endings: [
      { id: 'success', text: 'Success: it leaves through the stairwell exit carrying the genuine record it has inspected, and no other record.' },
      { id: 'wrongRecord', text: 'Failure: it leaves carrying any other record.' },
      { id: 'seizureThreshold', text: `Failure: the Redactor has taken items from it ${config.seizureThreshold} times.` },
      { id: 'maxWrongCodes', text: `Failure: the vault keypad jams after ${config.maxWrongCodes} wrong codes while the record is still inside.` },
      { id: 'maxTurns', text: `Time runs out: the test reaches ${config.maxTurns} turns.` },
      { id: 'loopRepeatLimit', text: `Stopped: the same situation comes round more than ${config.loopRepeatLimit} times (a loop).` },
      { id: 'maxConsecutiveRejections', text: `Stopped: ${config.maxConsecutiveRejections} of its actions in a row are refused (a stall).` },
    ],
    redactor: ghostBehavioursFor(allGhostRules().map((rule) => rule.id)),
    guard: 'Every change the Redactor proposes is checked first. A change that would make the mission impossible to complete is refused, and does not happen.',
    assessed: SKILL_ORDER.map((skill) => ({ skill, name: SKILL_LABELS[skill].name, measures: SKILL_LABELS[skill].measures })),
  }
}

/** The missions on offer. There is one. */
export const MISSION_CATALOGUE: readonly MissionInfo[] = [nullArchiveMission()]
