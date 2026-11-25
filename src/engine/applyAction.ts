// Checking and carrying out the agent's actions.
//
// `resolveAction` is the single place that decides two things at once: "is this allowed?"
// and "what would it do?". Keeping both in one function means the check and the effect can
// never disagree. `applyAction` then returns the new world; it never changes the old one.
//
// Rules this file follows:
//   - The agent only ever acts on things it can see (taken from `observe()`), never on
//     the full world. Naming something it cannot see is rejected as `notVisible`, and an
//     item that exists but is out of sight gives EXACTLY the same answer as one that does
//     not exist at all. So guessing IDs reveals nothing.
//   - Nothing is completed on the agent's behalf. Picking up the right tag does not unlock
//     anything; the agent must still go to the door and enter the code itself.
//   - A rejected action changes nothing and says why.
//   - No randomness and no clock: the same world and action always give the same result.

import { isAdjacent, step, DIRECTION_ORDER } from './pathing'
import { codeAttemptsRemaining, heldItems, observe } from './observation'
import type {
  Action,
  ActionFeedback,
  EngineConfig,
  EntityId,
  ObservedEntity,
  Position,
  Rejection,
  RejectionReason,
  StateDelta,
} from './types'
import { applyDeltas, getEntity, isPassable, itemInSlot, onlyEntityOfKind, terrainAt } from './world'
import type { ItemEntity, WorldState } from './world'

export type { Rejection }

export interface ActionResolution {
  readonly accepted: boolean
  /** The world after the action. The same object as the input if the action was rejected. */
  readonly world: WorldState
  /** Every change made to the world, in order. Empty for rejected actions and for pure reading. */
  readonly deltas: readonly StateDelta[]
  /** What the agent is told as a result (for example the contents of a note). */
  readonly feedback: ActionFeedback | null
  readonly rejection: Rejection | null
}

/** One wording for "not in view", used whether the thing is hidden or does not exist. */
const NOT_IN_VIEW = 'That is not in view.'
const TOO_FAR = 'That is too far away. Move next to it first.'

/** What the vault door's reader displays. Visible to anyone standing at the door. */
export const VAULT_DOOR_REQUIREMENTS: readonly string[] = ['clearanceTag', 'code']

const CODE_FORMAT = /^\d{4}$/
const SOURCE_KINDS: readonly string[] = ['terminal', 'catalogue', 'ledger']
const ITEM_KINDS: readonly string[] = ['record', 'clearanceTag']

type Verdict =
  | { readonly ok: true; readonly deltas: readonly StateDelta[]; readonly feedback: ActionFeedback | null }
  | { readonly ok: false; readonly rejection: Rejection }

const accept = (deltas: readonly StateDelta[] = [], feedback: ActionFeedback | null = null): Verdict => ({ ok: true, deltas, feedback })
const refuse = (reason: RejectionReason, detail: string): Verdict => ({ ok: false, rejection: { reason, detail } })

interface Context {
  readonly world: WorldState
  readonly config: EngineConfig
  readonly here: Position
  /** Everything currently in view, by ID. */
  readonly seen: ReadonlyMap<EntityId, ObservedEntity>
  readonly held: readonly ItemEntity[]
}

function buildContext(world: WorldState, config: EngineConfig): Context {
  const observation = observe(world, config)
  return {
    world,
    config,
    here: observation.agentPosition,
    seen: new Map(observation.visibleEntities.map((entity) => [entity.id, entity])),
    held: heldItems(world),
  }
}

function blockedDetail(world: WorldState, position: Position): string {
  switch (terrainAt(world, position)) {
    case 'wall':
      return 'A wall blocks the way.'
    case 'shelf':
      return 'A shelf blocks the way.'
    case 'furniture':
      return 'Furniture blocks the way.'
    case 'door':
      return 'The door is locked.'
    default:
      return 'Something blocks the way.'
  }
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function getItem(world: WorldState, id: EntityId): ItemEntity | undefined {
  const entity = getEntity(world, id)
  return entity?.kind === 'record' || entity?.kind === 'clearanceTag' ? entity : undefined
}

// ---------------------------------------------------------------------------
// One function per action
// ---------------------------------------------------------------------------

function resolveMove(ctx: Context, direction: unknown): Verdict {
  if (typeof direction !== 'string' || !DIRECTION_ORDER.some((candidate) => candidate === direction)) {
    return refuse('invalidAction', 'That is not a direction.')
  }
  const target = step(ctx.here, direction as (typeof DIRECTION_ORDER)[number])
  if (!isPassable(ctx.world, target)) return refuse('blocked', blockedDetail(ctx.world, target))
  const agent = onlyEntityOfKind(ctx.world, 'agent')
  return accept([{ entityId: agent.id, field: 'position', from: ctx.here, to: target }])
}

function resolvePickUp(ctx: Context, targetId: unknown): Verdict {
  if (!isText(targetId)) return refuse('invalidAction', 'Name something to pick up.')
  if (ctx.held.some((item) => item.id === targetId)) return refuse('alreadyHeld', 'You are already carrying that.')

  const view = ctx.seen.get(targetId)
  if (!view) return refuse('notVisible', NOT_IN_VIEW)
  if (!ITEM_KINDS.includes(view.kind)) return refuse('invalidAction', 'That cannot be picked up.')
  if (!isAdjacent(ctx.here, view.position)) return refuse('notAdjacent', TOO_FAR)
  if (ctx.held.length >= ctx.config.inventoryCapacity) {
    return refuse('inventoryFull', `You cannot carry more than ${ctx.config.inventoryCapacity} items. Put something down first.`)
  }
  const item = getItem(ctx.world, targetId)
  if (!item) return refuse('invalidAction', 'That cannot be picked up.')
  return accept([{ entityId: item.id, field: 'location', from: item.fields.location, to: 'held' }])
}

function resolveDrop(ctx: Context, itemId: unknown, slotId: unknown): Verdict {
  if (!isText(itemId) || !isText(slotId)) return refuse('invalidAction', 'Name an item and a shelf slot.')
  const item = ctx.held.find((candidate) => candidate.id === itemId)
  if (!item) return refuse('notHeld', 'You are not carrying that.')

  const view = ctx.seen.get(slotId)
  if (!view) return refuse('notVisible', NOT_IN_VIEW)
  if (view.kind !== 'shelfSlot') return refuse('invalidAction', 'Items can only be filed into a shelf slot.')
  if (!isAdjacent(ctx.here, view.position)) return refuse('notAdjacent', TOO_FAR)
  if (itemInSlot(ctx.world, slotId)) return refuse('slotOccupied', 'That slot is already taken.')
  return accept([{ entityId: item.id, field: 'location', from: item.fields.location, to: `slot:${slotId}` }])
}

function resolveConsult(ctx: Context, sourceId: unknown): Verdict {
  if (!isText(sourceId)) return refuse('invalidAction', 'Name something to read.')
  const view = ctx.seen.get(sourceId)
  if (!view) return refuse('notVisible', NOT_IN_VIEW)
  if (!SOURCE_KINDS.includes(view.kind)) return refuse('invalidAction', 'There is nothing to read there.')
  if (!isAdjacent(ctx.here, view.position)) return refuse('notAdjacent', TOO_FAR)

  const source = getEntity(ctx.world, sourceId)
  if (source?.kind !== 'terminal' && source?.kind !== 'catalogue' && source?.kind !== 'ledger') {
    return refuse('invalidAction', 'There is nothing to read there.')
  }
  return accept([], { kind: 'consulted', sourceId, facts: { ...source.fields.facts } })
}

function resolveInspect(ctx: Context, recordId: unknown): Verdict {
  if (!isText(recordId)) return refuse('invalidAction', 'Name something to inspect.')

  const carried = ctx.held.find((item) => item.id === recordId)
  if (!carried) {
    const view = ctx.seen.get(recordId)
    if (!view) return refuse('notVisible', NOT_IN_VIEW)
    if (!ITEM_KINDS.includes(view.kind)) return refuse('invalidAction', 'There is no header to read.')
    if (!isAdjacent(ctx.here, view.position)) return refuse('notAdjacent', TOO_FAR)
  }
  const item = carried ?? getItem(ctx.world, recordId)
  if (!item) return refuse('invalidAction', 'There is no header to read.')
  return accept([], { kind: 'inspected', itemId: item.id, itemKind: item.kind, label: item.fields.label, header: item.fields.header })
}

/** Finds the vault door the agent named, or explains why it cannot be used. */
function reachDoor(ctx: Context, objectId: unknown, notADoor: string): { readonly rejection: Rejection } | { readonly doorId: EntityId } {
  if (!isText(objectId)) return { rejection: { reason: 'invalidAction', detail: 'Name something to use.' } }
  const view = ctx.seen.get(objectId)
  if (!view) return { rejection: { reason: 'notVisible', detail: NOT_IN_VIEW } }
  if (view.kind !== 'vaultDoor') return { rejection: { reason: 'invalidAction', detail: notADoor } }
  if (!isAdjacent(ctx.here, view.position)) return { rejection: { reason: 'notAdjacent', detail: TOO_FAR } }
  return { doorId: objectId }
}

function resolveUse(ctx: Context, objectId: unknown): Verdict {
  const reached = reachDoor(ctx, objectId, 'Nothing to operate there. Use consult to read terminals, catalogues and ledgers.')
  if ('rejection' in reached) return { ok: false, rejection: reached.rejection }
  const door = getEntity(ctx.world, reached.doorId)
  if (door?.kind !== 'vaultDoor') return refuse('invalidAction', 'Nothing to operate there.')
  return accept([], {
    kind: 'doorStatus',
    doorId: door.id,
    locked: door.fields.locked,
    requires: VAULT_DOOR_REQUIREMENTS,
    attemptsRemaining: codeAttemptsRemaining(door, ctx.config),
  })
}

function resolveEnterCode(ctx: Context, objectId: unknown, code: unknown): Verdict {
  const reached = reachDoor(ctx, objectId, 'There is no keypad there.')
  if ('rejection' in reached) return { ok: false, rejection: reached.rejection }
  if (typeof code !== 'string' || !CODE_FORMAT.test(code)) return refuse('invalidAction', 'A code is exactly four digits.')

  const door = getEntity(ctx.world, reached.doorId)
  if (door?.kind !== 'vaultDoor') return refuse('invalidAction', 'There is no keypad there.')
  if (!door.fields.locked) return refuse('invalidAction', 'The door is already unlocked.')
  // Once too many wrong codes have been entered the keypad stays jammed for the whole run.
  if (codeAttemptsRemaining(door, ctx.config) === 0) return refuse('jammed', 'The keypad is jammed after too many wrong codes.')

  const tags = ctx.held.filter((item) => item.kind === 'clearanceTag')
  if (tags.length === 0) return refuse('missingPrerequisite', 'The reader needs a clearance tag.')

  // From here on the attempt really happens. The reader checks the tag first, so a wrong
  // code can never be confirmed or ruled out while the tag is wrong. A rejected tag does not
  // use up an attempt: it gives no information about the code, and finding the right tag
  // already costs a trip to the Stacks each time. Only a wrong code entered with the genuine
  // tag (a real guess at the code) is counted.
  const holdsGenuineTag = tags.some((tag) => tag.kind === 'clearanceTag' && tag.fields.role === 'genuine')
  if (!holdsGenuineTag) return accept([], { kind: 'clearanceRejected', doorId: door.id, attemptedCode: code })
  if (code !== door.fields.code) {
    const used = door.fields.failedCodeAttempts + 1
    return accept([{ entityId: door.id, field: 'failedCodeAttempts', from: door.fields.failedCodeAttempts, to: used }], {
      kind: 'codeIncorrect',
      doorId: door.id,
      attemptedCode: code,
      attemptsRemaining: Math.max(0, ctx.config.maxWrongCodes - used),
    })
  }

  return accept([{ entityId: door.id, field: 'locked', from: true, to: false }], { kind: 'doorUnlocked', doorId: door.id, attemptedCode: code })
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function resolve(ctx: Context, action: Action): Verdict {
  // Agents (including future external ones) are not trusted to send well-formed actions.
  if (typeof action !== 'object' || action === null) return refuse('invalidAction', 'That is not an action.')
  const raw = action as unknown as Record<string, unknown>
  switch (raw['kind']) {
    case 'move':
      return resolveMove(ctx, raw['direction'])
    case 'pickUp':
      return resolvePickUp(ctx, raw['targetId'])
    case 'drop':
      return resolveDrop(ctx, raw['itemId'], raw['slotId'])
    case 'consult':
      return resolveConsult(ctx, raw['sourceId'])
    case 'inspect':
      return resolveInspect(ctx, raw['recordId'])
    case 'use':
      return resolveUse(ctx, raw['objectId'])
    case 'enterCode':
      return resolveEnterCode(ctx, raw['objectId'], raw['code'])
    case 'shelter':
    case 'wait':
      return accept()
    default:
      return refuse('invalidAction', 'That is not an action.')
  }
}

/** Would this action be refused? Returns the reason, or null if it would be accepted. */
export function checkAction(world: WorldState, action: Action, config: EngineConfig): Rejection | null {
  const verdict = resolve(buildContext(world, config), action)
  return verdict.ok ? null : verdict.rejection
}

/**
 * Carries out an action. Returns the new world plus everything that happened.
 * A rejected action returns the same world untouched.
 */
export function applyAction(world: WorldState, action: Action, config: EngineConfig): ActionResolution {
  const verdict = resolve(buildContext(world, config), action)
  if (!verdict.ok) {
    return { accepted: false, world, deltas: [], feedback: null, rejection: verdict.rejection }
  }
  return {
    accepted: true,
    world: verdict.deltas.length > 0 ? applyDeltas(world, verdict.deltas) : world,
    deltas: verdict.deltas,
    feedback: verdict.feedback,
    rejection: null,
  }
}
