import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { MAX_SEED, PERSONALITY_IDS, createBuiltInAgent, createGhost, evaluateRun, loadReplay, loadReplayFromText, runMission } from '../engine'
import type { AssessmentResult, GameEvent, PersonalityId, Replay } from '../engine'
import { ReplayPlayer } from './ReplayPlayer'
import { ResultsScreen } from './ResultsScreen'
import { personalityLabel } from './resultsModel'
import { parseSeed } from './seedInput'
import './devMap.css'
import './replay.css'
import './results.css'

// The results page: get a finished run (play one, or load a saved log), score it with the engine's scorer, and
// show the results with the run's replay underneath. "Show in replay" on any evidence event opens the replay at
// that event's turn with the event picked out. Playing a run is the only simulation here; the results and the
// replay only read its log.

interface Loaded {
  readonly events: readonly GameEvent[] | null
  readonly replay: Replay | null
  readonly replayProblems: readonly string[]
  readonly scored: AssessmentResult | null
  /** Changes whenever something new is loaded. */
  readonly serial: number
}

/** An event someone asked to see in the replay. `n` changes on every request, so asking again re-opens it. */
interface Focus {
  readonly seq: number
  readonly turn: number
  readonly n: number
}

export interface RunResultsProps {
  /** For tests and screenshots: start with a run already made. */
  readonly initialSeed?: number
  readonly initialPersonality?: PersonalityId
  readonly initialGhost?: boolean
  /** For tests and screenshots: start by loading this saved log text. */
  readonly initialLogText?: string
  /** For tests and screenshots: start with this event opened in the replay. */
  readonly initialFocusSeq?: number
}

function fromEvents(events: readonly GameEvent[], serial: number): Loaded {
  const replay = loadReplay(events)
  return { events, replay: replay.ok ? replay.replay : null, replayProblems: replay.ok ? [] : replay.problems, scored: evaluateRun(events), serial }
}

export function playRun(seed: number, personality: PersonalityId, ghost: boolean): readonly GameEvent[] {
  const g = ghost ? createGhost() : undefined
  return runMission({ seed, personality, agent: createBuiltInAgent({ personality }), ...(g ? { interventions: g.afterAction, preActionInterventions: g.beforeAction } : {}) }).events
}

function fromText(text: string, serial: number): Loaded {
  const loaded = loadReplayFromText(text)
  // A log that cannot be read safely is not scored either: nothing is guessed.
  if (!loaded.ok) return { events: null, replay: null, replayProblems: loaded.problems, scored: null, serial }
  return { events: loaded.replay.events, replay: loaded.replay, replayProblems: [], scored: evaluateRun(loaded.replay.events), serial }
}

function focusOn(events: readonly GameEvent[] | null, seq: number, n: number): Focus | null {
  const event = events && Number.isInteger(seq) && seq >= 0 && seq < events.length ? events[seq] : undefined
  return event && event.seq === seq ? { seq, turn: event.turn, n } : null
}

export function RunResults({ initialSeed, initialPersonality = 'neutral', initialGhost = true, initialLogText, initialFocusSeq }: RunResultsProps) {
  const [seedText, setSeedText] = useState(String(initialSeed ?? 42))
  const [personality, setPersonality] = useState<PersonalityId>(initialPersonality)
  const [ghost, setGhost] = useState(initialGhost)
  const [logText, setLogText] = useState(initialLogText ?? '')
  const [loaded, setLoaded] = useState<Loaded | null>(() =>
    initialLogText !== undefined ? fromText(initialLogText, 1) : initialSeed !== undefined ? fromEvents(playRun(initialSeed, initialPersonality, initialGhost), 1) : null,
  )
  const [focus, setFocus] = useState<Focus | null>(() => (initialFocusSeq !== undefined && loaded ? focusOn(loaded.events, initialFocusSeq, 1) : null))
  const parsed = parseSeed(seedText)

  function submitRun(event: FormEvent) {
    event.preventDefault()
    if (!parsed.ok) return
    setLoaded((previous) => fromEvents(playRun(parsed.seed, personality, ghost), (previous?.serial ?? 0) + 1))
    setFocus(null)
  }
  function submitLog(event: FormEvent) {
    event.preventDefault()
    setLoaded((previous) => fromText(logText, (previous?.serial ?? 0) + 1))
    setFocus(null)
  }
  function showEvent(seq: number) {
    if (!loaded?.replay) return
    setFocus(focusOn(loaded.events, seq, (focus?.n ?? 0) + 1))
  }
  // Once the replay has re-rendered at the event's turn, bring the picked-out event itself into view. (Scrolling to
  // the replay's top left it below the maps, out of sight, at every window size.)
  useEffect(() => {
    if (focus) document.querySelector('#results-replay [data-highlight="true"]')?.scrollIntoView({ block: 'center' })
  }, [focus])

  return (
    <main className="dev-map run-viewer run-results">
      <header className="dev-map__header">
        <h1 className="dev-map__title">HAUNTED BENCH</h1>
        <p className="dev-map__subtitle">Run results · scored from the run&apos;s event log by the evidence-based scorer</p>
      </header>
      <div className="run-viewer__sources">
        <form className="panel-block" onSubmit={submitRun}>
          <label className="panel-block__title" htmlFor="results-seed">
            Run the built-in agent
          </label>
          <div className="seed-row">
            <input id="results-seed" type="text" inputMode="numeric" autoComplete="off" value={seedText} onChange={(event) => setSeedText(event.target.value)} aria-invalid={!parsed.ok} aria-describedby="results-seed-help" />
            <select aria-label="Personality" value={personality} onChange={(event) => setPersonality(event.target.value as PersonalityId)}>
              {PERSONALITY_IDS.map((id) => (
                <option key={id} value={id}>
                  {personalityLabel(id)}
                </option>
              ))}
            </select>
            <button type="submit" disabled={!parsed.ok}>
              Run and score
            </button>
          </div>
          <label className="choice">
            <input type="checkbox" checked={ghost} onChange={(event) => setGhost(event.target.checked)} />
            Ghost on (every rule, default settings)
          </label>
          <p id="results-seed-help" className={parsed.ok ? 'hint' : 'hint hint--error'} role={parsed.ok ? undefined : 'alert'}>
            {parsed.ok ? `Plays one run, then scores its log. Seed 0 to ${MAX_SEED}.` : parsed.message}
          </p>
        </form>
        <form className="panel-block" onSubmit={submitLog}>
          <label className="panel-block__title" htmlFor="results-log">
            Score a saved log
          </label>
          <textarea id="results-log" className="run-viewer__log" rows={3} value={logText} onChange={(event) => setLogText(event.target.value)} placeholder="Paste the text of a saved log here" spellCheck={false} />
          <div className="seed-row">
            <button type="submit" disabled={logText.trim() === ''}>
              Load and score
            </button>
          </div>
          <p className="hint">A damaged log is refused with reasons and not scored.</p>
        </form>
      </div>

      {loaded && !loaded.events && (
        <section className="run-viewer__problems" role="alert" aria-label="Problems with the log">
          <h2 className="replay__heading">This log cannot be read</h2>
          <ul>
            {loaded.replayProblems.map((problem, index) => (
              <li key={index}>{problem}</li>
            ))}
          </ul>
          <p className="hint">Nothing was scored, guessed or filled in.</p>
        </section>
      )}

      {loaded?.events && loaded.scored && <ResultsScreen key={loaded.serial} events={loaded.events} scored={loaded.scored} {...(loaded.replay ? { onShowEvent: showEvent } : {})} />}

      {loaded?.events && (
        <section id="results-replay" aria-label="Replay of this run">
          <h2 className="results__heading">Replay of this run</h2>
          {loaded.replay ? (
            <>
              <p className="hint run-results__replay-note" data-testid="replay-focus">
                {focus ? `Showing event #${focus.seq} on turn ${focus.turn}, picked out in the event list.` : 'Choose "Show in replay" on any evidence event to open it here.'}
              </p>
              <ReplayPlayer key={`${loaded.serial}-${focus?.n ?? 0}`} replay={loaded.replay} {...(focus ? { initialTurn: focus.turn, highlightSeq: focus.seq } : {})} />
            </>
          ) : (
            <div className="run-viewer__problems" role="alert">
              <p>This run can be scored, but not replayed:</p>
              <ul>
                {loaded.replayProblems.map((problem, index) => (
                  <li key={index}>{problem}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
      {!loaded && <p className="hint">Choose a seed, personality and ghost setting to run, or load a saved log, to see results.</p>}
    </main>
  )
}
