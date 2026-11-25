import { describe, expect, it } from 'vitest'
import { NULL_ARCHIVE_MISSION } from '../missions/nullArchiveRules'
import type { Position } from '../types'
import type { AgentTurnInput } from './agentInterface'
import { buildBeliefs } from './beliefs'
import { activeGoal, waitingOnAnUnseenSource } from './goals'
import { createMemory } from './memory'
import type { AgentMemory, RememberedClaim, RememberedEntity } from './memory'
import { decide } from './policy'
import { weightsFor } from './personalities'

// Unit tests of the rule added in the Task 12 cleanup (goals.ts, policy.ts): when the active goal still lacks
// information and every source the agent has found has already been read, the answer must be somewhere it has
// not seen, so exploring comes before looking again at places it has seen. Built from hand-made memories:
// nothing here touches a world.

const HERE: Position = { x: 5, y: 5 }

function input(): AgentTurnInput {
  return {
    clock: { turn: 50, maxTurns: 300 },
    observation: { agentPosition: HERE, visibleTiles: [], visibleEntities: [], inventory: [] },
    lastResult: null,
    legalActions: [{ kind: 'move', direction: 'north' }, { kind: 'move', direction: 'south' }, { kind: 'move', direction: 'east' }, { kind: 'move', direction: 'west' }, { kind: 'shelter' }, { kind: 'wait' }],
    objectives: NULL_ARCHIVE_MISSION.objectives,
  }
}
const entity = (id: string, kind: string, position: Position, seenTurn = 10): RememberedEntity => ({ id, kind, position, facts: {}, firstSeenTurn: seenTurn, lastSeenTurn: seenTurn, status: 'present' })
const claim = (sourceId: string, key: string, value: string, turn = 10): [string, RememberedClaim] => [`${sourceId}/${key}`, { sourceId, key, value, turn }]

/**
 * A small remembered map: a 7x7 room of floor (x 2-8, y 2-8) walled all round, seen on turn 10, with one
 * gap in the east wall at (9,5) leading to a single floor tile (10,5) whose east side has never been seen
 * (so there is unexplored space to go to). A surprise was noticed on turn 40 at (2,2), so every wall seen
 * on turn 10 is a "look again" candidate.
 */
function memory(sources: RememberedEntity[], claims: [string, RememberedClaim][]): AgentMemory {
  const tiles: { [key: string]: { terrain: string; seenTurn: number } } = {}
  for (let y = 1; y <= 9; y++) {
    for (let x = 1; x <= 9; x++) {
      const edge = x === 1 || x === 9 || y === 1 || y === 9
      tiles[`${x},${y}`] = { terrain: edge ? 'wall' : 'floor', seenTurn: 10 }
    }
  }
  tiles['9,5'] = { terrain: 'floor', seenTurn: 10 }
  tiles['10,5'] = { terrain: 'floor', seenTurn: 10 }
  tiles['10,4'] = { terrain: 'wall', seenTurn: 10 }
  tiles['10,6'] = { terrain: 'wall', seenTurn: 10 }
  const base = createMemory()
  const entities: { [id: string]: RememberedEntity } = {}
  for (const source of sources) entities[source.id] = source
  return {
    ...base,
    tiles,
    entities,
    claims: Object.fromEntries(claims),
    changes: [{ turn: 40, kind: 'terrainChanged', position: { x: 2, y: 2 }, from: 'floor', to: 'wall' }],
  }
}
const notes = { rejectedTagIds: new Set<string>(), cabinetCheckedTurn: new Map<string, number>() }
const beliefsOf = (m: AgentMemory) => buildBeliefs(input(), m, notes)
const decisionOf = (m: AgentMemory) => decide(beliefsOf(m), weightsFor('neutral'), { previousIntentId: undefined, refused: new Map() })

// The terminal and the catalogue have been read; between them they gave everything but the second code half.
const READ_SOURCES = [entity('terminal', 'terminal', { x: 3, y: 1 }), entity('catalogue', 'catalogue', { x: 5, y: 1 })]
const READ_CLAIMS = [claim('terminal', 'tagHeader', 'CL2-5D'), claim('terminal', 'tagSlot', 'A1'), claim('catalogue', 'codePart1', '37'), claim('catalogue', 'recordLabel', '0417')]

describe('waitingOnAnUnseenSource', () => {
  it('is true when the goal lacks something and every source the agent has found has been read', () => {
    const b = beliefsOf(memory(READ_SOURCES, READ_CLAIMS))
    expect(activeGoal(b)?.id).toBe('unlockVault')
    expect(activeGoal(b)?.missingInformation?.(b)).toEqual(['codePart2'])
    expect(waitingOnAnUnseenSource(b, activeGoal(b))).toBe(true)
  })
  it('is false when a source the agent knows of has NOT been read yet (it may be the one with the answer)', () => {
    const b = beliefsOf(memory([...READ_SOURCES, entity('ledger', 'ledger', { x: 8, y: 1 })], READ_CLAIMS))
    expect(waitingOnAnUnseenSource(b, activeGoal(b))).toBe(false)
  })
  it('is false when the goal lacks nothing', () => {
    const b = beliefsOf(memory(READ_SOURCES, [...READ_CLAIMS, claim('ledger', 'codePart2', '09')]))
    expect(activeGoal(b)?.missingInformation?.(b)).toEqual([])
    expect(waitingOnAnUnseenSource(b, activeGoal(b))).toBe(false)
  })
  it('is false with no goal', () => {
    expect(waitingOnAnUnseenSource(beliefsOf(memory(READ_SOURCES, READ_CLAIMS)), undefined)).toBe(false)
  })
})

describe('what the agent does about it', () => {
  it('waiting on an unseen source after a surprise: it explores, and "look again" is not even offered', () => {
    const decision = decisionOf(memory(READ_SOURCES, READ_CLAIMS))
    expect(decision.intent?.cls).toBe('explore')
    expect(decision.considered.some((c) => c.intent.cls === 'search')).toBe(false)
  })
  it('with a known but unread source it cannot reach, "look again" is still offered after a surprise (the way may have opened)', () => {
    // The ledger is remembered behind the north wall, with no remembered way to it.
    const decision = decisionOf(memory([...READ_SOURCES, entity('ledger', 'ledger', { x: 5, y: 0 })], READ_CLAIMS))
    expect(decision.considered.some((c) => c.intent.cls === 'search')).toBe(true)
  })
  it('once nothing is missing, after a surprise, "look again" is offered as before', () => {
    const decision = decisionOf(memory(READ_SOURCES, [...READ_CLAIMS, claim('ledger', 'codePart2', '09')]))
    expect(decision.considered.some((c) => c.intent.cls === 'search')).toBe(true)
  })
  it('with nowhere left to explore, "look again" is offered even when waiting on an unseen source', () => {
    const m = memory(READ_SOURCES, READ_CLAIMS)
    const closed = { ...m, tiles: { ...m.tiles, '9,5': { terrain: 'wall', seenTurn: 10 } } } // the only gap is closed
    const b = beliefsOf(closed)
    expect(waitingOnAnUnseenSource(b, activeGoal(b))).toBe(true)
    const decision = decide(b, weightsFor('neutral'), { previousIntentId: undefined, refused: new Map() })
    expect(decision.considered.some((c) => c.intent.cls === 'explore')).toBe(false)
    expect(decision.considered.some((c) => c.intent.cls === 'search')).toBe(true)
  })
  it('the same memory always gives the same decision', () => {
    const m = memory(READ_SOURCES, READ_CLAIMS)
    expect(decisionOf(m)).toEqual(decisionOf(m))
  })
})

describe('where a surprise is placed (beliefs.ts, Task 12)', () => {
  // A change noticed on an item the agent is CARRYING says nothing about any place: the item's remembered position
  // is the agent's own, and it moves every step. Only changes on things lying somewhere name a place.
  const withChange = (status: 'held' | 'present'): AgentMemory => {
    const m = memory(READ_SOURCES, READ_CLAIMS)
    const item = { ...entity('tag-1', 'clearanceTag', { x: 6, y: 6 }), status, facts: { label: 'NEW' } }
    return { ...m, entities: { ...m.entities, [item.id]: item }, changes: [{ turn: 45, kind: 'factChanged', entityId: 'tag-1', key: 'label', from: 'OLD', to: 'NEW' }] }
  }
  it('a label change on a carried item is a surprise (it happened) but names no place', () => {
    const b = beliefsOf(withChange('held'))
    expect(b.surpriseTurn).toBe(45)
    expect(b.surpriseSites).toEqual([])
  })
  it('the same change on an item lying on a shelf names where it lies', () => {
    expect(beliefsOf(withChange('present')).surpriseSites).toEqual([{ x: 6, y: 6 }])
  })
})
