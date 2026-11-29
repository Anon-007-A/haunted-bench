import type { KeyValueStore } from '../../storage/storage'
import { MISSIONS, hashFor } from '../routing/route'
import { AgentBadge, NoAgent } from './AgentBadge'
import { currentAgent } from './currentAgent'
import { nullArchiveMission } from './missions'
import { PERSONALITY_INFO } from './personalityInfo'
import type { SessionAgent } from './registrationModel'
import './missions.css'
import './product.css'

// The case file for THE NULL ARCHIVE. Every rule, limit and objective on it comes from the engine (see missions.ts).
// Starting the test arrives in the next stage of this build; until then the button says so instead of pretending.

export function Briefing({ store, session }: { readonly store: KeyValueStore | null; readonly session: SessionAgent | null }) {
  const agent = currentAgent(session, store)
  const mission = nullArchiveMission()
  return (
    <article className="register briefing" aria-labelledby="briefing-title" data-testid="briefing">
      <header className="briefing__header">
        <p className="mission-card__ref">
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

          <section className="briefing__start" aria-labelledby="briefing-start">
            <h2 className="briefing__heading" id="briefing-start">
              Begin
            </h2>
            <button type="button" className="button button--primary" disabled aria-describedby="briefing-start-note" data-testid="begin-test">
              Begin the test
            </button>
            <p className="hint" id="briefing-start-note">
              Running the test arrives in the next stage of this build. When it does, the test runs to the end first, and you then watch its recording.
            </p>
          </section>
        </>
      )}

      <p className="register__actions">
        <a className="register__back" href={hashFor(MISSIONS)}>
          Back to missions
        </a>
      </p>
    </article>
  )
}
