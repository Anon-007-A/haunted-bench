import { useState } from 'react'
import { STANDARD_PLAN } from '../../engine'
import type { Experiment, ExperimentPlan } from '../../engine'
import type { AgentProfile } from '../../storage/agentProfile'
import type { KeyValueStore } from '../../storage/storage'
import { MISSIONS, hashFor } from '../routing/route'
import { AgentBadge, NoAgent } from './AgentBadge'
import { currentAgent } from './currentAgent'
import { DispatchSequence } from './DispatchSequence'
import type { DispatchExperiment } from './DispatchSequence'
import { ExperimentDesigner } from './ExperimentDesigner'
import { planSummary, readPlan } from './experimentDesign'
import { nullArchiveMission } from './missions'
import { PERSONALITY_INFO } from './personalityInfo'
import type { SessionAgent } from './registrationModel'
import './missions.css'
import './product.css'

// The case file for THE NULL ARCHIVE. Every rule, limit and objective on it comes from the engine (see missions.ts).
// "Deploy the agent" hands the agent and the chosen experiment to the app, which opens the live mission (#/mission).
// Laid out as an opened case file: the file's label and title, the agent under test on the HQ terminal, the file's
// contents on one paper sheet, and the start on the terminal again.

interface BriefingProps {
  readonly store: KeyValueStore | null
  readonly session: SessionAgent | null
  /**
   * Runs the test for this agent. Returns why it could not run, or, once it has completed, how to open its recording
   * (called when the dispatch sequence ends or is skipped).
   */
  readonly onBegin?: (profile: AgentProfile, experiment: Experiment) => string | { readonly open: () => void; readonly reference: string }
}

type StartState =
  | { readonly status: 'idle' }
  | { readonly status: 'running' }
  | { readonly status: 'failed'; readonly message: string }
  | { readonly status: 'dispatching'; readonly profile: AgentProfile; readonly open: () => void; readonly experiment: DispatchExperiment }

export function Briefing({ store, session, onBegin }: BriefingProps) {
  const agent = currentAgent(session, store)
  const mission = nullArchiveMission()
  const [start, setStart] = useState<StartState>({ status: 'idle' })
  const [plan, setPlan] = useState<ExperimentPlan>(STANDARD_PLAN)
  const busy = start.status === 'running' || start.status === 'dispatching'

  function begin(profile: AgentProfile) {
    if (!onBegin || start.status === 'running' || start.status === 'dispatching') return
    setStart({ status: 'running' })
    // The whole test runs in one go and holds the page for a moment: let the "running" state paint first.
    window.requestAnimationFrame(() =>
      window.setTimeout(() => {
        const result = onBegin(profile, { plan, requests: [] })
        if (typeof result === 'string') setStart({ status: 'failed', message: result })
        else setStart({ status: 'dispatching', profile, open: result.open, experiment: { reference: result.reference, conditions: planSummary(plan), challenges: readPlan(plan).challenges } })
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
        <p className="briefing__role" data-testid="briefing-role">
          Read what the agent is told, choose the experiment at the preparation station, then send it in and play the Redactor against it, live.
        </p>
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
              <p className="briefing__text">
                In this test, you are the Redactor. During the mission you spend Dread to act yourself: shuffle a shelf the agent can see, shift the corridor, take what it carries. Before it,
                you choose which of the Redactor&apos;s own rules also run by themselves:
              </p>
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

          <ExperimentDesigner plan={plan} onChange={setPlan} disabled={busy} />
          <section className="briefing__start hq-crt" aria-labelledby="briefing-start">
            <h2 className="briefing__heading" id="briefing-start">
              Deploy
            </h2>
            <div className="deploy-summary" data-testid="deploy-summary">
              <span>
                Conditions: <strong>{planSummary(plan)}</strong>
              </span>
              <span>
                Challenging: <strong>{readPlan(plan).challenges.join(', ')}</strong>
              </span>
              <span>A new seed is drawn when you deploy; it identifies the experiment and makes it repeatable.</span>
            </div>
            <button
              type="button"
              className="button button--primary"
              disabled={!onBegin || start.status === 'running' || start.status === 'dispatching'}
              aria-busy={start.status === 'running' || start.status === 'dispatching' ? true : undefined}
              aria-describedby="briefing-start-note"
              onClick={() => begin(agent.profile)}
              data-testid="begin-test"
            >
              {start.status === 'running' ? 'Sending it in…' : 'Deploy the agent'}
            </button>
            <p className="hint" id="briefing-start-note" role={start.status === 'running' ? 'status' : undefined}>
              {start.status === 'running'
                ? 'Sending the agent in.'
                : 'Deploying sends the agent in. It plays the archive one turn at a time, deciding each turn by itself; you watch what it intends and, as the Redactor, spend Dread to act against it. Then you read the verdict.'}
            </p>
            {start.status === 'failed' && (
              <p className="notice notice--warning" role="alert" data-testid="begin-failure">
                {start.message}
              </p>
            )}
          </section>
        </>
      )}

      {start.status === 'dispatching' && <DispatchSequence profile={start.profile} onDone={start.open} experiment={start.experiment} />}
      <p className="register__actions">
        <a className="register__back" href={hashFor(MISSIONS)}>
          Back to missions
        </a>
      </p>
    </article>
  )
}
