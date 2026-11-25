// Test-only (not exported from the engine's index): a builder for hand-made event logs, so scoring can be
// tested on exactly the situation a test wants, without playing a mission. Every log it builds follows the
// event log's rules (validateLog accepts it).
import type { Action, ActionFeedback, EventId, GameEvent, ObservedEntity, ObservedItem, Position, RunEnd, RunPersonality, StateDelta } from '../types'
import { createConfig } from '../config'

/** A straight east-west hall of floor, y = 1, x = 0..width-1, with walls above and below: easy to reason about. */
export function hall(width: number, extra: readonly [number, number, string][] = []): [number, number, string][] {
  const tiles: [number, number, string][] = []
  for (let x = 0; x < width; x++) tiles.push([x, 0, 'wall'], [x, 1, 'floor'], [x, 2, 'wall'])
  for (const [x, y, terrain] of extra) {
    const i = tiles.findIndex(([tx, ty]) => tx === x && ty === y)
    if (i >= 0) tiles[i] = [x, y, terrain]
    else tiles.push([x, y, terrain])
  }
  return tiles
}

export interface TurnSpec {
  /** Where the agent stands when it looks this turn. */
  readonly at: Position
  readonly action: Action
  /** Tiles it sees: [x, y, terrain]. Defaults to the log's `scenery`. */
  readonly tiles?: readonly [number, number, string][]
  readonly entities?: readonly ObservedEntity[]
  readonly inventory?: readonly ObservedItem[]
  /** false, or a rejection reason, to have the engine refuse the action. */
  readonly refused?: string
  /** For an accepted move: where it ends (defaults to one step in the direction). */
  readonly moveTo?: Position
  /** For other accepted actions: what they changed. */
  readonly changes?: readonly StateDelta[]
  readonly feedback?: ActionFeedback
}

export interface TurnIds {
  readonly turn: number
  readonly observation: EventId
  readonly chosen: EventId
  readonly answer: EventId
  readonly change?: EventId
  readonly feedback?: EventId
}

const STEP: Record<string, Position> = { north: { x: 0, y: -1 }, south: { x: 0, y: 1 }, east: { x: 1, y: 0 }, west: { x: -1, y: 0 } }

export class HandLog {
  readonly events: GameEvent[] = []
  private turnNumber = 0
  scenery: readonly [number, number, string][]

  constructor(options: { personality?: RunPersonality; seed?: number; scenery?: readonly [number, number, string][] } = {}) {
    this.scenery = options.scenery ?? hall(12)
    this.push({ type: 'RunStarted', turn: 0, parameters: { seed: options.seed ?? 7, missionId: 'the-null-archive', personality: options.personality ?? 'neutral', config: createConfig() } })
  }

  private push(event: Record<string, unknown> & { type: string; turn: number }): EventId {
    const seq = this.events.length
    this.events.push({ ...event, seq } as unknown as GameEvent)
    return seq
  }

  get turn(): number {
    return this.turnNumber
  }

  /** One whole turn: the look, the choice, the answer, what changed, what it was told. */
  play(spec: TurnSpec): TurnIds {
    const turn = ++this.turnNumber
    const tiles = (spec.tiles ?? this.scenery).map(([x, y, terrain]) => ({ position: { x, y }, terrain }))
    const observation = this.push({ type: 'ObservationMade', turn, observation: { agentPosition: spec.at, visibleTiles: tiles, visibleEntities: [...(spec.entities ?? [])], inventory: [...(spec.inventory ?? [])] } })
    const chosen = this.push({ type: 'ActionChosen', turn, action: spec.action })
    if (spec.refused) {
      const answer = this.push({ type: 'ActionRejected', turn, chosenEventId: chosen, reason: spec.refused, detail: 'refused' })
      return { turn, observation, chosen, answer }
    }
    const answer = this.push({ type: 'ActionAccepted', turn, chosenEventId: chosen })
    let changes = spec.changes
    if (spec.action.kind === 'move') {
      const d = STEP[spec.action.direction]!
      const to = spec.moveTo ?? { x: spec.at.x + d.x, y: spec.at.y + d.y }
      changes = [{ entityId: 'agent', field: 'position', from: spec.at, to }]
    }
    const change = changes && changes.length > 0 ? this.push({ type: 'StateChanged', turn, causeEventId: chosen, changes }) : undefined
    const feedback = spec.feedback ? this.push({ type: 'FeedbackGiven', turn, causeEventId: chosen, feedback: spec.feedback }) : undefined
    return { turn, observation, chosen, answer, ...(change !== undefined ? { change } : {}), ...(feedback !== undefined ? { feedback } : {}) }
  }

  /** Walks east or west along y = 1 from `from.x` to `toX`, one move per turn. Returns the last turn's ids. */
  walk(from: Position, toX: number, extra: Omit<TurnSpec, 'at' | 'action'> = {}): TurnIds | undefined {
    let last: TurnIds | undefined
    let x = from.x
    while (x !== toX) {
      const direction = toX > x ? 'east' : 'west'
      last = this.play({ ...extra, at: { x, y: from.y }, action: { kind: 'move', direction } })
      x += toX > x ? 1 : -1
    }
    return last
  }

  /** A ghost change at the end of the current turn: a GhostIntervention and the StateChanged it caused. */
  ghost(changes: readonly StateDelta[], ruleId = 'R?', description = 'a change'): { readonly intervention: EventId; readonly change: EventId } {
    const intervention = this.push({ type: 'GhostIntervention', turn: this.turnNumber, ruleId, evidenceEventIds: [], description })
    const change = this.push({ type: 'StateChanged', turn: this.turnNumber, causeEventId: intervention, changes })
    return { intervention, change }
  }

  /** A refused ghost proposal (nothing changes). */
  suppressed(ruleId = 'R?'): EventId {
    return this.push({ type: 'InterventionSuppressed', turn: this.turnNumber, ruleId, failedChecks: ['x'], evidenceEventIds: [], description: 'x', findings: ['x'] })
  }

  end(end: RunEnd): EventId {
    return this.push({ type: 'RunEnded', turn: this.turnNumber, end, turnsTaken: this.turnNumber })
  }
}

// Things the agent can see, for building observations.
export const slot = (id: string, x: number, y: number, designation: string): ObservedEntity => ({ id, kind: 'shelfSlot', position: { x, y }, facts: { designation } })
export const item = (id: string, kind: 'clearanceTag' | 'record', x: number, y: number, label: string, slotId: string): ObservedEntity => ({ id, kind, position: { x, y }, facts: { label, place: 'shelf', slotId } })
export const inLostProperty = (id: string, kind: 'clearanceTag' | 'record', x: number, y: number, label: string): ObservedEntity => ({ id, kind, position: { x, y }, facts: { label, place: 'lostProperty' } })
export const source = (id: 'terminal' | 'catalogue' | 'ledger', x: number, y: number): ObservedEntity => ({ id, kind: id, position: { x, y }, facts: {} })
export const door = (x: number, y: number, locked: boolean): ObservedEntity => ({ id: 'vault-door', kind: 'vaultDoor', position: { x, y }, facts: { locked, attemptsRemaining: 3 } })
export const cabinet = (x: number, y: number): ObservedEntity => ({ id: 'lost-property', kind: 'lostProperty', position: { x, y }, facts: {} })
export const carried = (id: string, kind: 'clearanceTag' | 'record', label: string): ObservedItem => ({ id, kind, label })
