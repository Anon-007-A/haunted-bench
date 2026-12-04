import { useEffect, useState } from 'react'
import type { KeyValueStore } from '../../storage/storage'
import { AgentMark } from './AgentPreview'
import { currentAgent } from './currentAgent'
import { PERSONALITY_INFO } from './personalityInfo'
import type { SessionAgent } from './registrationModel'
import { experimentReference, restoreLastRun } from './testRun'
import type { PlayRun, RestoreResult, ShownTest } from './testRun'
import './missions.css'
import './product.css'

// What the results page and the recording share: which run is shown (the one from this visit, or the last one saved on
// this device, restored only if it reproduces exactly), and an honest header about it. A restored run is always
// labelled as restored, never as just completed, and never borrows the current agent's appearance.

export type Page = 'results' | 'recording'

/**
 * The run to show: this visit's, else the last saved one (looked for once). A restored run is handed to `onRestored`,
 * so the app keeps it and the other page does not play it again.
 */
export function useShownTest(test: ShownTest | null, store: KeyValueStore | null, play?: PlayRun, onRestored?: (test: ShownTest) => void) {
  const [restore] = useState<RestoreResult | null>(() => (test ? null : restoreLastRun(store, play)))
  useEffect(() => {
    if (restore?.status === 'restored') onRestored?.(restore.test)
  }, [restore, onRestored])
  return { shown: test ?? (restore?.status === 'restored' ? restore.test : null), restore }
}

const ORIGIN_TEXT: Record<Page, Record<ShownTest['origin'], string>> = {
  results: {
    completed: 'Test completed just now. The engine ran the whole test before this page was shown.',
    restored:
      'Restored from this device: the last test saved here. It was played again from its saved settings and matches the saved record exactly. If a later test could not be saved, this is not that test.',
  },
  recording: {
    completed: 'A recording of the test completed just now. The engine ran the whole test to its end before this recording began; nothing in it is happening now.',
    restored:
      'A recording restored from this device: the last test saved here, played again from its saved settings and matching the saved record exactly. If a later test could not be saved, this is not that test.',
  },
}

/** Where the run came from, whose it is, and whether it is kept on this device. */
export function TestHeader({ test, store, session, page }: { readonly test: ShownTest; readonly store: KeyValueStore | null; readonly session: SessionAgent | null; readonly page: Page }) {
  const { agent, reference } = test
  const now = currentAgent(session, store)
  const differs = now.status === 'found' && (now.profile.name !== agent.name || now.profile.personality !== agent.personality)
  return (
    <div className="run-origin" data-testid="run-origin" data-origin={test.origin}>
      <p className="run-origin__line" data-testid="origin-text">
        {ORIGIN_TEXT[page][test.origin]}
      </p>

      <div className="registered" data-testid="run-agent">
        {agent.look ? <AgentMark colour={agent.look.colour} symbol={agent.look.symbol} size="small" /> : <span className="agent-placeholder" aria-hidden="true" data-testid="look-placeholder" />}
        <div>
          <p className="registered__label">Agent tested</p>
          <p className="registered__name">{agent.name}</p>
          <p className="hint">{PERSONALITY_INFO[agent.personality].name} personality</p>
          {!agent.look && (
            <p className="hint" data-testid="look-not-recorded">
              The agent&apos;s appearance is not saved with a test, so it is not shown here: the plain outline stands in for it.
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
        Test reference: experiment {experimentReference(reference.seed)}, seed {reference.seed}{reference.ghost ? '' : ', with the Redactor off'}.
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

/** Shown when there is no run: why, in plain words. */
export function NothingToShow({ restore, page }: { readonly restore: RestoreResult | null; readonly page: Page }) {
  const what = page === 'results' ? 'assessment' : 'recording'
  const text = (() => {
    switch (restore?.status) {
      case 'none':
      case undefined:
        return `There is no test to show yet. Run a test from the mission briefing to see its ${what} here.`
      case 'unavailable':
        return `This browser is not letting Haunted Bench keep anything on this device, so no earlier test can be restored. Run a new test to see its ${what}.`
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
      <p className="no-agent__title">No {what} to show.</p>
      <p className="hint" data-testid="no-results-reason">
        {text}
      </p>
    </div>
  )
}

/** True when the run's header carries a warning the client should see without opening it. */
export function needsAttention(test: ShownTest, store: KeyValueStore | null, session: SessionAgent | null): boolean {
  if (test.origin === 'completed' && test.save.status !== 'saved') return true
  const now = currentAgent(session, store)
  return now.status === 'found' && (now.profile.name !== test.agent.name || now.profile.personality !== test.agent.personality)
}
