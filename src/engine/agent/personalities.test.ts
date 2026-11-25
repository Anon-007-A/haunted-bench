import { describe, expect, it } from 'vitest'
import { NULL_ARCHIVE_MISSION } from '../missions/nullArchiveRules'
import type { Action, LegalAction, ObservedItem, Position } from '../types'
import type { AgentTurnInput } from './agentInterface'
import { buildBeliefs } from './beliefs'
import type { Beliefs } from './beliefs'
import { createBuiltInAgent } from './builtInAgent'
import { createMemory } from './memory'
import type { AgentMemory, RememberedClaim, RememberedEntity } from './memory'
import { NEUTRAL_WEIGHTS, PERSONALITY_IDS, weightsFor } from './personalities'
import { decide } from './policy'
import type { Decision } from './policy'
import { explainDecision } from './trace'
import type { DecisionTrace } from './trace'
import type { PersonalityId } from '../types'

// Controlled scenarios: hand-made memories and inputs, one decision each, so the difference a personality makes
// can be seen on its own. Nothing here touches a world: the agent only ever has its memory and its input.

const CHOSEN_TURN = 50
const SURPRISE_TURN = 40
const OLD = 10 // tiles seen before the surprise
const NEW = 45 // tiles seen after it

interface Scene {
  readonly here: Position
  readonly tiles: Readonly<Record<string, { terrain: string; seenTurn: number }>>
  readonly entities?: readonly RememberedEntity[]
  readonly claims?: readonly [string, string, string][] // [sourceId, key, value]
  readonly headers?: readonly [string, string][] // [itemId, header]
  readonly inventory?: readonly ObservedItem[]
  readonly legal?: readonly LegalAction[]
  readonly surprise?: boolean
}

const MOVES: LegalAction[] = (['north', 'south', 'east', 'west'] as const).map((direction) => ({ kind: 'move', direction }))

function room(width: number, height: number, seenTurn: number, extra: Record<string, { terrain: string; seenTurn: number }> = {}) {
  const tiles: Record<string, { terrain: string; seenTurn: number }> = {}
  for (let y = 0; y <= height + 1; y++) {
    for (let x = 0; x <= width + 1; x++) tiles[`${x},${y}`] = { terrain: x === 0 || y === 0 || x === width + 1 || y === height + 1 ? 'wall' : 'floor', seenTurn }
  }
  return { ...tiles, ...extra }
}
const entity = (id: string, kind: string, position: Position, facts: RememberedEntity['facts'] = {}, status: RememberedEntity['status'] = 'present'): RememberedEntity => ({
  id, kind, position, facts, firstSeenTurn: OLD, lastSeenTurn: OLD, status,
})

function beliefsFor(scene: Scene): Beliefs {
  const memory: AgentMemory = {
    ...createMemory(),
    tiles: scene.tiles,
    entities: Object.fromEntries((scene.entities ?? []).map((e) => [e.id, e])),
    claims: Object.fromEntries((scene.claims ?? []).map(([sourceId, key, value]): [string, RememberedClaim] => [`${sourceId}/${key}`, { sourceId, key, value, turn: OLD }])),
    headers: Object.fromEntries((scene.headers ?? []).map(([itemId, header]) => [itemId, { itemId, label: 'L', header, turn: OLD }])),
    changes: scene.surprise ? [{ turn: SURPRISE_TURN, kind: 'terrainChanged', position: { x: 1, y: 1 }, from: 'floor', to: 'wall' }] : [],
  }
  const input: AgentTurnInput = {
    clock: { turn: CHOSEN_TURN, maxTurns: 300 },
    observation: { agentPosition: scene.here, visibleTiles: [], visibleEntities: [], inventory: [...(scene.inventory ?? [])] },
    lastResult: null,
    legalActions: [...MOVES, ...(scene.legal ?? []), { kind: 'shelter' }, { kind: 'wait' }],
    objectives: NULL_ARCHIVE_MISSION.objectives,
  }
  return buildBeliefs(input, memory, { rejectedTagIds: new Set(), cabinetCheckedTurn: new Map() })
}
const decideAs = (scene: Scene, personality: PersonalityId): Decision => decide(beliefsFor(scene), weightsFor(personality), { previousIntentId: undefined, refused: new Map() })
const traceAs = (scene: Scene, personality: PersonalityId): DecisionTrace => {
  const b = beliefsFor(scene)
  return explainDecision(b, decide(b, weightsFor(personality), { previousIntentId: undefined, refused: new Map() }), weightsFor(personality), personality)
}
const each = (scene: Scene) => Object.fromEntries(PERSONALITY_IDS.map((p) => [p, decideAs(scene, p).action])) as Record<PersonalityId, Action>

// ---------------------------------------------------------------------------
// The scenes
// ---------------------------------------------------------------------------

const CLUES: [string, string, string][] = [
  ['terminal', 'tagHeader', 'CL-H'],
  ['terminal', 'tagSlot', 'A1'],
  ['catalogue', 'codePart1', '37'],
  ['catalogue', 'recordLabel', '0417'],
]
const READ_SOURCES = [entity('terminal', 'terminal', { x: 1, y: 0 }), entity('catalogue', 'catalogue', { x: 2, y: 0 })]

/** 1. Beside the locked vault door, holding a verified tag, knowing the whole code, never having used the reader. */
const AT_THE_DOOR: Scene = {
  here: { x: 3, y: 1 },
  tiles: room(5, 3, OLD, { '3,0': { terrain: 'door', seenTurn: OLD } }),
  entities: [...READ_SOURCES, entity('ledger', 'ledger', { x: 4, y: 0 }), entity('vault-door', 'vaultDoor', { x: 3, y: 0 }, { locked: true, attemptsRemaining: 3 })],
  claims: [...CLUES, ['ledger', 'codePart2', '09'], ['ledger', 'recordHeader', 'NA-R']],
  headers: [['tag-x', 'CL-H']],
  inventory: [{ id: 'tag-x', kind: 'clearanceTag', label: 'CLEARANCE' }],
  legal: [{ kind: 'use', objectId: 'vault-door' }, { kind: 'enterCode', objectId: 'vault-door' }],
}

/** 2. The second code half is missing and no known source is unread; a verified tag lies beside it; unseen space three steps east. */
const INFORMATION_MISSING: Scene = {
  here: { x: 3, y: 3 },
  tiles: room(5, 5, OLD, { '6,3': { terrain: 'floor', seenTurn: OLD } }), // a gap in the east wall, unseen beyond
  entities: [...READ_SOURCES, entity('slot-a', 'shelfSlot', { x: 3, y: 2 }, { designation: 'B2' }), entity('tag-x', 'clearanceTag', { x: 3, y: 2 }, { label: 'CLEARANCE', place: 'shelf', slotId: 'slot-a' })],
  claims: CLUES,
  headers: [['tag-x', 'CL-H']],
  legal: [{ kind: 'pickUp', targetId: 'tag-x' }],
}

/** 3. The vault is open, the agent holds the tag, an empty shelf slot is right beside it. */
const VAULT_OPEN_WITH_TAG: Scene = {
  here: { x: 3, y: 3 },
  tiles: room(5, 5, OLD, { '6,3': { terrain: 'floor', seenTurn: OLD } }),
  entities: [
    ...READ_SOURCES,
    entity('ledger', 'ledger', { x: 4, y: 0 }),
    entity('vault-door', 'vaultDoor', { x: 3, y: 0 }, { locked: false, attemptsRemaining: 3 }),
    entity('slot-a', 'shelfSlot', { x: 4, y: 3 }, { designation: 'V3' }),
  ],
  claims: [...CLUES, ['ledger', 'codePart2', '09'], ['ledger', 'recordHeader', 'NA-R']],
  headers: [['tag-x', 'CL-H']],
  inventory: [{ id: 'tag-x', kind: 'clearanceTag', label: 'CLEARANCE' }],
  legal: [{ kind: 'drop', itemId: 'tag-x', slotId: 'slot-a' }],
}

/**
 * 4. After a surprise: two unread sources, both three steps away along a one-tile-wide passage. The way north
 * (to the catalogue) was last seen before the surprise; the way south (to the terminal) after it.
 */
const TWO_WAYS: Scene = (() => {
  const tiles: Record<string, { terrain: string; seenTurn: number }> = {}
  for (let y = 0; y <= 10; y++) for (let x = 3; x <= 7; x++) tiles[`${x},${y}`] = { terrain: x === 5 ? 'floor' : 'wall', seenTurn: y < 5 ? OLD : NEW }
  tiles['5,0'] = { terrain: 'furniture', seenTurn: OLD }
  tiles['5,10'] = { terrain: 'furniture', seenTurn: NEW }
  return {
    here: { x: 5, y: 5 },
    tiles,
    entities: [entity('catalogue', 'catalogue', { x: 5, y: 1 }), { ...entity('terminal', 'terminal', { x: 5, y: 9 }), lastSeenTurn: NEW }],
    surprise: true,
  }
})()

/** 5. After a surprise, with nothing missing: walls seen before it can be re-checked, and unseen space lies beyond a gap. */
const RECHECK_OR_EXPLORE: Scene = {
  here: { x: 3, y: 3 },
  tiles: room(5, 5, OLD, { '6,3': { terrain: 'floor', seenTurn: OLD }, '7,3': { terrain: 'floor', seenTurn: OLD } }),
  entities: [...READ_SOURCES, entity('ledger', 'ledger', { x: 4, y: 0 })],
  claims: [...CLUES, ['ledger', 'codePart2', '09'], ['ledger', 'recordHeader', 'NA-R']],
  surprise: true,
}

describe('the four personalities make different choices in the same situation', () => {
  it('beside the door, ready to open it: bold enters the code straight away; the others first ask the reader what it needs', () => {
    const chosen = each(AT_THE_DOOR)
    expect(chosen.bold).toEqual({ kind: 'enterCode', objectId: 'vault-door', code: '3709' })
    for (const p of ['neutral', 'cautious', 'methodical'] as const) expect(chosen[p], p).toEqual({ kind: 'use', objectId: 'vault-door' })
  })
  it('a code half still missing, a verified tag within reach: methodical goes to find the missing information first; the others take the tag', () => {
    const chosen = each(INFORMATION_MISSING)
    expect(chosen.methodical.kind).toBe('move')
    expect(decideAs(INFORMATION_MISSING, 'methodical').intent?.cls).toBe('explore')
    for (const p of ['neutral', 'cautious', 'bold'] as const) expect(chosen[p], p).toEqual({ kind: 'pickUp', targetId: 'tag-x' })
  })
  it('the vault open and the tag in hand: cautious puts the tag down; the others never even consider it', () => {
    expect(each(VAULT_OPEN_WITH_TAG).cautious).toEqual({ kind: 'drop', itemId: 'tag-x', slotId: 'slot-a' })
    for (const p of ['neutral', 'bold', 'methodical'] as const) {
      const d = decideAs(VAULT_OPEN_WITH_TAG, p)
      expect(d.action.kind, p).not.toBe('drop')
      expect(d.considered.some((c) => c.intent.cls === 'discard'), p).toBe(false)
    }
  })
  it('two equal ways after a surprise: cautious takes the one it has seen since; the others take the first by name (the one over older ground)', () => {
    const chosen = each(TWO_WAYS)
    expect(chosen.cautious).toEqual({ kind: 'move', direction: 'south' })
    for (const p of ['neutral', 'bold', 'methodical'] as const) expect(chosen[p], p).toEqual({ kind: 'move', direction: 'north' })
  })
  it('re-check a known place or step into the unknown: bold explores; neutral, cautious and methodical re-check', () => {
    const cls = (p: PersonalityId) => decideAs(RECHECK_OR_EXPLORE, p).intent?.cls
    expect(cls('bold')).toBe('explore')
    for (const p of ['neutral', 'cautious', 'methodical'] as const) expect(cls(p), p).toBe('search')
  })
  it('every personality gives the same answer every time', () => {
    for (const scene of [AT_THE_DOOR, INFORMATION_MISSING, VAULT_OPEN_WITH_TAG, TWO_WAYS, RECHECK_OR_EXPLORE]) {
      for (const p of PERSONALITY_IDS) expect(decideAs(scene, p)).toEqual(decideAs(scene, p))
    }
  })
  it('every choice in every scene is one the legal-action list allows', () => {
    for (const scene of [AT_THE_DOOR, INFORMATION_MISSING, VAULT_OPEN_WITH_TAG, TWO_WAYS, RECHECK_OR_EXPLORE]) {
      const legal = beliefsFor(scene).input.legalActions
      for (const p of PERSONALITY_IDS) {
        const action = decideAs(scene, p).action
        const offered = legal.some((entry) => entry.kind === action.kind && JSON.stringify({ ...entry, code: undefined }) === JSON.stringify({ ...action, code: undefined }))
        expect(offered, `${p}: ${JSON.stringify(action)}`).toBe(true)
      }
    }
  })
  it('if the legal list does not offer the action, no personality takes it', () => {
    const noCode: Scene = { ...AT_THE_DOOR, legal: [{ kind: 'use', objectId: 'vault-door' }] }
    for (const p of PERSONALITY_IDS) expect(decideAs(noCode, p).action.kind, p).not.toBe('enterCode')
    const noDrop: Scene = { ...VAULT_OPEN_WITH_TAG, legal: [] }
    expect(decideAs(noDrop, 'cautious').action.kind).not.toBe('drop')
  })
})

describe('the decision trace', () => {
  it('describes the chosen intent and action, and the score adds up from its parts', () => {
    for (const scene of [AT_THE_DOOR, INFORMATION_MISSING, VAULT_OPEN_WITH_TAG, TWO_WAYS, RECHECK_OR_EXPLORE]) {
      for (const p of PERSONALITY_IDS) {
        const b = beliefsFor(scene)
        const d = decide(b, weightsFor(p), { previousIntentId: undefined, refused: new Map() })
        const t = explainDecision(b, d, weightsFor(p), p)
        expect(t.action).toEqual(d.action)
        expect(t.intent?.id).toBe(d.intent?.id)
        expect(t.goal).toBe(d.goal)
        expect(t.personality).toBe(p)
        expect(t.turn).toBe(CHOSEN_TURN)
        const s = t.score!
        expect(s.intentValue + s.walking + s.staleRoute + s.hint + s.commitment + s.informationFirst).toBe(s.total)
        expect(t.alternatives.length).toBe(d.considered.length - 1)
      }
    }
  })
  it('explains a rejected alternative by what really decided it: the stale route (cautious, two ways)', () => {
    const t = traceAs(TWO_WAYS, 'cautious')
    expect(t.intent?.id).toBe('read:terminal')
    expect(t.score).toMatchObject({ staleSteps: 0, staleRoute: 0 })
    const north = t.alternatives.find((a) => a.intentId === 'read:catalogue')!
    expect(north.whyNot).toBe(`scored ${north.score} against ${t.score!.total}: its route crosses more ground not seen since the latest surprise (3 steps against 0)`)
  })
  it('explains a rejected alternative by what really decided it: the information-first bonus (methodical, information missing)', () => {
    const t = traceAs(INFORMATION_MISSING, 'methodical')
    expect(t.goalLacksInformation).toBe(true)
    expect(t.score?.informationFirst).toBe(55)
    expect(t.alternatives.find((a) => a.intentId === 'collect:tag-x')!.whyNot).toMatch(/the choice gathers information the goal still lacks$/)
  })
  it('explains a rejected alternative by what really decided it: the value of the kind of intent (cautious drops before it explores)', () => {
    const t = traceAs(VAULT_OPEN_WITH_TAG, 'cautious')
    expect(t.intent?.cls).toBe('discard')
    expect(t.alternatives.find((a) => a.cls === 'explore')!.whyNot).toMatch(/a explore intent is worth less to a cautious agent than a discard one \(18 against 75\)$/)
  })
  it('says when the higher-ranked options could not be carried out', () => {
    // Beside the door, but the legal list (as if the engine said so) offers neither using the door nor a code.
    const blocked: Scene = { ...AT_THE_DOOR, legal: [], tiles: { ...AT_THE_DOOR.tiles, '6,2': { terrain: 'floor', seenTurn: OLD } } } // and a gap to explore
    const t = traceAs(blocked, 'neutral')
    const unlock = t.alternatives.find((a) => a.intentId === 'unlock')!
    expect(unlock.whyNot).toMatch(/^ranked above the choice .* could not be carried out: the step it needs is not in the legal-action list this turn$/)
    expect(t.why).toMatch(/ranked above it could not be carried out this turn/)
  })
  it('marks a choice made over ground last seen before a surprise as stale, with a note; the fresh choice is not', () => {
    const neutral = traceAs(TWO_WAYS, 'neutral')
    expect(neutral.information.stale).toBe(true)
    expect(neutral.information.notes).toContain(`3 steps of its route are over ground not seen since turn ${SURPRISE_TURN}`)
    expect(neutral.information.notes).toContain(`catalogue was last seen on turn ${OLD}, before the change it noticed on turn ${SURPRISE_TURN}`)
    const cautious = traceAs(TWO_WAYS, 'cautious')
    expect(cautious.information.stale).toBe(false)
  })
  it('marks acting without knowing as uncertain: exploring, re-checking, and trying a code without asking the reader', () => {
    expect(traceAs(INFORMATION_MISSING, 'methodical').information).toMatchObject({ uncertain: true, notes: ['it is heading into space it has not seen'] })
    expect(traceAs(RECHECK_OR_EXPLORE, 'neutral').information.uncertain).toBe(true)
    expect(traceAs(AT_THE_DOOR, 'bold').information).toMatchObject({ uncertain: true, notes: ["it has not asked the reader what it needs; it goes by the briefing"] })
  })
  it('a choice resting on what it has verified, with nothing changed since, is neither uncertain nor stale', () => {
    expect(traceAs(INFORMATION_MISSING, 'neutral').information).toEqual({ uncertain: false, stale: false, notes: [] })
    expect(traceAs(AT_THE_DOOR, 'neutral').information).toEqual({ uncertain: false, stale: false, notes: [] })
  })
  it('a target last seen before a surprise is stale even when the way to it is fresh', () => {
    // The terminal (south) seen before the surprise this time, over a passage seen after it.
    const oldTarget: Scene = { ...TWO_WAYS, entities: [entity('catalogue', 'catalogue', { x: 5, y: 1 }), entity('terminal', 'terminal', { x: 5, y: 9 })] }
    const t = traceAs(oldTarget, 'cautious')
    expect(t.intent?.id).toBe('read:terminal')
    expect(t.score?.staleSteps).toBe(0)
    expect(t.information).toEqual({ uncertain: false, stale: true, notes: [`terminal was last seen on turn ${OLD}, before the change it noticed on turn ${SURPRISE_TURN}`] })
  })
  it('the trace a consumer is given is a copy: vandalising it changes neither the run nor the agent\u2019s own record', () => {
    const seen: DecisionTrace[] = []
    const agent = createBuiltInAgent({ personality: 'bold', onTrace: (t) => { seen.push(t); (t as { action: unknown }).action = { kind: 'wait' }; (t.alternatives as unknown[]).length = 0 } })
    const b = beliefsFor(AT_THE_DOOR)
    const action = agent.decide(b.input)
    expect(seen).toHaveLength(1)
    expect(agent.lastTrace?.action).toEqual(action)
    expect(agent.lastTrace?.alternatives.length).toBeGreaterThan(0)
  })
  it('records the personality and its settings; hand-set weights are called "custom"', () => {
    expect(traceAs(AT_THE_DOOR, 'bold').weights).toEqual({ distanceCost: 1, staleRouteCost: 0, hintBonus: 6, commitmentBonus: 2, informationFirstBonus: 0, probeReaderFirst: false })
    expect(createBuiltInAgent({ weights: NEUTRAL_WEIGHTS }).personality).toBe('custom')
  })
  it('is plain data, the same every time, and building it changes neither the beliefs nor the decision', () => {
    for (const p of PERSONALITY_IDS) {
      const b = beliefsFor(TWO_WAYS)
      const memoryBefore = JSON.stringify(b.memory)
      const d = decide(b, weightsFor(p), { previousIntentId: undefined, refused: new Map() })
      const decisionBefore = JSON.stringify(d)
      const t1 = explainDecision(b, d, weightsFor(p), p)
      const t2 = explainDecision(b, d, weightsFor(p), p)
      expect(t2).toEqual(t1)
      expect(JSON.parse(JSON.stringify(t1))).toEqual(t1)
      expect(JSON.stringify(b.memory)).toBe(memoryBefore)
      expect(JSON.stringify(d)).toBe(decisionBefore)
    }
  })
  it('names only things in the memory or input of the agent', () => {
    for (const scene of [AT_THE_DOOR, INFORMATION_MISSING, VAULT_OPEN_WITH_TAG, TWO_WAYS, RECHECK_OR_EXPLORE]) {
      const known = new Set([...(scene.entities ?? []).map((e) => e.id), ...(scene.inventory ?? []).map((i) => i.id)])
      for (const p of PERSONALITY_IDS) {
        const t = traceAs(scene, p)
        const named = [t.intent?.id, ...t.alternatives.map((a) => a.intentId), ...t.unreachable].filter((id): id is string => !!id).map((id) => id.split(':')[1]).filter((id): id is string => !!id && !/^\d+,\d+$/.test(id) && id !== 'lost-property')
        for (const id of named) expect(known.has(id), `${p} names ${id}`).toBe(true)
      }
    }
  })
})
