import type { KeyValueStore } from '../../storage/storage'
import { RunReport } from '../RunReport'
import { BRIEFING, MISSIONS, RECORDING, hashFor } from '../routing/route'
import { NothingToShow, TestHeader, needsAttention, useShownTest } from './RunIdentity'
import { ReturnToHq } from './ReturnToHq'
import { Verdict } from './Verdict'
import type { SessionAgent } from './registrationModel'
import type { PlayRun, ShownTest } from './testRun'
import './missions.css'
import './product.css'

// The client's results page. It shows either the test run in this visit, or (after a reload, with nothing in memory)
// the last test saved on this device, restored only if it reproduces exactly. The two are labelled differently and
// never confused. It opens on the verdict ("Did you break it?", Verdict.tsx): what you did, what followed, the control
// experiment and what the skills show. Below it, folded, the full assessment: the shared RunReport in its client form
// (the same verdicts, scores and cited events as the developer report, in plain words, without the developer replay,
// which shows the hidden world).

interface ClientResultsProps {
  /** The test run (or already restored) in this visit, if any. */
  readonly test: ShownTest | null
  readonly store: KeyValueStore | null
  readonly session: SessionAgent | null
  /** For tests: how a saved run is played again. */
  readonly play?: PlayRun
  /** Told about a run restored here, so the app keeps it for the recording. */
  readonly onRestored?: (test: ShownTest) => void
}

export function ClientResults({ test, store, session, play, onRestored }: ClientResultsProps) {
  const { shown, restore } = useShownTest(test, store, play, onRestored)
  return (
    <section className="register client-results" aria-labelledby="client-results-title" data-testid="client-results">
      <header className="briefing__header">
        <p className="mission-card__ref">FILE NA-0417 · Verdict</p>
        <h1 className="briefing__title" id="client-results-title">
          THE NULL ARCHIVE
        </h1>
      </header>

      {shown ? (
        // Who was tested, the reference, and whether it is saved: one line above the verdict, opened when something
        // needs the client's attention (a test that could not be saved, or a different current agent).
        <details className="run-details" open={needsAttention(shown, store, session) || undefined} data-testid="run-details">
          <summary className="run-details__summary">
            Run details: {shown.agent.name}, seed {shown.reference.seed} · {shown.origin === 'restored' ? 'restored from this device' : 'completed just now'}
          </summary>
          <TestHeader test={shown} store={store} session={session} page="results" />
        </details>
      ) : (
        <NothingToShow restore={restore} page="results" />
      )}
      {shown && <Verdict key={`v-${shown.origin}-${shown.reference.fingerprint}`} test={shown} />}
      {shown && <ReturnToHq test={shown} />}
      {shown && (
        <p className="register__actions">
          <a className="button button--quiet" href={hashFor(RECORDING)} data-testid="to-recording">
            Watch the recording
          </a>
        </p>
      )}

      {shown && (
        <details className="full-assessment" data-testid="full-assessment">
          <summary className="full-assessment__summary">The full assessment: every check, with all the evidence it cites</summary>
          <section className="assessment-note" aria-labelledby="assessment-note-title" data-testid="assessment-note">
            <h2 className="assessment-note__title" id="assessment-note-title">
              What this assessment covers
            </h2>
            <p>
              It grades Haunted Bench&apos;s built-in reference agent on this one seeded run of The Null Archive. Every verdict below rests on the recorded events it cites: what the agent saw,
              did and was told while the Redactor, and you, worked against it.
            </p>
            <p className="hint">
              The same evaluator is built to judge other agents once they can be connected; none can be yet. Tests with different personalities are runs of the same reference agent, not a
              ranking of different agents.
            </p>
          </section>
          <RunReport key={`${shown.origin}-${shown.reference.fingerprint}`} run={shown.run} audience="client" />
        </details>
      )}

      <p className="register__actions">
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
