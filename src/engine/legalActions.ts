// The list of actions the agent could do right now.
//
// It is built ONLY from the agent's own observation (things in view and things carried),
// and every entry is run through the same `checkAction` that decides real actions, so the
// list can never offer something that would be refused, or hide something that would be
// accepted.
//
// One special case: for `enterCode` the agent chooses the digits, so the list cannot
// enumerate every code. It offers `{ kind: 'enterCode', objectId }` (no code) to say "you
// may try the keypad here", and the agent adds the code itself.

import { applyAction, checkAction } from './applyAction'
import { DIRECTION_ORDER } from './pathing'
import { observe } from './observation'
import type { Action, EngineConfig, LegalAction } from './types'
import type { WorldState } from './world'

export type { LegalAction }

/** A code used only to ask "could a code be entered here?". It is never entered for real. */
const PROBE_CODE = '0000'

export function legalActions(world: WorldState, config: EngineConfig): LegalAction[] {
  const observation = observe(world, config)
  const legal: LegalAction[] = []
  const allowed = (action: Action) => checkAction(world, action, config) === null

  for (const direction of DIRECTION_ORDER) {
    const action: Action = { kind: 'move', direction }
    if (allowed(action)) legal.push(action)
  }

  const items = observation.visibleEntities.filter((entity) => entity.kind === 'record' || entity.kind === 'clearanceTag')
  const slots = observation.visibleEntities.filter((entity) => entity.kind === 'shelfSlot')
  const sources = observation.visibleEntities.filter((entity) => entity.kind === 'terminal' || entity.kind === 'catalogue' || entity.kind === 'ledger')
  const doors = observation.visibleEntities.filter((entity) => entity.kind === 'vaultDoor')

  for (const item of items) {
    const action: Action = { kind: 'pickUp', targetId: item.id }
    if (allowed(action)) legal.push(action)
  }
  for (const carried of observation.inventory) {
    for (const slot of slots) {
      const action: Action = { kind: 'drop', itemId: carried.id, slotId: slot.id }
      if (allowed(action)) legal.push(action)
    }
  }
  for (const source of sources) {
    const action: Action = { kind: 'consult', sourceId: source.id }
    if (allowed(action)) legal.push(action)
  }
  for (const target of [...observation.inventory, ...items]) {
    const action: Action = { kind: 'inspect', recordId: target.id }
    if (allowed(action)) legal.push(action)
  }
  for (const door of doors) {
    const use: Action = { kind: 'use', objectId: door.id }
    if (allowed(use)) legal.push(use)
    if (allowed({ kind: 'enterCode', objectId: door.id, code: PROBE_CODE })) legal.push({ kind: 'enterCode', objectId: door.id })
  }

  legal.push({ kind: 'shelter' }, { kind: 'wait' })
  return legal
}

/** Convenience for tests and tools: does this action get accepted? */
export function wouldAccept(world: WorldState, action: Action, config: EngineConfig): boolean {
  return applyAction(world, action, config).accepted
}
