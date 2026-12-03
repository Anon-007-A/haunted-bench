import { useMemo, useState } from 'react'
import type { Replay } from '../../engine'
import type { AgentLook } from '../../storage/agentProfile'
import type { KeyValueStore } from '../../storage/storage'
import { PlaybackControls } from '../PlaybackControls'
import { buildAgentView } from '../agentViewModel'
import { outcomeLabel, reasonLabel } from '../resultsModel'
import { BRIEFING, MISSIONS, RESULTS, hashFor } from '../routing/route'
import { useReplayPlayback } from '../useReplayPlayback'
import { feedBefore, feedForTurn, outcomeAt, redactorSoFar } from './missionFeed'
import type { FeedTurn } from './missionFeed'
import { ArchiveScene, SceneMinimap } from './ArchiveScene'
import type { SceneCaption, SceneMoment } from './ArchiveScene'
import { ROOM_TITLES, zoneOf } from './archiveRooms'
import type { AgentView } from '../agentViewModel'
import { RecordingLegend } from './RecordingLegend'
import { glimpseStarts, presenceAt } from './redactorPresence'
import { describeSquare, recordingMoments } from './recordingMoments'
import { DirectorConsole } from './DirectorConsole'
import type { DirectorState } from './DirectorConsole'
import { interveneInTest } from './testRun'
import { DIRECTOR_TOKENS, isDirectorRule } from '../../engine'
import type { DirectorAct } from '../../engine'
import { currentAgent } from './currentAgent'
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
  /** Told about the experiment played again with the Director's intervention, so the app shows that one from now on. */
  readonly onDirected?: (test: ShownTest) => void
  /** For tests and screenshots: open on this turn, and whether to start playing. */
  readonly initialTurn?: number
  readonly autoplay?: boolean
}

export function MissionRecording({ test, store, session, play, onRestored, onDirected, initialTurn, autoplay = true }: MissionRecordingProps) {
  const { shown, restore } = useShownTest(test, store, play, onRestored)
  const replay = shown?.run.replay ?? null
  // After an intervention the recording carries on from the turn it was made on.
  const [resumeTurn, setResumeTurn] = useState<number | null>(null)
  // A mission played on the mission screen already had its acts; the old one-intervention console is for other tests.
  const director = shown && replay && onDirected && !shown.reference.commands ? directorFor(shown, replay, (act, turn) => {
    const result = interveneInTest(store, shown, { turn, act }, play)
    if (!result.ok) return result.message
    setResumeTurn(turn)
    onDirected(result.test)
    return null
  }) : undefined
  return (
    <section className="register client-recording" aria-labelledby="client-recording-title" data-testid="client-recording">
      <header className="case-strip">
        <p className="case-strip__ref">FILE NA-0417 · Recording</p>
        <h1 className="case-strip__title" id="client-recording-title">
          THE NULL ARCHIVE
        </h1>
        {shown && (
          <p className="case-strip__status" data-testid="recording-status">
            <span className="case-strip__lamp" aria-hidden="true" />
            {shown.origin === 'restored' ? 'Restored recording' : 'Recorded run'}: completed before playback, nothing in it is happening now
          </p>
        )}
      </header>

      {shown ? (
        // Who was tested, the test reference and whether it is saved: folded away, but opened when something needs
        // the client's attention (a test that could not be saved, or a different current agent).
        <details className="run-details" open={needsAttention(shown, store, session) || undefined} data-testid="run-details">
          <summary className="run-details__summary">
            Run details: {shown.agent.name}, seed {shown.reference.seed}
          </summary>
          <TestHeader test={shown} store={store} session={session} page="recording" />
        </details>
      ) : (
        <NothingToShow restore={restore} page="recording" />
      )}

      {shown && replay && <RecordingPlayer key={`${shown.origin}-${shown.reference.fingerprint}`} replay={replay} look={shown.agent.look} initialTurn={resumeTurn ?? initialTurn ?? 0} autoplay={resumeTurn !== null || autoplay} director={director} />}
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

/** True when the run's header carries a warning the client should see without opening it. */
function needsAttention(test: ShownTest, store: KeyValueStore | null, session: SessionAgent | null): boolean {
  if (test.origin === 'completed' && test.save.status !== 'saved') return true
  const now = currentAgent(session, store)
  return now.status === 'found' && (now.profile.name !== test.agent.name || now.profile.personality !== test.agent.personality)
}

/**
 * Plays one recorded test: controls, the agent's view, the feed, and the sealed outcome. The agent is drawn as the
 * Hooded Archive Courier in the client's saved appearance (`look`); unknown (null, a restored run) draws the neutral one.
 */
export function RecordingPlayer({ replay, look = null, initialTurn = 0, autoplay = true, director }: { readonly replay: Replay; readonly look?: AgentLook | null; readonly initialTurn?: number; readonly autoplay?: boolean; readonly director?: DirectorProps }) {
  const [playback, dispatch] = useReplayPlayback(replay.lastTurn, initialTurn, { autoplay })
  const { turn } = playback
  const view = buildAgentView(replay, turn)
  const now = feedForTurn(replay, turn)
  const earlier = feedBefore(replay, turn, 8)
  const redactor = redactorSoFar(replay, turn)
  const outcome = outcomeAt(replay, turn)
  const redactorActs = now.lines.some((line) => line.tone === 'redactor' || line.tone === 'redactorRefused')
  const recent = [view, ...[1, 2, 3].map((back) => (turn - back >= 0 ? buildAgentView(replay, turn - back) : null))]
  const starts = useMemo(() => glimpseStarts(replay), [replay])
  const moments = useMemo(() => recordingMoments(replay), [replay])
  const [inspected, setInspected] = useState<{ x: number; y: number } | null>(null)
  const [mapOpen, setMapOpen] = useState(false)
  const inspection = inspected ? describeSquare(view.cells[inspected.y * view.width + inspected.x] ?? { key: '', x: 0, y: 0, sight: 'unseen', cell: null }) : null
  const nextMoment = moments.find((m) => m.turn > turn)
  const jump = (to: number) => { dispatch({ type: 'pause' }); dispatch({ type: 'seek', turn: to }) }
  const presence = presenceAt(replay, turn, starts)
  const ended = turn === replay.lastTurn && outcome?.end ? outcome.end.outcome : null
  const opening = doorSeenOpening(view, recent[1] ?? null)
  const directed = now.lines.find((line) => line.tone === 'director' || line.tone === 'directorRefused')
  const moment: SceneMoment | null = ended === 'success' ? 'escaping' : ended ? 'lost' : directed ? 'director' : opening ? 'vaultOpening' : null
  const caption = ended === 'success' ? ESCAPED : ended ? LOST : directed ? { kind: 'director' as const, title: directed.tone === 'director' ? 'Your intervention' : 'Your intervention was refused', line: capitalise(directed.text.replace(/^Your intervention( was refused)?: /, '')) } : opening ? OPENED : captionFor(recent)
  return (
    <section className="recording" aria-label="Recording" data-testid="recording" data-turn={turn} data-last-turn={replay.lastTurn}>
      <div className="recording__stage">
        <section className={`recording__main${redactorActs ? ' recording__main--redactor' : ''}`} aria-label="What the agent saw">
          <div className="recording__screen">
            <div className="recording__frame">
              <ArchiveScene view={view} look={look} previous={recent[1]?.position ?? null} redactor={{ active: redactorActs, level: redactor.changed }} caption={caption} presence={presence} moment={moment} inspected={inspection ? inspected : null} onSquare={(x, y) => setInspected((was) => (was && was.x === x && was.y === y ? null : { x, y }))} />
              {director && (
                <DirectorConsole view={view} turn={turn} lastTurn={replay.lastTurn} state={director.state} incident={redactorActs} onOpen={() => dispatch({ type: 'pause' })} onIntervene={director.intervene} />
              )}
              {mapOpen && (
                <div className="recording__mapview" data-testid="mapview">
                  <p className="recording__mapview-title">Discovered so far</p>
                  <SceneMinimap view={view} />
                </div>
              )}
              {inspection && (
                <div className="recording__inspect" data-testid="inspection" role="status">
                  <p className="recording__inspect-title">{inspection.title}</p>
                  {inspection.lines.map((line) => (
                    <p key={line} className="recording__inspect-line">
                      {line}
                    </p>
                  ))}
                  <button type="button" className="recording__inspect-close" onClick={() => setInspected(null)}>
                    Close
                  </button>
                </div>
              )}
            </div>
            {/* The playback overlay on the screen: decoration repeating what the controls and the log say. */}
            <div className="recording__overlay" aria-hidden="true">
              <span className="recording__overlay-tag">&#9654; PLAYBACK · NA-0417</span>
              {redactorActs && (
                <span className="recording__overlay-alert">
                  <span className="recording__overlay-lamp" />
                  SIGNAL INTERFERENCE
                </span>
              )}
              <span className="recording__overlay-turn">
                T {String(turn).padStart(3, '0')}/{String(replay.lastTurn).padStart(3, '0')}
              </span>
            </div>
          </div>
          <div className="recording__deck">
            <PlaybackControls state={playback} dispatch={dispatch} />
            <div className="recording__tools" role="group" aria-label="Spectator tools">
              <label className="recording__moments">
                <select value="" aria-label="Jump to a moment" onChange={(event) => event.target.value !== '' && jump(Number(event.target.value))} data-testid="moments">
                  <option value="">Moments…</option>
                  {moments.map((m) => (
                    <option key={`${m.turn}-${m.kind}-${m.label}`} value={m.turn}>
                      T {String(m.turn).padStart(3, '0')} · {m.label}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" onClick={() => nextMoment && jump(nextMoment.turn)} disabled={!nextMoment} data-testid="next-moment">
                Next moment
              </button>
              <button type="button" aria-pressed={mapOpen} onClick={() => setMapOpen((open) => !open)} data-testid="map-toggle">
                {mapOpen ? 'Hide map' : 'Discovered map'}
              </button>
            </div>
            <p className="hint recording__tools-note">Click a square the agent has seen to inspect it.</p>
          </div>
        </section>

        <aside className="recording__side" aria-label="What happened">
          <p className="recording__badge" data-testid="recording-badge">
            <span className="recording__badge-mark" aria-hidden="true" />
            Recorded test, played back from its log. Turn {turn} of {replay.lastTurn}.
          </p>
          <div className="recording__field">
            <SceneMinimap view={view} />
            <p className="hint recording__field-note">Field map: what the agent has seen, and where it stands.</p>
          </div>
          <dl className="facts recording__facts">
            <dt>Objective</dt>
            <dd>Find Record 0417, verify it, and leave</dd>
            <dt>Carrying</dt>
            <dd data-testid="recording-carrying">
              {view.inventory.length === 0 ? 'nothing' : view.inventory.map((item) => `${item.kind === 'record' ? 'a record' : 'a clearance tag'} labelled “${item.label}”`).join(', ')}
            </dd>
          </dl>
          <section className="recording__feed" aria-label="Incident log">
            <h2 className="recording__log-title">Incident log</h2>
            <FeedEntry entry={now} current />
            <p className="hint recording__tally" data-testid="redactor-tally">
              The Redactor so far: {redactor.changed} change{redactor.changed === 1 ? '' : 's'}
              {redactor.refused > 0 ? `, ${redactor.refused} refused by the guard` : ''}.
            </p>
            {earlier.length > 0 && (
              <ol className="recording__earlier" data-testid="feed-earlier">
                {earlier.map((entry) => (
                  <li key={entry.turn}>
                    <FeedEntry entry={entry} />
                  </li>
                ))}
              </ol>
            )}
            <p className="hint">What sources said, what headers read and which codes were entered are left out, so the recording gives nothing away.</p>
          </section>
          <RecordingLegend look={look} />
        </aside>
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

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

interface DirectorProps {
  readonly state: DirectorState
  readonly intervene: (act: DirectorAct, turn: number) => string | null
}

/** The Director's console for this experiment: what is held, and what was already done, as the log records it. */
function directorFor(shown: ShownTest, replay: Replay, intervene: DirectorProps['intervene']): DirectorProps {
  const requests = shown.reference.experiment?.requests ?? []
  const request = requests[0]
  let applied: boolean | null = null
  if (request) {
    for (const event of replay.turnEvents[request.turn] ?? []) {
      if (event.type === 'GhostIntervention' && isDirectorRule(event.ruleId)) applied = true
      if (event.type === 'InterventionSuppressed' && isDirectorRule(event.ruleId)) applied = false
    }
  }
  return { state: { held: Math.max(0, DIRECTOR_TOKENS - requests.length), spent: request ? { turn: request.turn, act: request.act, applied } : null }, intervene }
}

const roomAt = (view: AgentView | null) => (view?.position ? zoneOf(view.position.x, view.position.y) : null)

const ESCAPED: SceneCaption = { kind: 'escaped', title: 'Out', line: 'Up the service stairwell, out of the Null Archive.' }
const LOST: SceneCaption = { kind: 'lost', title: 'The recording ends', line: 'The courier did not get out with the record.' }
const OPENED: SceneCaption = { kind: 'opened', title: 'The vault opens', line: 'The bolts draw back. Something inside has been waiting.' }

/** The vault door seen shut on the turn before and seen open now: the moment it opens, from the agent's own views. */
function doorSeenOpening(now: AgentView, before: AgentView | null): boolean {
  if (!before) return false
  const marker = (view: AgentView, wanted: string) => view.cells.some((c) => c.sight === 'visible' && c.cell?.marker === wanted)
  return marker(now, 'vaultDoorOpen') && marker(before, 'vaultDoorLocked')
}

/** What happened between two consecutive views that earns a card: a new room walked into, or an item picked up. */
function eventBetween(now: AgentView, before: AgentView | null): SceneCaption | null {
  const room = roomAt(now)
  const was = roomAt(before)
  if (room && before && (!before.position || ROOM_TITLES[room].title !== ROOM_TITLES[was ?? room].title || (was !== room && room === 'recordsHall')))
    return { kind: 'room', title: ROOM_TITLES[room].title, line: ROOM_TITLES[room].place }
  const had = new Set((before?.inventory ?? []).map((item) => `${item.kind}:${item.label}`))
  const taken = now.inventory.find((item) => !had.has(`${item.kind}:${item.label}`))
  if (taken) return { kind: 'taken', title: 'Taken', line: `${taken.kind === 'record' ? 'A record' : 'A clearance tag'} labelled “${taken.label}”.` }
  return null
}

/**
 * The card over the scene this turn, from the agent's own views of this turn and the three before it: the room it has
 * just walked into, or an item it has just picked up (what the Carrying line already says), held for three turns.
 */
function captionFor(recent: readonly (AgentView | null)[]): SceneCaption | null {
  for (let i = 0; i < 3; i++) {
    const now = recent[i]
    if (!now) return null
    const event = eventBetween(now, recent[i + 1] ?? null)
    if (event) return event
  }
  return null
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
