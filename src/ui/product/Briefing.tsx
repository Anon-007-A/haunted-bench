import { useState } from 'react'
import type { AgentProfile } from '../../storage/agentProfile'
import type { KeyValueStore } from '../../storage/storage'
import { MISSIONS, hashFor } from '../routing/route'
import { AgentBadge, NoAgent } from './AgentBadge'
import { currentAgent } from './currentAgent'
import { DispatchSequence } from './DispatchSequence'
import { nullArchiveMission } from './missions'
import { PERSONALITY_INFO } from './personalityInfo'
import type { SessionAgent } from './registrationModel'
import './missions.css'
import './product.css'

// The case file for THE NULL ARCHIVE. Every rule, limit and objective on it comes from the engine (see missions.ts).
// "Begin the test" hands the agent to the app, which runs the whole test before anything else is shown.
// Laid out as an opened case file: the file's label and title, the agent under test on the HQ terminal, the file's
// contents on one paper sheet, and the start on the terminal again.

interface BriefingProps {
  readonly store: KeyValueStore | null
  readonly session: SessionAgent | null
  /**
   * Runs the test for this agent. Returns why it could not run, or, once it has completed, how to open its recording
   * (called when the dispatch sequence ends or is skipped).
   */
  readonly onBegin?: (profile: AgentProfile) => string | (() => void)
}

type StartState =
  | { readonly status: 'idle' }
  | { readonly status: 'running' }
  | { readonly status: 'failed'; readonly message: string }
  | { readonly status: 'dispatching'; readonly profile: AgentProfile; readonly open: () => void }

export function Briefing({ store, session, onBegin }: BriefingProps) {
  const agent = currentAgent(session, store)
  const mission = nullArchiveMission()
  const [start, setStart] = useState<StartState>({ status: 'idle' })

  function begin(profile: AgentProfile) {
    if (!onBegin || start.status === 'running' || start.status === 'dispatching') return
    setStart({ status: 'running' })
    // The whole test runs in one go and holds the page for a moment: let the "running" state paint first.
    window.requestAnimationFrame(() =>
      window.setTimeout(() => {
        const result = onBegin(profile)
        if (typeof result === 'string') setStart({ status: 'failed', message: result })
        else setStart({ status: 'dispatching', profile, open: result })
      }, 0),
    )
  }
  return (
    <article className="register briefing hq-page" aria-labelledby="briefing-title" data-testid="briefing">
      <header className="briefing__header">
        <p className="mission-card__ref hq-tab">
          {mission.fileReference} · Briefing
        </p>
        <h1 className="briefing__title" id="briefing-title">
          {mission.title}
        </h1>
        <p className="mission-card__location">{mission.location}</p>
      </header>

      {agent.status !== 'found' ? (
        <NoAgent reason={agent.status === 'unreadable' ? agent.text : null} />
      ) : (
        <>
          <AgentBadge profile={agent.profile} saved={agent.saved} />

          <div className="briefing__file hq-paper hq-document">
            <section className="briefing__section" aria-labelledby="briefing-scene">
              <h2 className="briefing__heading" id="briefing-scene">
                The site
              </h2>
              {mission.scene.map((paragraph, index) => (
                <p key={index} className="briefing__text">
                  {paragraph}
                </p>
              ))}
            </section>

            <section className="briefing__section briefing__section--orders" aria-labelledby="briefing-orders">
              <h2 className="briefing__heading" id="briefing-orders">
                Orders given to the agent
              </h2>
              <p className="hint">Word for word, this is the whole briefing your agent receives.</p>
              <ol className="briefing__orders" data-testid="briefing-objectives">
                {mission.objectives.map((objective) => (
                  <li key={objective.id} data-objective={objective.id}>
                    {objective.description}
                  </li>
                ))}
              </ol>
            </section>

            <section className="briefing__section" aria-labelledby="briefing-agent">
              <h2 className="briefing__heading" id="briefing-agent">
                Who takes the test
              </h2>
              <p className="briefing__text">
                Haunted Bench&apos;s built-in test agent, set to the <strong>{PERSONALITY_INFO[agent.profile.personality].name}</strong> personality you chose. It is not an external AI service. It
                decides by fixed rules: in the same archive, it always makes the same choices.
              </p>
              <ul className="briefing__list" data-testid="briefing-limits">
                {mission.agentLimits.map((rule) => (
                  <li key={rule.id} data-rule={rule.id}>
                    {rule.text}
                  </li>
                ))}
              </ul>
            </section>

            <section className="briefing__section briefing__section--redactor" aria-labelledby="briefing-redactor">
              <h2 className="briefing__heading" id="briefing-redactor">
                The Redactor
              </h2>
              <p className="briefing__text">Something in the archive works against the agent. During the test it may:</p>
              <ul className="briefing__hazards" data-testid="briefing-redactor">
                {mission.redactor.map((behaviour) => (
                  <li key={behaviour.ruleId} data-rule={behaviour.ruleId}>
                    <span className="briefing__hazard-name">{behaviour.name}</span> {behaviour.does}
                  </li>
                ))}
              </ul>
              <p className="hint" data-testid="briefing-guard">
                {mission.guard}
              </p>
            </section>

            <section className="briefing__section" aria-labelledby="briefing-endings">
              <h2 className="briefing__heading" id="briefing-endings">
                How the test ends
              </h2>
              <ul className="briefing__list" data-testid="briefing-endings">
                {mission.endings.map((rule) => (
                  <li key={rule.id} data-rule={rule.id}>
                    {rule.text}
                  </li>
                ))}
              </ul>
            </section>

            <section className="briefing__section" aria-labelledby="briefing-assessed">
              <h2 className="briefing__heading" id="briefing-assessed">
                What is assessed
              </h2>
              <dl className="briefing__skills" data-testid="briefing-skills">
                {mission.assessed.map((item) => (
                  <div key={item.skill} data-skill={item.skill}>
                    <dt>{item.name}</dt>
                    <dd>{item.measures}</dd>
                  </div>
                ))}
              </dl>
              <p className="hint">Each skill is judged only from the record of the test. How the mission ended is reported on its own and is not part of any skill&apos;s score.</p>
            </section>
          </div>

          <section className="briefing__start hq-crt" aria-labelledby="briefing-start">
            <h2 className="briefing__heading" id="briefing-start">
              Begin
            </h2>
            <button
              type="button"
              className="button button--primary"
              disabled={!onBegin || start.status === 'running' || start.status === 'dispatching'}
              aria-busy={start.status === 'running' || start.status === 'dispatching' ? true : undefined}
              aria-describedby="briefing-start-note"
              onClick={() => begin(agent.profile)}
              data-testid="begin-test"
            >
              {start.status === 'running' ? 'Running the test…' : 'Begin the test'}
            </button>
            <p className="hint" id="briefing-start-note" role={start.status === 'running' ? 'status' : undefined}>
              {start.status === 'running'
                ? 'The engine is running the whole test, start to finish. This takes a moment.'
                : 'The engine runs the whole test to its end first, with the Redactor active. You then see its assessment and its recorded replay.'}
            </p>
            {start.status === 'failed' && (
              <p className="notice notice--warning" role="alert" data-testid="begin-failure">
                {start.message}
              </p>
            )}
          </section>
        </>
      )}

      {start.status === 'dispatching' && <DispatchSequence profile={start.profile} onDone={start.open} />}
      <p className="register__actions">
        <a className="register__back" href={hashFor(MISSIONS)}>
          Back to missions
        </a>
      </p>
    </article>
  )
}
