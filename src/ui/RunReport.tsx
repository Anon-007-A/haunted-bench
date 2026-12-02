import { useEffect, useRef, useState } from 'react'
import type { GameEvent } from '../engine'
import { ReplayPlayer } from './ReplayPlayer'
import { ResultsScreen } from './ResultsScreen'
import type { ReportAudience } from './clientReport'
import type { PreparedRun } from './runs'
import './replay.css'
import './results.css'

// One finished run's report: the results screen, with the run's replay underneath. "Show in replay" on any
// evidence event opens the replay at that event's turn with the event picked out, and scrolls to it. This reads
// the prepared run only; it plays nothing and scores nothing.
//
// Give it a new `key` for each new run, so the picked-out event and the replay start fresh.
//
// The client's results page asks for the client report (audience "client"): the same assessment in plain words, and
// no replay underneath, because the developer replay shows the hidden world. The client watches its own recording
// instead. The developer tools get the full report, as before.

/** An event someone asked to see in the replay. `n` changes on every request, so asking again re-opens it. */
interface Focus {
  readonly seq: number
  readonly turn: number
  readonly n: number
}

export interface RunReportProps {
  readonly run: PreparedRun
  /** For tests and screenshots: start with this event opened in the replay. */
  readonly initialFocusSeq?: number
  /** Who the report is for. Defaults to the developer report. */
  readonly audience?: ReportAudience
}

/** The cited event as a focus, or null if the id is not an event of this log (no turn is guessed). */
function focusOn(events: readonly GameEvent[], seq: number, n: number): Focus | null {
  const event = Number.isInteger(seq) && seq >= 0 && seq < events.length ? events[seq] : undefined
  return event && event.seq === seq ? { seq, turn: event.turn, n } : null
}

export function RunReport({ run, initialFocusSeq, audience = 'developer' }: RunReportProps) {
  const [focus, setFocus] = useState<Focus | null>(() => (initialFocusSeq !== undefined ? focusOn(run.events, initialFocusSeq, 1) : null))
  const replaySection = useRef<HTMLElement>(null)

  function showEvent(seq: number) {
    if (!run.replay) return
    setFocus(focusOn(run.events, seq, (focus?.n ?? 0) + 1))
  }
  // Once the replay has re-rendered at the event's turn, bring the picked-out event itself into view. (Scrolling to
  // the replay's top left it below the maps, out of sight, at every window size.)
  useEffect(() => {
    if (focus) replaySection.current?.querySelector('[data-highlight="true"]')?.scrollIntoView({ block: 'center' })
  }, [focus])

  if (audience === 'client') return <ResultsScreen events={run.events} scored={run.scored} audience="client" replay={run.replay} />
  return (
    <>
      <ResultsScreen events={run.events} scored={run.scored} {...(run.replay ? { onShowEvent: showEvent } : {})} />
      <section id="results-replay" ref={replaySection} aria-label="Replay of this run">
        <h2 className="results__heading">Replay of this run</h2>
        {run.replay ? (
          <>
            <p className="hint run-results__replay-note" data-testid="replay-focus">
              {focus ? `Showing event #${focus.seq} on turn ${focus.turn}, picked out in the event list.` : 'Choose "Show in replay" on any evidence event to open it here.'}
            </p>
            <ReplayPlayer key={focus?.n ?? 0} replay={run.replay} {...(focus ? { initialTurn: focus.turn, highlightSeq: focus.seq } : {})} />
          </>
        ) : (
          <div className="run-viewer__problems" role="alert">
            <p>This run can be scored, but not replayed:</p>
            <ul>
              {run.replayProblems.map((problem, index) => (
                <li key={index}>{problem}</li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </>
  )
}
