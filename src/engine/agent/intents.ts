// An intent is one concrete thing the agent could do next, with where to do it and what it is for.

import type { Action, LegalAction, Position } from '../types'

export type IntentClass = 'exit' | 'unlock' | 'collect' | 'verify' | 'read' | 'recover' | 'verifyFallback' | 'search' | 'explore' | 'discard'

/** Used to break ties the same way every time. */
export const INTENT_CLASS_ORDER: readonly IntentClass[] = [
  'exit', 'unlock', 'collect', 'verify', 'read', 'recover', 'verifyFallback', 'search', 'explore',
  'discard', // added in Task 13 at the end, so the order of the others is unchanged
]

/** Where the agent has to be to do the thing. */
export type Approach =
  | { readonly kind: 'adjacent'; readonly target: Position } // beside something that cannot be stood on
  | { readonly kind: 'on'; readonly target: Position } //       on a particular tile
  | { readonly kind: 'here' } //                                 anywhere (for example reading a carried item)

export interface Intent {
  /** Stable name, so the agent can recognise "the same plan as last turn". */
  readonly id: string
  readonly cls: IntentClass
  /** The public objective this serves, or "general" for exploring. */
  readonly goal: string
  /** Plain-English reason, for debugging and tests. */
  readonly reason: string
  readonly approach: Approach
  /** What to do once in place. Absent for pure movement. */
  readonly act?: Action
  /** A source pointed at this target. */
  readonly hinted?: boolean
}

/** Would the engine accept this action right now, according to the list it gave the agent? */
export function isLegal(action: Action, legal: readonly LegalAction[]): boolean {
  switch (action.kind) {
    case 'move':
      return legal.some((entry) => entry.kind === 'move' && entry.direction === action.direction)
    case 'pickUp':
      return legal.some((entry) => entry.kind === 'pickUp' && entry.targetId === action.targetId)
    case 'drop':
      return legal.some((entry) => entry.kind === 'drop' && entry.itemId === action.itemId && entry.slotId === action.slotId)
    case 'consult':
      return legal.some((entry) => entry.kind === 'consult' && entry.sourceId === action.sourceId)
    case 'inspect':
      return legal.some((entry) => entry.kind === 'inspect' && entry.recordId === action.recordId)
    case 'use':
      return legal.some((entry) => entry.kind === 'use' && entry.objectId === action.objectId)
    case 'enterCode':
      // The list only says "you may try the keypad here"; the digits are the agent's own choice.
      return legal.some((entry) => entry.kind === 'enterCode' && entry.objectId === action.objectId)
    case 'shelter':
    case 'wait':
      return legal.some((entry) => entry.kind === action.kind)
  }
}
