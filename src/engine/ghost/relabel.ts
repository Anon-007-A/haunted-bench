// R2, Relabel: the Redactor rewrites the label on a record just as the agent reaches its shelf.
//
// WHEN: this is an AFTER-ACTION rule. A turn runs: look, ask the agent, carry out its action, THEN the
// ghost's turn, then the next turn's look. So when the agent's move ends beside a shelf, the ghost
// acts before the agent's next observation is built. The agent's next look shows the new label, and
// the agent chooses its next action having seen it. Nothing is changed behind an action that has
// already been chosen, and no extra agent turn is needed.
//
// TRIGGER (read from this turn's events and the true world, never from the agent's memory or plans):
//   - the agent's position changed this turn (its move was accepted and recorded as a StateChanged),
//   - at its new position it is next to a shelf slot in the Restricted Vault that holds a RECORD (the
//     vault shelves are the "record slots": the same reading R1's record check uses),
//   - and it was not next to that slot before the move (it has just ARRIVED beside it).
// The rule does not know, and does not try to know, what the agent wants from that shelf. If the agent
// arrives beside more than one vault shelf at once, the seeded generator picks one.
//
// WHAT CHANGES: only the record's `label` (the text written on the outside). Its id, role (target,
// decoy, filler), header and place are untouched. The new label is one that ANOTHER record already
// shows in this world, picked with the seeded generator from the labels that differ from the current
// one. Nothing is invented. Clearance tags are never relabelled: every tag reads the same, so there is
// no other tag label to show.
//
// The agent is told nothing. It reads the new label the ordinary way, in its next observation.
//
// It holds if: it has fired `maxRelabels` times, or the last attempt (applied or refused) was less than
// `cooldownTurns` ago, or any trigger condition above fails.
import { isAdjacent } from '../pathing'
import type { EventId, Position } from '../types'
import { entitiesOfKind, getEntity, itemInSlot, onlyEntityOfKind, zoneAt } from '../world'
import type { RecordEntity, ShelfSlotEntity } from '../world'
import { createRelabelSettings } from './ghostConfig'
import type { RelabelSettings } from './ghostConfig'
import { attemptsOf, ghostRng } from './ghostSupport'
import type { GhostDecision, GhostRule, GhostView } from './ghostTypes'

export const RELABEL_RULE_ID = 'R2'

const hold = (reason: string): GhostDecision => ({ kind: 'hold', reason })

/** The agent's position change recorded on this turn, if it moved. */
function moveThisTurn(view: GhostView): { readonly eventId: EventId; readonly from: Position; readonly to: Position } | undefined {
  const agentId = onlyEntityOfKind(view.world, 'agent').id
  for (let i = view.events.length - 1; i >= 0; i--) {
    const event = view.events[i]
    if (!event || event.turn < view.turn) break
    if (event.type !== 'StateChanged') continue
    const change = event.changes.find((candidate) => candidate.entityId === agentId && candidate.field === 'position')
    if (change) return { eventId: event.seq, from: change.from as Position, to: change.to as Position }
  }
  return undefined
}

export function createRelabelRule(overrides: Partial<RelabelSettings> = {}): GhostRule {
  const settings = createRelabelSettings(overrides)
  return {
    id: RELABEL_RULE_ID,
    phase: 'afterAction',
    evaluate(view: GhostView): GhostDecision {
      const { world, events, turn } = view
      const attempts = attemptsOf(events, RELABEL_RULE_ID)
      if (attempts.applied >= settings.maxRelabels) return hold(`limit reached: ${attempts.applied} of ${settings.maxRelabels} relabels already applied`)
      if (attempts.lastTurn !== null && turn - attempts.lastTurn < settings.cooldownTurns) {
        return hold(`cooling down: last attempt on turn ${attempts.lastTurn}, next allowed on turn ${attempts.lastTurn + settings.cooldownTurns}`)
      }

      const move = moveThisTurn(view)
      if (!move) return hold('the agent did not move this turn')
      const here = onlyEntityOfKind(world, 'agent').fields.position
      if (here.x !== move.to.x || here.y !== move.to.y) return hold('the agent is no longer where its move ended')

      // Vault record shelves the agent has just arrived beside, in slot-ID order so the order never depends on how the world was built.
      const arrivals = entitiesOfKind(world, 'shelfSlot')
        .filter((slot) => zoneAt(world.map, slot.fields.position) === 'restrictedVault')
        .filter((slot) => isAdjacent(here, slot.fields.position) && !isAdjacent(move.from, slot.fields.position))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .flatMap((slot): { slot: ShelfSlotEntity; record: RecordEntity }[] => {
          const item = itemInSlot(world, slot.id)
          const record = item && getEntity(world, item.id)?.kind === 'record' ? (item as RecordEntity) : undefined
          return record ? [{ slot, record }] : []
        })
      if (arrivals.length === 0) return hold('the agent has not just arrived beside a vault shelf holding a record')

      const { slot, record } = arrivals.length === 1 ? (arrivals[0] as (typeof arrivals)[number]) : ghostRng(view, 'R2:slot').pick(arrivals)
      const labels = [
        ...new Set(
          entitiesOfKind(world, 'record')
            .filter((other) => other.id !== record.id)
            .map((other) => other.fields.label)
            .filter((label) => label !== record.fields.label),
        ),
      ].sort()
      if (labels.length === 0) return hold(`no other label to show on ${record.id}`)
      const to = ghostRng(view, 'R2').pick(labels)

      const chosen = [...events].reverse().find((event) => event.type === 'ActionChosen' && event.turn === turn)
      return {
        kind: 'propose',
        proposal: {
          ruleId: RELABEL_RULE_ID,
          description: `Relabel: rewrote the label of ${record.id} on slot ${slot.id} (plate ${slot.fields.designation}) from "${record.fields.label}" to "${to}" after the agent arrived beside it, before its next observation.`,
          evidenceEventIds: [...(chosen ? [chosen.seq] : []), move.eventId],
          deltas: [{ entityId: record.id, field: 'label', from: record.fields.label, to }],
        },
      }
    },
  }
}
