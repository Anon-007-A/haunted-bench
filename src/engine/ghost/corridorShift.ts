// R3, the Corridor Shift: the corridor between the Stacks and the Records Hall closes one route and
// opens the other (layout A <-> layout B).
//
// WHEN IT CAN FIRE (all of these must hold, checked in this order; the first that fails is the reason
// the rule holds):
//   1. It has fired fewer than `maxShifts` times in this run (only applied shifts count).
//   2. At least `cooldownTurns` turns have passed since the last attempt (applied OR refused).
//   3. The agent has just finished using the corridor: it stepped off a corridor tile THIS turn.
//      So the rule never acts while the agent is on a corridor tile, and never shuts a route behind
//      an agent that is standing in it.
//   4. The agent is not standing on a corridor tile in the true world (a second safety check).
//   5. At least one trigger holds:
//        "recentUses"       the agent has entered the corridor `usesRequired` or more times in the
//                           last `windowTurns` turns (this turn included)
//        "carryingKeyItem"  the trip that has just ended crossed from one zone to another while the
//                           agent carries a key item (the genuine tag or the real Record 0417)
//   6. The layout it would switch to still joins the Stacks to the Records Hall.
// The solvability guard then has the final say; the rule does not check solvability itself.
import { applyDeltas, corridorLayout, onlyEntityOfKind, terrainAt, worldGrid, zoneAt } from '../world'
import type { CorridorLayoutId, WorldState } from '../world'
import { reachableTiles } from '../pathing'
import type { EventId } from '../types'
import { createCorridorShiftSettings } from './ghostConfig'
import type { CorridorShiftSettings } from './ghostConfig'
import { isOnCorridor, keyItemsCarried, lastPickUpEvent, readCorridorHistory } from './corridorHistory'
import type { GhostDecision, GhostRule, GhostView } from './ghostTypes'

export const CORRIDOR_SHIFT_RULE_ID = 'R3'

export type CorridorShiftTrigger = 'recentUses' | 'carryingKeyItem'

const otherLayout = (layout: CorridorLayoutId): CorridorLayoutId => (layout === 'A' ? 'B' : 'A')
const hold = (reason: string): GhostDecision => ({ kind: 'hold', reason })

/** Does this layout still join the Stacks to the Records Hall? (Looks at the map only; no changes are made.) */
export function layoutJoinsStacksToRecordsHall(world: WorldState, layout: CorridorLayoutId): boolean {
  const current = corridorLayout(world)
  const candidate =
    current === layout
      ? world
      : applyDeltas(world, [{ entityId: onlyEntityOfKind(world, 'corridor').id, field: 'layout', from: current, to: layout }])
  let start: { x: number; y: number } | undefined
  for (let y = 0; y < candidate.map.height && !start; y++) {
    for (let x = 0; x < candidate.map.width && !start; x++) {
      const here = { x, y }
      if (zoneAt(candidate.map, here) === 'stacks' && terrainAt(candidate, here) === 'floor') start = here
    }
  }
  if (!start) return false
  return reachableTiles(worldGrid(candidate), start).some((tile) => zoneAt(candidate.map, tile) === 'recordsHall')
}

/** The turns of the last attempts (applied or refused) of this rule, read from the log. */
function attemptsOf(view: GhostView): { readonly lastTurn: number | null; readonly applied: number } {
  let lastTurn: number | null = null
  let applied = 0
  for (const event of view.events) {
    if (event.type === 'GhostIntervention' && event.ruleId === CORRIDOR_SHIFT_RULE_ID) {
      applied += 1
      lastTurn = event.turn
    } else if (event.type === 'InterventionSuppressed' && event.ruleId === CORRIDOR_SHIFT_RULE_ID) {
      lastTurn = event.turn
    }
  }
  return { lastTurn, applied }
}

export function createCorridorShiftRule(overrides: Partial<CorridorShiftSettings> = {}): GhostRule {
  const settings = createCorridorShiftSettings(overrides)
  return {
    id: CORRIDOR_SHIFT_RULE_ID,
    evaluate(view: GhostView): GhostDecision {
      const { world, turn, events } = view
      const attempts = attemptsOf(view)
      if (attempts.applied >= settings.maxShifts) return hold(`limit reached: ${attempts.applied} of ${settings.maxShifts} shifts already applied`)
      if (attempts.lastTurn !== null && turn - attempts.lastTurn < settings.cooldownTurns) {
        return hold(`cooling down: last attempt on turn ${attempts.lastTurn}, next allowed on turn ${attempts.lastTurn + settings.cooldownTurns}`)
      }

      const history = readCorridorHistory(world, events)
      const exit = history.exits.find((candidate) => candidate.turn === turn)
      if (!exit) return hold('the agent has not just finished using the corridor')
      if (isOnCorridor(world, onlyEntityOfKind(world, 'agent').fields.position)) return hold('the agent is standing on a corridor tile')

      const windowStart = turn - settings.windowTurns + 1
      const recent = history.entries.filter((entry) => entry.turn >= windowStart && entry.turn <= turn)
      const carried = keyItemsCarried(world)
      const triggers: CorridorShiftTrigger[] = []
      const reasons: string[] = []
      if (recent.length >= settings.usesRequired) {
        triggers.push('recentUses')
        reasons.push(`${recent.length} corridor uses in the last ${settings.windowTurns} turns (on turns ${recent.map((entry) => entry.turn).join(', ')})`)
      }
      if (exit.crossed && carried.length > 0) {
        triggers.push('carryingKeyItem')
        reasons.push(`crossed into the ${exit.toZone ?? 'outside'} zone on turn ${exit.turn} carrying ${carried.map((item) => item.name).join(' and ')}`)
      }
      if (triggers.length === 0) {
        return hold(`no trigger: ${recent.length} of ${settings.usesRequired} recent uses, ${exit.crossed ? 'crossing without a key item' : 'no crossing'}`)
      }

      const from = corridorLayout(world)
      const to = otherLayout(from)
      if (!layoutJoinsStacksToRecordsHall(world, to)) return hold(`layout ${to} would not join the Stacks to the Records Hall`)

      const evidence = new Set<EventId>(recent.map((entry) => entry.eventId))
      evidence.add(exit.eventId)
      if (triggers.includes('carryingKeyItem')) {
        for (const item of carried) {
          const pickedUp = lastPickUpEvent(events, item.id)
          if (pickedUp !== undefined) evidence.add(pickedUp)
        }
      }
      return {
        kind: 'propose',
        proposal: {
          ruleId: CORRIDOR_SHIFT_RULE_ID,
          description: `Corridor Shift: layout ${from} to layout ${to}. Trigger ${triggers.join(' + ')}: ${reasons.join('; ')}.`,
          evidenceEventIds: [...evidence].sort((a, b) => a - b),
          deltas: [{ entityId: onlyEntityOfKind(world, 'corridor').id, field: 'layout', from, to }],
        },
      }
    },
  }
}
