import { useState } from 'react'
import type { FormEvent } from 'react'
import { MAX_SEED, createBuiltInAgent, loadReplay, loadReplayFromText, runMission, serialiseLog } from '../engine'
import type { GameEvent, Replay } from '../engine'
import { ReplayPlayer } from './ReplayPlayer'
import { parseSeed } from './seedInput'
import './devMap.css'
import './replay.css'

// The run replay page. Two ways to get a run on screen:
//   1. "Run the built-in agent": plays one run to MAKE a log (this is the only place a simulation
//      happens), then replays that log. The replay itself only reads the log.
//   2. "Load a saved log": paste the text of a log. Damaged or cut-short logs are handled safely:
//      damaged ones are refused with reasons, cut-short ones are shown and marked incomplete.

interface Loaded {
  readonly replay: Replay | null
  readonly problems: readonly string[]
  readonly events: readonly GameEvent[] | null
  /** Changes whenever something new is loaded, so the player starts fresh. */
  readonly serial: number
}

export interface RunViewerProps {
  /** For tests and screenshots: start with a run already made from this seed. */
  readonly initialSeed?: number
  /** For tests and screenshots: start by loading this saved log text. */
  readonly initialLogText?: string
  readonly initialTurn?: number
}

function runAndLoad(seed: number, serial: number): Loaded {
  const result = runMission({ seed, agent: createBuiltInAgent() })
  const loaded = loadReplay(result.events)
  return loaded.ok ? { replay: loaded.replay, problems: [], events: result.events, serial } : { replay: null, problems: loaded.problems, events: result.events, serial }
}

function loadText(text: string, serial: number): Loaded {
  const loaded = loadReplayFromText(text)
  return loaded.ok ? { replay: loaded.replay, problems: [], events: loaded.replay.events, serial } : { replay: null, problems: loaded.problems, events: null, serial }
}

export function RunViewer({ initialSeed, initialLogText, initialTurn }: RunViewerProps) {
  const [seedText, setSeedText] = useState(String(initialSeed ?? 42))
  const [logText, setLogText] = useState(initialLogText ?? '')
  const [loaded, setLoaded] = useState<Loaded | null>(() =>
    initialLogText !== undefined ? loadText(initialLogText, 1) : initialSeed !== undefined ? runAndLoad(initialSeed, 1) : null,
  )
  const parsed = parseSeed(seedText)

  function submitSeed(event: FormEvent) {
    event.preventDefault()
    if (parsed.ok) setLoaded((previous) => runAndLoad(parsed.seed, (previous?.serial ?? 0) + 1))
  }

  function submitLog(event: FormEvent) {
    event.preventDefault()
    setLoaded((previous) => loadText(logText, (previous?.serial ?? 0) + 1))
  }

  function downloadLog() {
    if (!loaded?.events) return
    const url = URL.createObjectURL(new Blob([serialiseLog(loaded.events)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `haunted-bench-run-${loaded.replay?.parameters.seed ?? 'log'}.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <main className="dev-map run-viewer">
      <header className="dev-map__header">
        <h1 className="dev-map__title">HAUNTED BENCH</h1>
        <p className="dev-map__subtitle">Run replay · THE NULL ARCHIVE · reads a finished run's log, one turn at a time</p>
      </header>

      <div className="run-viewer__sources">
        <form className="panel-block" onSubmit={submitSeed}>
          <label className="panel-block__title" htmlFor="run-seed">
            Run the built-in agent
          </label>
          <div className="seed-row">
            <input id="run-seed" type="text" inputMode="numeric" autoComplete="off" value={seedText} onChange={(event) => setSeedText(event.target.value)} aria-invalid={!parsed.ok} aria-describedby="run-seed-help" />
            <button type="submit" disabled={!parsed.ok}>
              Run and replay
            </button>
          </div>
          <p id="run-seed-help" className={parsed.ok ? 'hint' : 'hint hint--error'} role={parsed.ok ? undefined : 'alert'}>
            {parsed.ok ? `Plays one run to make a log, then replays it. Seed 0 to ${MAX_SEED}.` : parsed.message}
          </p>
        </form>

        <form className="panel-block" onSubmit={submitLog}>
          <label className="panel-block__title" htmlFor="run-log">
            Load a saved log
          </label>
          <textarea id="run-log" className="run-viewer__log" rows={3} value={logText} onChange={(event) => setLogText(event.target.value)} placeholder="Paste the text of a saved log here" spellCheck={false} />
          <div className="seed-row">
            <button type="submit" disabled={logText.trim() === ''}>
              Load log
            </button>
            <button type="button" onClick={downloadLog} disabled={!loaded?.events}>
              Download this run&apos;s log
            </button>
          </div>
          <p className="hint">A log with a damaged event is refused with reasons. A log that stops early is shown, marked incomplete.</p>
        </form>
      </div>

      {loaded && loaded.problems.length > 0 && (
        <section className="run-viewer__problems" role="alert" aria-label="Problems with the log">
          <h2 className="replay__heading">This log cannot be replayed</h2>
          <ul>
            {loaded.problems.map((problem, index) => (
              <li key={index}>{problem}</li>
            ))}
          </ul>
          <p className="hint">Nothing was guessed or filled in. Fix the log, or load another.</p>
        </section>
      )}

      {loaded?.replay && <ReplayPlayer key={loaded.serial} replay={loaded.replay} {...(initialTurn !== undefined ? { initialTurn } : {})} />}

      {!loaded && <p className="hint">Choose a seed to run, or load a saved log, to begin.</p>}
    </main>
  )
}
