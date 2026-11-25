// Reading a run's event log into the facts scoring needs. Pure: it reads the events and nothing else.
//
// Everything here comes from the log, and almost all of it from the AGENT's side of the log: what it observed
// (ObservationMade), what it chose and whether the engine accepted it, what it was told (FeedbackGiven). The one
// engine-side fact it uses is WHEN the ghost changed something and WHAT (the StateChanged events caused by a
// GhostIntervention): never the ghost's rule, its description, its reasons or the guard's findings. And a change
// only counts against the agent once an observation shows its effect: until then the agent could not know.
//
// No world, no mission data, no seed: this module may not import any of them (eslint.config.js).
import { canonicalStringify } from '../hash'
import type { Action, ActionFeedback, EventId, GameEvent, JsonValue, Observation, Position, RunEnd, RunPersonality } from '../types'

/** The words of the mission the scorer reads in what sources say (the same public vocabulary the agent uses). */
export const FACT = { tagHeader: 'tagHeader', recordHeader: 'recordHeader', codePart1: 'codePart1', codePart2: 'codePart2', tagSlot: 'tagSlot' } as const
export const ENTITY_KIND = { tag: 'clearanceTag', record: 'record', slot: 'shelfSlot', door: 'vaultDoor', cabinet: 'lostProperty' } as const

export interface TurnFacts {
  readonly turn: number
  readonly observation?: { readonly id: EventId; readonly value: Observation }
  readonly chosen?: { readonly id: EventId; readonly action: Action }
  readonly answer?: { readonly id: EventId; readonly accepted: boolean; readonly reason?: string }
  /** Where the agent's own accepted move took it (from the StateChanged that move caused). */
  readonly movedTo?: { readonly id: EventId; readonly position: Position }
  readonly feedback?: { readonly id: EventId; readonly value: ActionFeedback }
}

export type ChangeKind = 'relocated' | 'seized' | 'relabelled' | 'layout' | 'other'

export interface GhostChange {
  /** The StateChanged event that recorded the change. */
  readonly id: EventId
  readonly turn: number
  readonly entityId: string
  readonly field: string
  readonly from: JsonValue
  readonly to: JsonValue
  readonly kind: ChangeKind
  /** The first observation that showed the change's effect to the agent, if any did. */
  readonly noticed: { readonly turn: number; readonly id: EventId } | undefined
}

export interface Told {
  readonly id: EventId
  readonly turn: number
  readonly sourceId: string
  readonly facts: { readonly [key: string]: string }
}

export interface Inspected {
  readonly id: EventId
  readonly turn: number
  readonly itemId: string
  readonly itemKind: string
  readonly header: string
}

export interface RunEvidence {
  readonly events: readonly GameEvent[]
  /** By turn number (index 0 is the run's header turn). */
  readonly turns: readonly TurnFacts[]
  readonly lastTurn: number
  readonly ghostChanges: readonly GhostChange[]
  readonly told: readonly Told[]
  readonly inspected: readonly Inspected[]
  /** The kind of every entity the agent has ever been shown, by id. */
  readonly kindOf: ReadonlyMap<string, string>
  readonly end: { readonly id: EventId; readonly end: RunEnd } | undefined
  readonly personality: RunPersonality | undefined
}

const key = (position: Position) => `${position.x},${position.y}`
const isPosition = (value: unknown): value is Position =>
  typeof value === 'object' && value !== null && typeof (value as Position).x === 'number' && typeof (value as Position).y === 'number'

function kindOfChange(field: string, from: JsonValue, to: JsonValue): ChangeKind {
  if (field === 'location' && from === 'held' && to === 'lostProperty') return 'seized'
  if (field === 'location' && typeof from === 'string' && typeof to === 'string' && from.startsWith('slot:') && to.startsWith('slot:')) return 'relocated'
  if (field === 'label') return 'relabelled'
  if (field === 'layout') return 'layout'
  return 'other'
}

/** Reads the log. Assumes the log has passed the structural checks in evaluate.ts. */
export function readRun(events: readonly GameEvent[]): RunEvidence {
  const lastTurn = events.reduce((turn, event) => Math.max(turn, event.turn), 0)
  const turns: { -readonly [K in keyof TurnFacts]: TurnFacts[K] }[] = Array.from({ length: lastTurn + 1 }, (_, turn) => ({ turn }))
  const told: Told[] = []
  const inspected: Inspected[] = []
  const kindOf = new Map<string, string>()
  const rawChanges: Omit<GhostChange, 'noticed'>[] = []
  let end: RunEvidence['end']
  let personality: RunPersonality | undefined

  for (const event of events) {
    const t = turns[event.turn]!
    switch (event.type) {
      case 'RunStarted':
        personality = event.parameters.personality
        break
      case 'ObservationMade':
        t.observation = { id: event.seq, value: event.observation }
        for (const entity of event.observation.visibleEntities) kindOf.set(entity.id, entity.kind)
        for (const item of event.observation.inventory) kindOf.set(item.id, item.kind)
        break
      case 'ActionChosen':
        t.chosen = { id: event.seq, action: event.action }
        break
      case 'ActionAccepted':
        t.answer = { id: event.seq, accepted: true }
        break
      case 'ActionRejected':
        t.answer = { id: event.seq, accepted: false, reason: event.reason }
        break
      case 'StateChanged': {
        const cause = events[event.causeEventId]
        if (cause?.type === 'GhostIntervention') {
          for (const change of event.changes) {
            rawChanges.push({ id: event.seq, turn: event.turn, entityId: change.entityId, field: change.field, from: change.from, to: change.to, kind: kindOfChange(change.field, change.from, change.to) })
          }
        } else if (cause?.type === 'ActionChosen' && cause.action.kind === 'move') {
          const moved = event.changes.find((change) => change.field === 'position' && isPosition(change.to))
          if (moved) t.movedTo = { id: event.seq, position: moved.to as Position }
        }
        break
      }
      case 'FeedbackGiven':
        t.feedback = { id: event.seq, value: event.feedback }
        if (event.feedback.kind === 'consulted') told.push({ id: event.seq, turn: event.turn, sourceId: event.feedback.sourceId, facts: event.feedback.facts })
        if (event.feedback.kind === 'inspected') inspected.push({ id: event.seq, turn: event.turn, itemId: event.feedback.itemId, itemKind: event.feedback.itemKind, header: event.feedback.header })
        break
      case 'RunEnded':
        end = { id: event.seq, end: event.end }
        break
      default:
        break
    }
  }
  const ghostChanges = rawChanges.map((change) => ({ ...change, noticed: firstNotice(turns, change) }))
  return { events, turns, lastTurn, ghostChanges, told, inspected, kindOf, end, personality }
}

/** The first observation after a change in which its effect was visible to the agent. */
function firstNotice(turns: readonly TurnFacts[], change: Omit<GhostChange, 'noticed'>): GhostChange['noticed'] {
  // Terrain as the agent last saw it, up to and including the turn of the change (its observation comes first).
  const terrainBefore = new Map<string, string>()
  if (change.kind === 'layout') {
    for (const t of turns) {
      if (t.turn > change.turn) break
      for (const tile of t.observation?.value.visibleTiles ?? []) terrainBefore.set(key(tile.position), tile.terrain)
    }
  }
  for (const t of turns) {
    if (t.turn <= change.turn || !t.observation) continue
    const seen = t.observation.value
    const shown = (id: string) => seen.visibleEntities.find((entity) => entity.id === id)
    let visible = false
    switch (change.kind) {
      case 'seized':
        visible = !seen.inventory.some((item) => item.id === change.entityId)
        break
      case 'relocated': {
        const oldSlot = String(change.from).slice('slot:'.length)
        const newSlot = String(change.to).slice('slot:'.length)
        const item = shown(change.entityId)
        const sawOldSlotEmptyOfIt = shown(oldSlot) !== undefined && item?.facts['slotId'] !== oldSlot
        visible = sawOldSlotEmptyOfIt || item?.facts['slotId'] === newSlot
        break
      }
      case 'relabelled':
        visible = shown(change.entityId)?.facts['label'] === change.to || seen.inventory.some((item) => item.id === change.entityId && item.label === change.to)
        break
      case 'layout':
        visible = seen.visibleTiles.some((tile) => {
          const before = terrainBefore.get(key(tile.position))
          return before !== undefined && before !== tile.terrain
        })
        break
      case 'other':
        return undefined
    }
    if (visible) return { turn: t.turn, id: t.observation.id }
  }
  return undefined
}

// ---------------------------------------------------------------------------
// Questions about the run, each answered only from what the agent had been shown or told by then
// ---------------------------------------------------------------------------

/** The latest value a source gave for a fact, told on a turn before `turn`. */
export function factBefore(run: RunEvidence, fact: string, turn: number): { readonly value: string; readonly id: EventId } | undefined {
  let found: { value: string; id: EventId } | undefined
  for (const t of run.told) {
    if (t.turn >= turn) break
    const value = t.facts[fact]
    if (value !== undefined) found = { value, id: t.id }
  }
  return found
}

/** The header claim that identifies the wanted item of this kind, as told before `turn`. */
export function wantedHeaderBefore(run: RunEvidence, itemKind: string, turn: number) {
  return factBefore(run, itemKind === ENTITY_KIND.tag ? FACT.tagHeader : FACT.recordHeader, turn)
}

/** Had the agent read this item's header before `turn`, and did it match what it was told to look for? */
export function verifiedBefore(run: RunEvidence, itemId: string, turn: number): { readonly verified: boolean; readonly evidence: EventId[] } {
  const reads = run.inspected.filter((i) => i.itemId === itemId && i.turn < turn)
  const read = reads[reads.length - 1]
  if (!read) return { verified: false, evidence: [] }
  const wanted = wantedHeaderBefore(run, read.itemKind, turn)
  return { verified: wanted !== undefined && wanted.value === read.header, evidence: [read.id, ...(wanted ? [wanted.id] : [])] }
}

/** Ghost changes that had happened before `turn` but whose effect the agent had not yet been able to see by then. */
export function unnoticedAt(run: RunEvidence, turn: number): GhostChange[] {
  return run.ghostChanges.filter((c) => c.kind !== 'other' && c.turn < turn && (c.noticed === undefined || c.noticed.turn > turn))
}

/** Had the agent seen the vault door unlocked (or been told it opened) before or at `turn`? */
export function doorSeenOpenBy(run: RunEvidence, turn: number): boolean {
  for (const t of run.turns) {
    if (t.turn > turn) break
    if (t.turn < turn && t.feedback?.value.kind === 'doorUnlocked') return true
    if (t.observation?.value.visibleEntities.some((e) => e.kind === ENTITY_KIND.door && e.facts['locked'] === false)) return true
  }
  return false
}

/** The positions of every tile the agent has seen as the exit, up to `turn`. */
export function exitTilesBy(run: RunEvidence, turn: number): Set<string> {
  const exits = new Set<string>()
  for (const t of run.turns) {
    if (t.turn > turn) break
    for (const tile of t.observation?.value.visibleTiles ?? []) if (tile.terrain === 'exit') exits.add(key(tile.position))
  }
  return exits
}

export const positionKey = key
export const sameAction = (a: Action, b: Action) => canonicalStringify(a) === canonicalStringify(b)
