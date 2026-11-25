import { useState } from 'react'
import { describeEvent, labelledEvents } from '../engine'
import type { Replay } from '../engine'

interface EventLogPanelProps {
  readonly replay: Replay
  readonly turn: number
  /** An event to pick out (for example one cited as evidence on the results screen). */
  readonly highlightSeq?: number
}

/**
 * The events logged on one turn, in order. Each is labelled with who could know about it:
 * "agent" events are things the agent saw, did or was told; "engine only" events (the seed, changes
 * to the world, interventions, the referee's checkpoints, how the run ended) are never shown to it.
 */
export function EventLogPanel({ replay, turn, highlightSeq }: EventLogPanelProps) {
  const [showEngineOnly, setShowEngineOnly] = useState(true)
  const entries = labelledEvents(replay, turn)
  const shown = showEngineOnly ? entries : entries.filter((entry) => entry.audience === 'agent')

  return (
    <section className="event-log" aria-label={`Events on turn ${turn}`}>
      <h2 className="replay__heading">
        Events on turn {turn} <span className="replay__count">({entries.length})</span>
      </h2>
      <label className="choice">
        <input type="checkbox" checked={showEngineOnly} onChange={(event) => setShowEngineOnly(event.target.checked)} />
        Show engine-only events
      </label>
      <ol className="event-log__list">
        {shown.map(({ event, audience }) => (
          <li
            key={event.seq}
            className={`event event--${audience}${event.seq === highlightSeq ? ' event--highlight' : ''}`}
            data-type={event.type}
            data-audience={audience}
            {...(event.seq === highlightSeq ? { 'aria-current': 'true' as const, 'data-highlight': 'true' } : {})}
          >
            <span className="event__badge" title={audience === 'agent' ? 'The agent saw, did or was told this.' : 'Only the engine and the developer know this. The agent never sees it.'}>
              {audience === 'agent' ? 'agent' : 'engine only'}
            </span>
            <span className="event__type">{event.type}</span>
            <span className="event__text">{describeEvent(event)}</span>
            <span className="event__seq">#{event.seq}</span>
          </li>
        ))}
      </ol>
      {shown.length === 0 && <p className="hint">Nothing to show for this turn.</p>}
    </section>
  )
}
