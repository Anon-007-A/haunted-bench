import { useState } from 'react'
import type { KeyValueStore } from '../../storage/storage'
import { RunReport } from '../RunReport'
import { BRIEFING, MISSIONS, hashFor } from '../routing/route'
import { AgentMark } from './AgentPreview'
import { currentAgent } from './currentAgent'
import type { SessionAgent } from './registrationModel'
import { PERSONALITY_INFO } from './personalityInfo'
import { restoreLastRun } from './testRun'
import type { PlayRun, RestoreResult, ShownTest } from './testRun'
import './missions.css'
import './product.css'

// The client's results page. It shows either the test just run in this page, or (after a reload, with nothing in
// memory) the last test saved on this device, restored only if it reproduces exactly. The two are labelled
// differently and never confused. The assessment itself is the shared RunReport, unchanged.

interface ClientResultsProps {
  /** The test run in this page, if any. */
  readonly test: ShownTest | null
  readonly store: KeyValueStore | null
  readonly session: SessionAgent | null
  /** For tests: how a saved run is played again. */
  readonly play?: PlayRun
}

export function ClientResults({ test, store, session, play }: ClientResultsProps) {
  // Only when nothing was run in this page: look for the last saved test, once.
  const [restore] = useState<RestoreResult | null>(() => (test ? null : restoreLastRun(store, play)))
  const shown = test ?? (restore?.status === 'restored' ? restore.test : null)

  return (
    <section className="register client-results" aria-labelledby="client-results-title" data-testid="client-results">
      <header className="briefing__header">
        <p className="mission-card__ref">FILE NA-0417 · Assessment</p>
        <h1 className="briefing__title" id="client-results-title">
          THE NULL ARCHIVE
        </h1>
      </header>

      {shown ? <TestHeader test={shown} store={store} session={session} /> : <NothingToShow restore={restore} />}

      {shown && <RunReport key={`${shown.origin}-${shown.reference.fingerprint}`} run={shown.run} />}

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

/** Where the run came from, whose it is, and whether it is kept on this device. */
function TestHeader({ test, store, session }: { readonly test: ShownTest; readonly store: KeyValueStore | null; readonly session: SessionAgent | null }) {
  const { agent, reference } = test
  const now = currentAgent(session, store)
  const differs = now.status === 'found' && (now.profile.name !== agent.name || now.profile.personality !== agent.personality)
  return (
    <div className="run-origin" data-testid="run-origin" data-origin={test.origin}>
      {test.origin === 'completed' ? (
        <p className="run-origin__line" data-testid="origin-text">
          Test completed just now. The engine ran the whole test before this page was shown.
        </p>
      ) : (
        <p className="run-origin__line" data-testid="origin-text">
          Restored from this device: the last test saved here. It was played again from its saved settings and matches the saved record exactly. If a later test could not be saved, this is not
          that test.
        </p>
      )}

      <div className="registered" data-testid="run-agent">
        {agent.look && <AgentMark colour={agent.look.colour} symbol={agent.look.symbol} size="small" />}
        <div>
          <p className="registered__label">Agent tested</p>
          <p className="registered__name">{agent.name}</p>
          <p className="hint">{PERSONALITY_INFO[agent.personality].name} personality</p>
          {!agent.look && (
            <p className="hint" data-testid="look-not-recorded">
              The agent&apos;s appearance is not saved with a test, so it is not shown here.
            </p>
          )}
        </div>
      </div>
      {differs && now.status === 'found' && (
        <p className="notice notice--info" data-testid="different-agent">
          This test was run for {agent.name} ({PERSONALITY_INFO[agent.personality].name}). Your current agent is {now.profile.name} ({PERSONALITY_INFO[now.profile.personality].name}).
        </p>
      )}

      <p className="hint" data-testid="test-reference">
        Test reference: seed {reference.seed}, Ghost Director {reference.ghost ? 'on' : 'off'}.
      </p>

      {test.origin === 'completed' &&
        (test.save.status === 'saved' ? (
          <p className="notice notice--info" data-testid="save-state">
            Saved on this device. Reloading this page will restore this test.
          </p>
        ) : (
          <div className="notice notice--warning" role="alert" data-testid="save-state">
            <p>{test.save.message}</p>
            <p>This test exists only in this page and will be gone after a reload. Any test saved here earlier is kept, and a reload would show that one instead, marked as restored.</p>
          </div>
        ))}
    </div>
  )
}

function NothingToShow({ restore }: { readonly restore: RestoreResult | null }) {
  const text = (() => {
    switch (restore?.status) {
      case 'none':
      case undefined:
        return 'There is no test to show yet. Run a test from the mission briefing to see its assessment here.'
      case 'unavailable':
        return 'This browser is not letting Haunted Bench keep anything on this device, so no earlier test can be restored. Run a new test to see an assessment.'
      case 'unreadable':
        return restore.problem.kind === 'unsupportedVersion'
          ? 'A saved test was found, but it was saved in a format this version does not read, so it is not shown.'
          : restore.problem.kind === 'storage'
            ? 'A saved test could not be read from this device, so it is not shown.'
            : 'A saved test was found, but it is damaged or not valid, so it is not shown.'
      case 'mismatch':
        return 'A saved test was found, but playing its saved settings again no longer reproduces the saved record exactly (the software may have changed since). It is not shown, rather than show a different test in its place.'
      case 'failed':
        return 'A saved test was found, but it could not be played again, so it is not shown.'
      case 'restored':
        return ''
    }
  })()
  return (
    <div className="no-agent" role="status" data-testid="no-results" data-restore={restore?.status ?? 'none'}>
      <p className="no-agent__title">No assessment to show.</p>
      <p className="hint" data-testid="no-results-reason">
        {text}
      </p>
    </div>
  )
}
