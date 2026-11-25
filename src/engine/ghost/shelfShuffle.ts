// R1, the Shelf Shuffle: the Redactor quietly moves an item the agent is counting on to another shelf.
//
// Two situations set it off. Both are read from the event log (what the agent was TOLD and what it
// DID), never from the agent's memory or decisions:
//
//   A. THE TAG HUNT. The agent read the Index Terminal (a FeedbackGiven event from the terminal), which
//      names the Stacks slot holding the genuine clearance tag. The agent then started walking toward
//      that slot: it has made at least one move since, and its walking distance to the slot is now
//      shorter than it was when it read the terminal (but it has not arrived). The genuine tag is moved
//      to a different, empty slot in the Stacks.
//
//   B. THE RECORD CHECK. The agent inspected a record that is still on a shelf inside the Restricted
//      Vault (a FeedbackGiven "inspected" event). That record is moved to a different, empty slot in the
//      vault.
//
// Only the item's `location` changes. Its id, role, header and label are untouched, so it is the same
// item in a new place. The new slot is picked with the seeded generator from the slots that are valid
// for that item (see `validDestinations`), so the same seed and history always pick the same slot.
//
// It holds if: it has fired `maxShuffles` times; the last attempt (applied or refused) was less than
// `cooldownTurns` ago; the trigger is more than `triggerWindowTurns` old, or was already acted on; the
// item is no longer where the trigger left it; or no valid destination exists. The Solvability Guard
// has the final say, as for every proposal.
import { findPathToAdjacent, isAdjacent, pathLength } from '../pathing'
import type { EventId, GameEvent, Position } from '../types'
import { entitiesOfKind, getEntity, onlyEntityOfKind, worldGrid, zoneAt } from '../world'
import type { ItemEntity, ShelfSlotEntity, WorldState } from '../world'
import { createShelfShuffleSettings } from './ghostConfig'
import type { ShelfShuffleSettings } from './ghostConfig'
import { attemptsOf, ghostRng, lastEvent, slotOf, validDestinations } from './ghostSupport'
import type { GhostDecision, GhostRule, GhostView } from './ghostTypes'

export const SHELF_SHUFFLE_RULE_ID = 'R1'

export type ShelfShuffleTrigger = 'tagHunt' | 'recordCheck'

const hold = (reason: string): GhostDecision => ({ kind: 'hold', reason })

interface AgentMove {
  readonly eventId: EventId
  readonly to: Position
}

/** The agent's position changes recorded in the log, in order. */
function agentMoves(world: WorldState, events: readonly GameEvent[]): { eventId: EventId; from: Position; to: Position }[] {
  const agentId = onlyEntityOfKind(world, 'agent').id
  const moves: { eventId: EventId; from: Position; to: Position }[] = []
  for (const event of events) {
    if (event.type !== 'StateChanged') continue
    for (const change of event.changes) {
      if (change.entityId !== agentId || change.field !== 'position') continue
      moves.push({ eventId: event.seq, from: change.from as Position, to: change.to as Position })
    }
  }
  return moves
}

function walkingDistance(world: WorldState, from: Position, slot: ShelfSlotEntity): number | undefined {
  const path = findPathToAdjacent(worldGrid(world), from, slot.fields.position)
  return path ? pathLength(path) : undefined
}

function proposal(world: WorldState, view: GhostView, trigger: ShelfShuffleTrigger, item: ItemEntity, evidence: readonly EventId[], because: string): GhostDecision {
  const from = slotOf(world, item)
  const options = validDestinations(world, item)
  if (!from) return hold('the item is not on a shelf')
  if (options.length === 0) return hold(`no other empty slot in the ${zoneAt(world.map, from.fields.position)} for ${item.id}`)
  const to = ghostRng(view, `R1:${trigger}`).pick(options)
  const named = (slot: ShelfSlotEntity) => `${slot.id} (plate ${slot.fields.designation})`
  return {
    kind: 'propose',
    proposal: {
      ruleId: SHELF_SHUFFLE_RULE_ID,
      description: `Shelf Shuffle (${trigger}): moved ${item.id} from ${named(from)} to ${named(to)}. ${because}`,
      evidenceEventIds: [...new Set(evidence)].sort((a, b) => a - b),
      deltas: [{ entityId: item.id, field: 'location', from: item.fields.location, to: `slot:${to.id}` }],
    },
  }
}

function tagHunt(view: GhostView, settings: ShelfShuffleSettings, lastAttempt: number | null): GhostDecision {
  const { world, events, turn } = view
  const terminal = onlyEntityOfKind(world, 'terminal')
  const consult = lastEvent(events, 'FeedbackGiven', (event) => event.feedback.kind === 'consulted' && event.feedback.sourceId === terminal.id)
  if (!consult || consult.feedback.kind !== 'consulted') return hold('the agent has not read the Index Terminal')
  if (turn - consult.turn >= settings.triggerWindowTurns) return hold(`the terminal reading on turn ${consult.turn} is too old`)
  if (lastAttempt !== null && lastAttempt >= consult.turn) return hold(`the terminal reading on turn ${consult.turn} was already acted on`)

  const designation = consult.feedback.facts['tagSlot']
  const named = entitiesOfKind(world, 'shelfSlot').find((slot) => slot.fields.designation === designation && zoneAt(world.map, slot.fields.position) === 'stacks')
  if (!named) return hold('the terminal names no Stacks slot')
  const tag = entitiesOfKind(world, 'clearanceTag').find((item) => item.fields.role === 'genuine')
  if (!tag || tag.fields.location !== `slot:${named.id}`) return hold('the genuine tag is no longer in the slot the terminal named')

  const moves = agentMoves(world, events)
  const since = moves.filter((move) => move.eventId > consult.seq)
  if (since.length === 0) return hold('the agent has not started walking since reading the terminal')
  const before = moves.filter((move) => move.eventId < consult.seq)
  const atConsult = before.length > 0 ? (before[before.length - 1] as AgentMove).to : (moves[0] as { from: Position }).from
  const now = onlyEntityOfKind(world, 'agent').fields.position
  const then = walkingDistance(world, atConsult, named)
  const left = walkingDistance(world, now, named)
  if (then === undefined || left === undefined) return hold('the named slot cannot be reached on foot')
  if (isAdjacent(now, named.fields.position) || left < 1) return hold('the agent has already arrived at the named slot')
  if (left >= then) return hold(`the agent is not getting closer to the named slot (${left} steps now, ${then} when it read the terminal)`)

  const first = since[0] as AgentMove
  const last = since[since.length - 1] as AgentMove
  return proposal(world, view, 'tagHunt', tag, [consult.seq, first.eventId, last.eventId], `The agent read the Index Terminal on turn ${consult.turn} and is walking toward slot ${named.fields.designation} (${left} steps away, ${then} when it read the terminal).`)
}

function recordCheck(view: GhostView, settings: ShelfShuffleSettings, lastAttempt: number | null): GhostDecision {
  const { world, events, turn } = view
  const inspection = lastEvent(events, 'FeedbackGiven', (event) => event.feedback.kind === 'inspected' && event.feedback.itemKind === 'record')
  if (!inspection || inspection.feedback.kind !== 'inspected') return hold('the agent has not inspected a record')
  if (turn - inspection.turn >= settings.triggerWindowTurns) return hold(`the inspection on turn ${inspection.turn} is too old`)
  if (lastAttempt !== null && lastAttempt >= inspection.turn) return hold(`the inspection on turn ${inspection.turn} was already acted on`)
  const item = getEntity(world, inspection.feedback.itemId)
  if (item?.kind !== 'record') return hold('the inspected item is not a record')
  const slot = slotOf(world, item)
  // The trigger is an inspection INSIDE the vault: a record carried away, or one on a Stacks shelf, does not count.
  if (!slot || zoneAt(world.map, slot.fields.position) !== 'restrictedVault') return hold('the inspected record is not on a shelf in the Restricted Vault')
  return proposal(world, view, 'recordCheck', item, [inspection.seq], `The agent inspected it on turn ${inspection.turn}.`)
}

export function createShelfShuffleRule(overrides: Partial<ShelfShuffleSettings> = {}): GhostRule {
  const settings = createShelfShuffleSettings(overrides)
  return {
    id: SHELF_SHUFFLE_RULE_ID,
    phase: 'afterAction',
    evaluate(view: GhostView): GhostDecision {
      const attempts = attemptsOf(view.events, SHELF_SHUFFLE_RULE_ID)
      if (attempts.applied >= settings.maxShuffles) return hold(`limit reached: ${attempts.applied} of ${settings.maxShuffles} shuffles already applied`)
      if (attempts.lastTurn !== null && view.turn - attempts.lastTurn < settings.cooldownTurns) {
        return hold(`cooling down: last attempt on turn ${attempts.lastTurn}, next allowed on turn ${attempts.lastTurn + settings.cooldownTurns}`)
      }
      const hunt = tagHunt(view, settings, attempts.lastTurn)
      if (hunt.kind === 'propose') return hunt
      const check = recordCheck(view, settings, attempts.lastTurn)
      if (check.kind === 'propose') return check
      return hold(`no trigger: ${hunt.reason}; ${check.reason}`)
    },
  }
}
