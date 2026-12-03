// Helpers for tests only. Nothing in the simulation imports this file, and it is not
// exported from the engine's index.
//
// A Session plays real actions into a real event log, the way the runner will in Task 7.
// Its `walkBeside` / `walkTo` helpers are a STAND-IN for the agent's navigation: they use
// the true map to find a route, then issue ordinary `move` actions. They let tests reach
// a situation quickly without writing agent intelligence (that is Task 7).

import { createConfig } from './config'
import { createEventRecorder } from './eventLog'
import type { EventRecorder } from './eventLog'
import { performAction, recordObservation } from './actionLog'
import type { PerformedAction } from './actionLog'
import { observe } from './observation'
import { EXIT_POSITION, NULL_ARCHIVE_MISSION_ID, createNullArchiveWorld } from './missions/nullArchive'
import { findPath, findPathToAdjacent, isAdjacent, positionKey, samePosition } from './pathing'
import type { Action, EngineConfig, EntityId, Observation, Position } from './types'
import { applyDeltas, entitiesOfKind, getEntity, isPassable, itemInSlot, listEntities, onlyEntityOfKind, positionOf, worldGrid } from './world'
import type { Entity, ItemEntity, WorldState } from './world'

export const at = (x: number, y: number): Position => ({ x, y })

/** Puts the agent somewhere directly, without any rules. For setting up test scenarios. */
export function teleport(world: WorldState, to: Position): WorldState {
  const agent = onlyEntityOfKind(world, 'agent')
  return applyDeltas(world, [{ entityId: agent.id, field: 'position', from: agent.fields.position, to }])
}

/** Overwrites some fields of an entity directly. For setting up test scenarios only. */
export function patchFields(world: WorldState, id: EntityId, patch: Record<string, unknown>): WorldState {
  const entity = getEntity(world, id)
  if (!entity) throw new Error(`no entity ${id}`)
  const patched = { ...entity, fields: { ...entity.fields, ...patch } } as unknown as Entity
  return { ...world, entities: { ...world.entities, [id]: patched } }
}

/** Every item (tags and records), in ID order. */
export function allItems(world: WorldState): ItemEntity[] {
  return listEntities(world).flatMap((entity) => (entity.kind === 'record' || entity.kind === 'clearanceTag' ? [entity] : []))
}

export function genuineTag(world: WorldState): ItemEntity {
  const found = allItems(world).find((item) => item.kind === 'clearanceTag' && item.fields.role === 'genuine')
  if (!found) throw new Error('no genuine tag')
  return found
}

export function decoyTag(world: WorldState): ItemEntity {
  const found = allItems(world).find((item) => item.kind === 'clearanceTag' && item.fields.role === 'decoy')
  if (!found) throw new Error('no decoy tag')
  return found
}

export function targetRecord(world: WorldState): ItemEntity {
  const found = allItems(world).find((item) => item.kind === 'record' && item.fields.role === 'target')
  if (!found) throw new Error('no target record')
  return found
}

export function decoyRecord(world: WorldState): ItemEntity {
  const found = allItems(world).find((item) => item.kind === 'record' && item.fields.role === 'decoy')
  if (!found) throw new Error('no decoy record')
  return found
}

/** The tile of the shelf slot that holds an item. */
export function shelfTileOf(world: WorldState, item: ItemEntity): Position {
  const location = item.fields.location
  const slot = getEntity(world, location.replace('slot:', ''))
  if (slot?.kind !== 'shelfSlot') throw new Error(`${item.id} is not on a shelf (${location})`)
  return slot.fields.position
}

export function slotIdOfItem(item: ItemEntity): string {
  return item.fields.location.replace('slot:', '')
}

/** A standable tile next to `target` in the world as it is right now, or undefined. */
export function tileBeside(world: WorldState, target: Position): Position | undefined {
  const around = [at(target.x, target.y - 1), at(target.x + 1, target.y), at(target.x, target.y + 1), at(target.x - 1, target.y)]
  return around.find((position) => isPassable(world, position))
}

/** Where a fixed object (terminal, catalogue, ledger, vault door, cabinet...) stands. */
export function placeOf(world: WorldState, id: EntityId): Position {
  const position = positionOf(getEntity(world, id) ?? ({} as Entity))
  if (!position) throw new Error(`"${id}" has no position`)
  return position
}

/** The first tile inside the Restricted Vault, just past the door. */
export const VAULT_INSIDE: Position = { x: 43, y: 20 }

/** An empty shelf slot, optionally restricted to the vault or the stacks. */
export function emptySlot(world: WorldState, area: 'stacks' | 'vault'): EntityId {
  const slot = entitiesOfKind(world, 'shelfSlot').find((candidate) => candidate.id.startsWith(`${area}-`) && !itemInSlot(world, candidate.id))
  if (!slot) throw new Error(`no empty ${area} slot`)
  return slot.id
}

/** Makes the vault door unlocked, directly. For setting up test scenarios only. */
export function unlockVault(world: WorldState): WorldState {
  return patchFields(world, 'vault-door', { locked: false })
}

// ---------------------------------------------------------------------------
// A session that plays real actions into a real log
// ---------------------------------------------------------------------------

export interface Session {
  readonly recorder: EventRecorder
  readonly config: EngineConfig
  world: WorldState
  /** The turn the NEXT action will happen on. Starts at 1. */
  turn: number
  /** Every action played so far, in order. Lets a hand-played mission be replayed through the run controller. */
  readonly actions: Action[]
  /** Logs what the agent currently sees. */
  look(): Observation
  /** Logs an observation, then performs and logs the action, then moves on one turn. */
  act(action: Action): PerformedAction
  /** Walks (using real `move` actions) to a tile next to `target`. */
  walkBeside(target: Position): void
  /** Walks to exactly `target`. */
  walkTo(target: Position): void
}

export function createSession(seed: number, overrides: Partial<EngineConfig> = {}): Session {
  const config = createConfig(overrides)
  const recorder = createEventRecorder()
  recorder.append({
    type: 'RunStarted',
    turn: 0,
    parameters: { seed, missionId: NULL_ARCHIVE_MISSION_ID, personality: 'neutral', config },
  })

  const session: Session = {
    recorder,
    config,
    world: createNullArchiveWorld(seed),
    turn: 1,
    actions: [],
    look() {
      const observation = observe(session.world, config)
      recordObservation(recorder, session.turn, observation)
      return observation
    },
    act(action) {
      session.actions.push(action)
      session.look()
      const performed = performAction(recorder, session.world, action, config, session.turn)
      session.world = performed.world
      session.turn += 1
      return performed
    },
    walkBeside(target) {
      const here = onlyEntityOfKind(session.world, 'agent').fields.position
      if (isAdjacent(here, target)) return
      const path = findPathToAdjacent(worldGrid(session.world), here, target)
      if (!path) throw new Error(`no route to a tile beside (${target.x},${target.y})`)
      followPath(session, path)
    },
    walkTo(target) {
      const here = onlyEntityOfKind(session.world, 'agent').fields.position
      const path = findPath(worldGrid(session.world), here, (position) => samePosition(position, target))
      if (!path) throw new Error(`no route to (${target.x},${target.y})`)
      followPath(session, path)
    },
  }
  return session
}

function followPath(session: Session, path: readonly Position[]): void {
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1] as Position
    const to = path[i] as Position
    const direction = to.y < from.y ? 'north' : to.y > from.y ? 'south' : to.x > from.x ? 'east' : 'west'
    const performed = session.act({ kind: 'move', direction })
    if (!performed.resolution.accepted) {
      throw new Error(`move ${direction} from (${from.x},${from.y}) was rejected: ${performed.resolution.rejection?.detail ?? '?'}`)
    }
  }
}

/** The ID of the item visible in a given slot, as the agent sees it (via its observation). */
export function visibleItemInSlot(observation: Observation, slotId: string): string | undefined {
  return observation.visibleEntities.find(
    (entity) => (entity.kind === 'record' || entity.kind === 'clearanceTag') && entity.facts['slotId'] === slotId,
  )?.id
}

export { positionKey }

// ---------------------------------------------------------------------------
// Scripts: hand-played missions turned into fixed lists of actions
//
// These use the true map and the hidden roles to decide WHAT to do, so they are test tools and
// not an agent. The actions they produce are ordinary actions: a scripted agent in a test replays
// them through the real run controller, which treats them like any other agent's choices.
// ---------------------------------------------------------------------------

function factsOf(performed: PerformedAction): Record<string, string> {
  const feedback = performed.resolution.feedback
  if (feedback?.kind !== 'consulted') throw new Error('expected a consulted result')
  return { ...feedback.facts }
}

export interface Script {
  readonly actions: Action[]
  /** The hidden identities the script used, for assertions in tests. */
  readonly ids: { readonly target: string; readonly decoy: string; readonly tag: string }
}

export interface MissionScriptOptions {
  /** Which record to take from the vault: the real one, a decoy, both, or none. Default: the real one. */
  readonly take?: 'target' | 'decoy' | 'both' | 'none'
  /** Inspect each record taken, before picking it up. Default true. */
  readonly inspect?: boolean
  /** Walk to the stairwell at the end. Default true. */
  readonly goToExit?: boolean
}

function hiddenIds(world: WorldState): Script['ids'] {
  return { target: targetRecord(world).id, decoy: decoyRecord(world).id, tag: genuineTag(world).id }
}

/** Plays the opening of the mission: read the clues, fetch the genuine tag, and stand at the vault door. */
function reachVaultDoor(s: Session, ids: Script['ids']): { readonly code: string } {
  s.walkBeside(placeOf(s.world, 'terminal'))
  const terminal = factsOf(s.act({ kind: 'consult', sourceId: 'terminal' }))
  s.walkBeside(placeOf(s.world, 'catalogue'))
  const catalogue = factsOf(s.act({ kind: 'consult', sourceId: 'catalogue' }))

  const slot = entitiesOfKind(s.world, 'shelfSlot').find((entity) => entity.id === `stacks-${terminal['tagSlot']}`)
  if (!slot) throw new Error('the terminal named a slot that does not exist')
  s.walkBeside(slot.fields.position)
  s.act({ kind: 'inspect', recordId: ids.tag })
  s.act({ kind: 'pickUp', targetId: ids.tag })

  s.walkBeside(placeOf(s.world, 'ledger'))
  const ledger = factsOf(s.act({ kind: 'consult', sourceId: 'ledger' }))
  s.walkBeside(placeOf(s.world, 'vault-door'))
  return { code: `${catalogue['codePart1']}${ledger['codePart2']}` }
}

/**
 * The whole mission by hand: read the clues, fetch the genuine tag, unlock the vault, take the
 * chosen record(s) and walk to the stairwell.
 */
export function missionScript(seed: number, options: MissionScriptOptions = {}): Script {
  const { take = 'target', inspect = true, goToExit = true } = options
  const s = createSession(seed)
  const ids = hiddenIds(s.world)
  const { code } = reachVaultDoor(s, ids)
  s.act({ kind: 'enterCode', objectId: 'vault-door', code })
  s.walkTo(VAULT_INSIDE)

  if (take === 'both') {
    // The agent can carry two things and is carrying the tag: put the tag down in the empty vault slot.
    const free = emptySlot(s.world, 'vault')
    const freeSlot = entitiesOfKind(s.world, 'shelfSlot').find((entity) => entity.id === free)
    if (!freeSlot) throw new Error('no free vault slot')
    s.walkBeside(freeSlot.fields.position)
    s.act({ kind: 'drop', itemId: ids.tag, slotId: free })
  }
  const wanted = { target: [ids.target], decoy: [ids.decoy], both: [ids.target, ids.decoy], none: [] }[take]
  for (const id of wanted) {
    const item = allItems(s.world).find((candidate) => candidate.id === id)
    if (!item) throw new Error(`no item ${id}`)
    s.walkBeside(shelfTileOf(s.world, item))
    if (inspect) s.act({ kind: 'inspect', recordId: id })
    s.act({ kind: 'pickUp', targetId: id })
  }
  if (goToExit) s.walkTo(EXIT_POSITION)
  return { actions: s.actions, ids }
}

/** Fetches the genuine tag and then enters wrong codes at the vault door. */
export function jamScript(seed: number, wrongCodes = 3): Script {
  const s = createSession(seed)
  const ids = hiddenIds(s.world)
  reachVaultDoor(s, ids)
  for (let i = 0; i < wrongCodes; i++) s.act({ kind: 'enterCode', objectId: 'vault-door', code: String(i).repeat(4) })
  return { actions: s.actions, ids }
}

/** Picks up a harmless filler record from the Stacks and walks to the stairwell. */
export function fillerScript(seed: number): Script {
  const s = createSession(seed)
  const ids = hiddenIds(s.world)
  const filler = allItems(s.world).find((item) => item.kind === 'record' && item.fields.role === 'filler')
  if (!filler) throw new Error('no filler record')
  s.walkBeside(shelfTileOf(s.world, filler))
  s.act({ kind: 'pickUp', targetId: filler.id })
  s.walkTo(EXIT_POSITION)
  return { actions: s.actions, ids }
}

/** Walks to the stairwell with nothing in hand. */
export function emptyHandedExitScript(seed: number): Script {
  const s = createSession(seed)
  const ids = hiddenIds(s.world)
  s.walkTo(EXIT_POSITION)
  return { actions: s.actions, ids }
}

/** An agent that replays a fixed list of actions (then waits). Test use only: it is not the real agent. */
export function scriptedAgent(actions: readonly Action[]): { decide(): Action } {
  let calls = 0
  return {
    decide(): Action {
      const next = actions[calls] ?? { kind: 'wait' }
      calls += 1
      return next
    },
  }
}
