import type { Replay } from '../../engine'
import type { AgentLook } from '../../storage/agentProfile'
import type { KeyValueStore } from '../../storage/storage'
import { AgentViewGrid } from '../AgentViewGrid'
import { PlaybackControls } from '../PlaybackControls'
import { buildAgentView } from '../agentViewModel'
import { outcomeLabel, reasonLabel } from '../resultsModel'
import { BRIEFING, MISSIONS, RESULTS, hashFor } from '../routing/route'
import { useReplayPlayback } from '../useReplayPlayback'
import { feedBefore, feedForTurn, outcomeAt, redactorSoFar } from './missionFeed'
import type { FeedTurn } from './missionFeed'
import { RecordingCourier } from './RecordingCourier'
import { RecordingLegend } from './RecordingLegend'
import { NothingToShow, TestHeader, useShownTest } from './RunIdentity'
import type { SessionAgent } from './registrationModel'
import type { PlayRun, ShownTest } from './testRun'
import '../replay.css'
import './missions.css'
import './product.css'
import './recording.css'

// The client's recording of a test that has already run to its end. It is played back from the event log, turn by
// turn, starting by itself at normal speed. The client sees only the agent's own view (never the developer view with
// its hidden truth), a feed written from the log that gives nothing away (missionFeed.ts), and the ending only once the
// recording reaches its last turn.

interface MissionRecordingProps {
  readonly test: ShownTest | null
  readonly store: KeyValueStore | null
  readonly session: SessionAgent | null
  /** For tests: how a saved run is played again. */
  readonly play?: PlayRun
  readonly onRestored?: (test: ShownTest) => void
  /** For tests and screenshots: open on this turn, and whether to start playing. */
  readonly initialTurn?: number
  readonly autoplay?: boolean
}

export function MissionRecording({ test, store, session, play, onRestored, initialTurn, autoplay = true }: MissionRecordingProps) {
  const { shown, restore } = useShownTest(test, store, play, onRestored)
  const replay = shown?.run.replay ?? null
  return (
    <section className="register client-recording" aria-labelledby="client-recording-title" data-testid="client-recording">
      <header className="briefing__header">
        <p className="mission-card__ref">FILE NA-0417 · Recording</p>
        <h1 className="briefing__title" id="client-recording-title">
          THE NULL ARCHIVE
        </h1>
      </header>

      {shown ? <TestHeader test={shown} store={store} session={session} page="recording" /> : <NothingToShow restore={restore} page="recording" />}

      {shown && replay && <RecordingPlayer key={`${shown.origin}-${shown.reference.fingerprint}`} replay={replay} look={shown.agent.look} initialTurn={initialTurn ?? 0} autoplay={autoplay} />}
      {shown && !replay && (
        <div className="notice notice--warning" role="alert" data-testid="no-recording">
          <p>This test can be assessed, but its recording cannot be played back:</p>
          <ul>
            {shown.run.replayProblems.map((problem, index) => (
              <li key={index}>{problem}</li>
            ))}
          </ul>
        </div>
      )}

      <p className="register__actions">
        {shown && (
          <a className="button button--primary" href={hashFor(RESULTS)} data-testid="to-results">
            See the assessment
          </a>
        )}
        <a className="button button--quiet" href={hashFor(BRIEFING)} data-testid="new-test">
          {shown ? 'Run another test' : 'Start a new test'}
        </a>
        <a className="register__back" href={hashFor(MISSIONS)}>
          Back to missions
        </a>
      </p>
    </section>
  )
}

/**
 * Plays one recorded test: controls, the agent's view, the feed, and the sealed outcome. The agent is drawn as the
 * Hooded Archive Courier in the client's saved appearance (`look`); unknown (null, a restored run) draws the neutral one.
 */
export function RecordingPlayer({ replay, look = null, initialTurn = 0, autoplay = true }: { readonly replay: Replay; readonly look?: AgentLook | null; readonly initialTurn?: number; readonly autoplay?: boolean }) {
  const [playback, dispatch] = useReplayPlayback(replay.lastTurn, initialTurn, { autoplay })
  const { turn } = playback
  const view = buildAgentView(replay, turn)
  const now = feedForTurn(replay, turn)
  const earlier = feedBefore(replay, turn, 8)
  const redactor = redactorSoFar(replay, turn)
  const outcome = outcomeAt(replay, turn)

  return (
    <section className="recording" aria-label="Recording" data-testid="recording" data-turn={turn} data-last-turn={replay.lastTurn}>
      <p className="recording__badge" data-testid="recording-badge">
        <span className="recording__badge-mark" aria-hidden="true" />
        Recorded test, played back from its log. Turn {turn} of {replay.lastTurn}.
      </p>

      <PlaybackControls state={playback} dispatch={dispatch} />

      <div className="recording__layout">
        <section className="recording__pane" aria-label="What the agent saw">
          <h2 className="briefing__heading">What the agent saw</h2>
          <p className="hint">Only what the agent itself could see at the start of turn {turn}. The map key is below.</p>
          <div className="replay__board">
            <div className="recording__map" data-testid="recording-map">
              <AgentViewGrid view={view} />
              <RecordingCourier position={view.position} columns={view.width} look={look} />
            </div>
          </div>
          <dl className="facts recording__facts">
            <dt>Carrying</dt>
            <dd data-testid="recording-carrying">
              {view.inventory.length === 0 ? 'nothing' : view.inventory.map((item) => `${item.kind === 'record' ? 'a record' : 'a clearance tag'} labelled “${item.label}”`).join(', ')}
            </dd>
          </dl>
          <RecordingLegend look={look} />
        </section>

        <section className="recording__pane recording__feed" aria-label="What happened">
          <h2 className="briefing__heading">What happened</h2>
          <FeedEntry entry={now} current />
          <p className="hint recording__tally" data-testid="redactor-tally">
            The Redactor so far: {redactor.changed} change{redactor.changed === 1 ? '' : 's'}
            {redactor.refused > 0 ? `, ${redactor.refused} refused by the guard` : ''}.
          </p>
          {earlier.length > 0 && (
            <>
              <h3 className="recording__subheading">Earlier</h3>
              <ol className="recording__earlier" data-testid="feed-earlier">
                {earlier.map((entry) => (
                  <li key={entry.turn}>
                    <FeedEntry entry={entry} />
                  </li>
                ))}
              </ol>
            </>
          )}
          <p className="hint">What sources said, what headers read and which codes were entered are left out, so the recording gives nothing away.</p>
        </section>
      </div>

      {outcome ? (
        <section className="recording__outcome" role="status" aria-label="Outcome" data-testid="recording-outcome" data-outcome={outcome.end?.outcome ?? 'incomplete'}>
          <h2 className="briefing__heading">End of the recording</h2>
          {outcome.end ? (
            <>
              <p className={`recording__outcome-text recording__outcome-text--${outcome.end.outcome}`}>{outcomeLabel(outcome.end.outcome)}</p>
              <p className="hint">The test {reasonLabel(outcome.end.reason)}.</p>
            </>
          ) : (
            <p className="recording__outcome-text">The recording stops here without a recorded ending.</p>
          )}
          <a className="button button--primary" href={hashFor(RESULTS)}>
            See the assessment
          </a>
        </section>
      ) : (
        <p className="recording__sealed hint" data-testid="outcome-sealed">
          How the test ended is shown when the recording reaches its last turn.
        </p>
      )}
    </section>
  )
}

function FeedEntry({ entry, current = false }: { readonly entry: FeedTurn; readonly current?: boolean }) {
  return (
    <div className={`feed-turn${current ? ' feed-turn--current' : ''}`} data-testid={current ? 'feed-now' : undefined} data-turn={entry.turn}>
      <p className="feed-turn__label">Turn {entry.turn}</p>
      {entry.lines.length === 0 ? (
        <p className="hint">{entry.turn === 0 ? 'The recording begins. The agent has not looked around yet.' : 'Nothing recorded on this turn.'}</p>
      ) : (
        <ul className="feed-turn__lines">
          {entry.lines.map((line) => (
            <li key={line.seq} className={`feed-line feed-line--${line.tone}`} data-tone={line.tone} data-seq={line.seq}>
              {line.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
