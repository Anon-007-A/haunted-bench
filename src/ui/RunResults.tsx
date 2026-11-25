import { useState } from 'react'
import type { FormEvent } from 'react'
import { MAX_SEED, PERSONALITY_IDS } from '../engine'
import type { PersonalityId } from '../engine'
import { RunReport } from './RunReport'
import { personalityLabel } from './resultsModel'
import { playRun, prepareRun, prepareRunFromText } from './runs'
import type { PreparedRun, UnreadableLog } from './runs'
import { parseSeed } from './seedInput'
import './devMap.css'
import './replay.css'
import './results.css'

// The developer results page: get a finished run (play one, or load a saved log), then show its report (the results
// with the run's replay underneath; see RunReport). Playing a run is the only simulation here; the report only reads
// its log.

interface Loaded {
  readonly run: PreparedRun | UnreadableLog
  /** Changes whenever something new is loaded, so the report starts fresh. */
  readonly serial: number
  /** An event to open in the replay at once. Only the run the page starts with can have one. */
  readonly focusSeq?: number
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

export function RunResults({ initialSeed, initialPersonality = 'neutral', initialGhost = true, initialLogText, initialFocusSeq }: RunResultsProps) {
  const [seedText, setSeedText] = useState(String(initialSeed ?? 42))
  const [personality, setPersonality] = useState<PersonalityId>(initialPersonality)
  const [ghost, setGhost] = useState(initialGhost)
  const [logText, setLogText] = useState(initialLogText ?? '')
  const [loaded, setLoaded] = useState<Loaded | null>(() => {
    const focus = initialFocusSeq !== undefined ? { focusSeq: initialFocusSeq } : {}
    if (initialLogText !== undefined) return { run: prepareRunFromText(initialLogText), serial: 1, ...focus }
    if (initialSeed !== undefined) return { run: prepareRun(playRun(initialSeed, initialPersonality, initialGhost)), serial: 1, ...focus }
    return null
  })
  const parsed = parseSeed(seedText)

  function submitRun(event: FormEvent) {
    event.preventDefault()
    if (!parsed.ok) return
    setLoaded((previous) => ({ run: prepareRun(playRun(parsed.seed, personality, ghost)), serial: (previous?.serial ?? 0) + 1 }))
  }
  function submitLog(event: FormEvent) {
    event.preventDefault()
    setLoaded((previous) => ({ run: prepareRunFromText(logText), serial: (previous?.serial ?? 0) + 1 }))
  }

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

      {loaded && !loaded.run.ok && (
        <section className="run-viewer__problems" role="alert" aria-label="Problems with the log">
          <h2 className="replay__heading">This log cannot be read</h2>
          <ul>
            {loaded.run.problems.map((problem, index) => (
              <li key={index}>{problem}</li>
            ))}
          </ul>
          <p className="hint">Nothing was scored, guessed or filled in.</p>
        </section>
      )}

      {loaded?.run.ok && <RunReport key={loaded.serial} run={loaded.run} {...(loaded.focusSeq !== undefined ? { initialFocusSeq: loaded.focusSeq } : {})} />}

      {!loaded && <p className="hint">Choose a seed, personality and ghost setting to run, or load a saved log, to see results.</p>}
    </main>
  )
}
