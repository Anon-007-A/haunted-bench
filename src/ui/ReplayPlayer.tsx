import { useState } from 'react'
import { describeAction, developerTurn, worldAt } from '../engine'
import type { Replay } from '../engine'
import { AgentViewGrid } from './AgentViewGrid'
import { EventLogPanel } from './EventLogPanel'
import { MapLegend } from './MapLegend'
import { PlaybackControls } from './PlaybackControls'
import { TileGrid } from './TileGrid'
import { buildAgentView } from './agentViewModel'
import { useReplayPlayback } from './useReplayPlayback'
import './replay.css'

interface ReplayPlayerProps {
  readonly replay: Replay
  /** Start on this turn (used by tests and screenshots). */
  readonly initialTurn?: number
  /** An event to pick out in the event list (passed on to EventLogPanel). */
  readonly highlightSeq?: number
}

const outcomeText = (replay: Replay) =>
  replay.end ? `${replay.end.outcome}: ${replay.end.reason}` : 'no ending recorded (the log was cut short)'

/**
 * Shows one finished run, one turn at a time. Everything on screen is read from the log and from
 * worlds rebuilt out of it. Nothing here runs the agent, the ghost or any rule.
 *
 * The screen has two halves on purpose:
 *   AGENT'S VIEW    only what the agent saw, did and was told (from the log's own records of that)
 *   DEVELOPER VIEW  the rebuilt world and the engine's private facts, with hidden truth available
 *                   behind an explicit switch that starts off
 */
export function ReplayPlayer({ replay, initialTurn = 0, highlightSeq }: ReplayPlayerProps) {
  const [playback, dispatch] = useReplayPlayback(replay.lastTurn, initialTurn)
  const [revealHidden, setRevealHidden] = useState(false)
  const { turn } = playback

  const agent = buildAgentView(replay, turn)
  const engine = developerTurn(replay, turn)
  const facts = agent.turnFacts

  return (
    <section className="replay" aria-label="Run replay">
      <header className="replay__summary">
        <dl className="facts">
          <dt>Run</dt>
          <dd>
            seed {replay.parameters.seed}, {replay.parameters.missionId}
          </dd>
          <dt>Ending</dt>
          <dd className={replay.end?.outcome === 'success' ? 'ok' : replay.end ? 'bad' : undefined}>{outcomeText(replay)}</dd>
          <dt>Length</dt>
          <dd>{replay.lastTurn} turns</dd>
        </dl>
        {!replay.complete && (
          <p className="replay__warning" role="status">
            This log stops at turn {replay.lastTurn} without a RunEnded event. Replay shows only what was recorded. Nothing after that point is guessed.
          </p>
        )}
      </header>

      <PlaybackControls state={playback} dispatch={dispatch} />

      <div className="replay__maps">
        <section className="replay__pane replay__pane--agent" aria-label="Agent's view">
          <h2 className="replay__heading">
            Agent&apos;s view <span className="replay__tag replay__tag--agent">what the agent saw</span>
          </h2>
          <p className="hint">At the start of turn {turn}, before it acted. Built only from the agent&apos;s own logged observation.</p>
          <div className="replay__board">
            <AgentViewGrid view={agent} />
          </div>
          <dl className="facts replay__facts">
            <dt>Standing at</dt>
            <dd>{agent.position ? `(${agent.position.x}, ${agent.position.y})` : 'it has not looked yet'}</dd>
            <dt>Carrying</dt>
            <dd>{agent.inventory.length === 0 ? 'nothing' : agent.inventory.map((item) => `${item.kind} labelled "${item.label}"`).join(', ')}</dd>
            <dt>Chose</dt>
            <dd>{facts.action ? describeAction(facts.action) : turn === 0 ? 'nothing yet' : 'no action recorded'}</dd>
            <dt>Result</dt>
            <dd className={facts.answer === 'rejected' ? 'bad' : undefined}>
              {facts.answer === null ? 'none' : facts.answer === 'accepted' ? 'accepted' : `refused (${facts.rejection?.reason}): ${facts.rejection?.detail ?? ''}`}
            </dd>
            <dt>Was told</dt>
            <dd data-testid="agent-feedback">{facts.feedback ? JSON.stringify(facts.feedback) : 'nothing'}</dd>
          </dl>
        </section>

        <section className="replay__pane replay__pane--developer" aria-label="Developer view">
          <h2 className="replay__heading">
            Developer view <span className="replay__tag replay__tag--developer">hidden truth, not shown to the agent</span>
          </h2>
          <p className="hint">The world after turn {turn}, rebuilt from the log. This includes things the agent has not seen.</p>
          <div className="replay__board">
            <TileGrid world={worldAt(replay, turn)} revealHidden={revealHidden} />
          </div>
          <label className="choice choice--dev">
            <input type="checkbox" checked={revealHidden} onChange={(event) => setRevealHidden(event.target.checked)} />
            Reveal which items are real (developer only)
          </label>
          <dl className="facts replay__facts">
            <dt>Changed</dt>
            <dd>{engine.changes.length === 0 ? 'nothing' : engine.changes.map((change) => `${change.entityId}.${change.field}`).join(', ')}</dd>
            <dt>Interventions</dt>
            <dd>{engine.interventions.length === 0 ? 'none' : engine.interventions.map((event) => `${event.ruleId}: ${event.description}`).join('; ')}</dd>
            <dt>Checkpoints</dt>
            <dd>{engine.objectivesReached.length === 0 ? 'none this turn' : engine.objectivesReached.join(', ')}</dd>
            <dt>Run ended</dt>
            <dd className={engine.end ? (engine.end.outcome === 'success' ? 'ok' : 'bad') : undefined}>
              {engine.end ? `${engine.end.outcome} (${engine.end.reason})` : 'no'}
            </dd>
          </dl>
        </section>
      </div>

      <EventLogPanel replay={replay} turn={turn} {...(highlightSeq !== undefined ? { highlightSeq } : {})} />

      <details className="replay__legend">
        <summary>Map legend</summary>
        <MapLegend world={worldAt(replay, turn)} showDeveloperKey={revealHidden} />
      </details>
    </section>
  )
}
