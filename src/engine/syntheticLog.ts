// Test-only (like testing.ts; not exported from the engine's index): a hand-made event log, so a ghost
// rule can be tested against exactly the history the test wants, without playing a whole run.
import { createConfig } from './config'
import type { Action, EventId, GameEvent, Observation, Position } from './types'

const EMPTY_OBSERVATION: Observation = { agentPosition: { x: 0, y: 0 }, visibleTiles: [], visibleEntities: [], inventory: [] }

export class SyntheticLog {
  readonly events: GameEvent[] = []
  constructor(seed = 42) {
    this.add({ type: 'RunStarted', turn: 0, parameters: { seed, missionId: 'the-null-archive', personality: 'neutral', config: createConfig() } })
  }
  add(event: Record<string, unknown> & { type: string; turn: number }): EventId {
    const seq = this.events.length
    this.events.push({ ...event, seq } as unknown as GameEvent)
    return seq
  }
  observation(turn: number): EventId {
    return this.add({ type: 'ObservationMade', turn, observation: EMPTY_OBSERVATION })
  }
  chosen(turn: number, action: Action | Record<string, unknown>): EventId {
    return this.add({ type: 'ActionChosen', turn, action })
  }
  move(turn: number, from: Position, to: Position): EventId {
    return this.add({ type: 'StateChanged', turn, causeEventId: 0, changes: [{ entityId: 'agent', field: 'position', from, to }] })
  }
  consult(turn: number, sourceId: string, facts: Record<string, string>): EventId {
    return this.add({ type: 'FeedbackGiven', turn, causeEventId: 0, feedback: { kind: 'consulted', sourceId, facts } })
  }
  inspect(turn: number, itemId: string, itemKind: 'record' | 'clearanceTag', label = '0417', header = 'NA-0417-K9'): EventId {
    return this.add({ type: 'FeedbackGiven', turn, causeEventId: 0, feedback: { kind: 'inspected', itemId, itemKind, label, header } })
  }
  applied(turn: number, ruleId: string): EventId {
    return this.add({ type: 'GhostIntervention', turn, ruleId, evidenceEventIds: [], description: 'x' })
  }
  suppressed(turn: number, ruleId: string): EventId {
    return this.add({ type: 'InterventionSuppressed', turn, ruleId, failedChecks: ['x'], evidenceEventIds: [], description: 'x', findings: ['x'] })
  }
}
