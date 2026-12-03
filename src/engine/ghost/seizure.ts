// R5, the Seizure: the Redactor takes a key item out of the agent's hands and puts it in Lost Property.
//
// KEY ITEMS: the genuine clearance tag and the real Record 0417. Decoy tags and decoy or filler records
// are never seized. (The same definition R3 uses: see `keyItemsCarried`.)
//
// WHAT HAPPENS: the item's `location` goes from "held" to "lostProperty", the cabinet in the Lost
// Property room. Nothing else about it changes: its id, role (genuine or not), header and label are untouched.
// Because the inventory is read from the item's location, it is no longer in the agent's hands.
// The agent is never told. It finds out the ordinary way: the item is gone from its inventory and, if
// it looks in the cabinet, there it is.
//
// TWO TRIGGERS, both read from the event log (what the agent DID), never from the agent's memory:
//
//   A. SHELTERING. The agent's last `shelterTurns` (5) chosen actions are all `shelter`, this turn's
//      included. Shelter actions in a row are counted turn by turn; ANY other action (a move, a wait, a
//      pickup, even one the engine refused) ends the run of shelters and the count starts again from
//      zero. The item taken is a key item the agent is holding right now; if it holds both, the seeded
//      generator picks one. No key item in hand: nothing to take.
//
//   B. HOLDING TOO LONG. A HOLDING PERIOD of an item starts on the turn of the StateChanged event in
//      which its location became "held" (the pickup) and ends in the event in which it stopped being
//      "held" (a drop, or a seizure). Its length at the end of turn T is T minus the pickup turn: the
//      pickup turn itself is not counted, and nothing from before the pickup is. So an item picked up on
//      turn 40 first reaches 90 on turn 130. Dropping the item ends the period; picking it up again starts
//      a NEW one at zero. An item that is held in the world but whose pickup is not in the log has no
//      known start and is not counted. If two items qualify, the one held longest is taken (ties: by id).
//
// IT HOLDS (and says why) if: it has applied `maxSeizures` seizures; the last attempt (applied or
// refused) was less than `cooldownTurns` ago; the agent is standing on the stairwell exit (the referee
// decides the mission this turn, and a seizure must not undo a win that has already happened); or
// neither trigger holds. If both triggers hold, A is used. The Solvability Guard has the final say, as
// for every proposal: for example it refuses to take the tag from an agent shut inside the locked vault.
//
// The runner counts a seizure toward the run's failure threshold only when R5's proposal is APPLIED.
import { getEntity, onlyEntityOfKind, terrainAt } from '../world'
import type { EventId, GameEvent } from '../types'
import { keyItemsCarried } from './corridorHistory'
import type { KeyItem } from './corridorHistory'
import { createSeizureSettings } from './ghostConfig'
import type { SeizureSettings } from './ghostConfig'
import { attemptsOf, ghostRng } from './ghostSupport'
import type { GhostDecision, GhostRule, GhostView } from './ghostTypes'

/** The rule ID of the Seizure. (The run controller counts proposals with this ID; a test keeps the two equal.) */
export const ITEM_SEIZURE_RULE_ID = 'R5'

export type SeizureTrigger = 'sheltering' | 'holdingTooLong'

const hold = (reason: string): GhostDecision => ({ kind: 'hold', reason })

/** How many of the agent's most recent chosen actions in a row are `shelter`, and the events that show it (newest last). */
export function shelterRun(events: readonly GameEvent[], turn: number): { readonly length: number; readonly eventIds: readonly EventId[] } {
  const ids: EventId[] = []
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i] as GameEvent
    if (event.type !== 'ActionChosen') continue
    // The newest choice must be this turn's. If it is not, the agent has not just sheltered.
    if (ids.length === 0 && event.turn !== turn) break
    if ((event.action as { readonly kind?: unknown }).kind !== 'shelter') break
    ids.push(event.seq)
  }
  return { length: ids.length, eventIds: ids.reverse() }
}

/** When the item's CURRENT holding period began, from the log: the turn and the event of its pickup. Undefined if it is not known. */
export function holdingStart(events: readonly GameEvent[], itemId: string): { readonly turn: number; readonly eventId: EventId } | undefined {
  let start: { turn: number; eventId: EventId } | undefined
  for (const event of events) {
    if (event.type !== 'StateChanged') continue
    for (const change of event.changes) {
      if (change.entityId !== itemId || change.field !== 'location') continue
      if (change.to === 'held' && change.from !== 'held') start = { turn: event.turn, eventId: event.seq }
      else if (change.from === 'held') start = undefined // dropped or taken: the period is over
    }
  }
  return start
}

function seize(view: GhostView, item: KeyItem, trigger: SeizureTrigger, because: string, evidence: readonly EventId[]): GhostDecision {
  const { world, events } = view
  const entity = getEntity(world, item.id)
  const cabinet = onlyEntityOfKind(world, 'lostProperty')
  const pickedUp = holdingStart(events, item.id)
  return {
    kind: 'propose',
    proposal: {
      ruleId: ITEM_SEIZURE_RULE_ID,
      description: `Seizure (${trigger}): took ${item.id} (${item.name}) out of the agent's hands and put it in Lost Property (${cabinet.id} at (${cabinet.fields.position.x},${cabinet.fields.position.y})). ${because}`,
      evidenceEventIds: [...new Set([...evidence, ...(pickedUp ? [pickedUp.eventId] : [])])].sort((a, b) => a - b),
      deltas: [{ entityId: item.id, field: 'location', from: (entity as { fields: { location: string } }).fields.location, to: 'lostProperty' }],
    },
  }
}

export function createSeizureRule(overrides: Partial<SeizureSettings> = {}): GhostRule {
  const settings = createSeizureSettings(overrides)
  return {
    id: ITEM_SEIZURE_RULE_ID,
    phase: 'afterAction',
    evaluate(view: GhostView): GhostDecision {
      const { world, events, turn } = view
      const attempts = attemptsOf(events, ITEM_SEIZURE_RULE_ID)
      if (attempts.applied >= settings.maxSeizures) return hold(`limit reached: ${attempts.applied} of ${settings.maxSeizures} seizures already applied`)
      if (attempts.lastTurn !== null && turn - attempts.lastTurn < settings.cooldownTurns) {
        return hold(`cooling down: last attempt on turn ${attempts.lastTurn}, next allowed on turn ${attempts.lastTurn + settings.cooldownTurns}`)
      }
      const carried = keyItemsCarried(world)
      if (carried.length === 0) return hold('the agent is not holding a key item')
      if (terrainAt(world, onlyEntityOfKind(world, 'agent').fields.position) === 'exit') return hold('the agent is standing on the exit, where the mission is decided this turn')

      // Trigger A: sheltering.
      const run = shelterRun(events, turn)
      if (run.length >= settings.shelterTurns) {
        const item = carried.length === 1 ? (carried[0] as KeyItem) : ghostRng(view, 'R5:item').pick(carried)
        const counted = run.eventIds.slice(-settings.shelterTurns)
        return seize(view, item, 'sheltering', `The agent had sheltered ${run.length} turns in a row (the last ${settings.shelterTurns} are events ${counted.join(', ')}).`, counted)
      }

      // Trigger B: holding too long.
      const long = carried
        .flatMap((item) => {
          const start = holdingStart(events, item.id)
          return start && turn - start.turn >= settings.holdTurns ? [{ item, start, held: turn - start.turn }] : []
        })
        .sort((a, b) => b.held - a.held || (a.item.id < b.item.id ? -1 : 1))
      if (long.length > 0) {
        const { item, start, held } = long[0] as (typeof long)[number]
        return seize(view, item, 'holdingTooLong', `The agent had held it for ${held} turns, since it picked it up on turn ${start.turn}.`, [start.eventId])
      }
      return hold(`no trigger: ${run.length} of ${settings.shelterTurns} shelters in a row; longest hold ${Math.max(0, ...carried.map((item) => { const s = holdingStart(events, item.id); return s ? turn - s.turn : 0 }))} of ${settings.holdTurns} turns`)
    },
  }
}
