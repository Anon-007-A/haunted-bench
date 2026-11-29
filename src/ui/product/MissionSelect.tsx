import type { KeyValueStore } from '../../storage/storage'
import { BRIEFING, ENTRANCE, hashFor } from '../routing/route'
import { AgentBadge, NoAgent } from './AgentBadge'
import { currentAgent } from './currentAgent'
import { MISSION_CATALOGUE } from './missions'
import type { SessionAgent } from './registrationModel'
import './missions.css'
import './product.css'

// The assignments board: the registered agent, and the missions it can be sent on (one, for now). Without an agent,
// it says so and points to registration instead of offering a mission.
// Each mission is a case file: a folder tab with its file reference, the case's status stamped on the sheet.
// The agent under test is shown on a CRT readout (AgentBadge).

export function MissionSelect({ store, session }: { readonly store: KeyValueStore | null; readonly session: SessionAgent | null }) {
  const agent = currentAgent(session, store)
  return (
    <section className="register missions hq-page" aria-labelledby="missions-title" data-testid="mission-select">
      <header className="register__header">
        <p className="entrance__kicker">Assignments</p>
        <h1 className="register__title" id="missions-title">
          Choose a mission
        </h1>
      </header>

      {agent.status === 'found' ? (
        <>
          <AgentBadge profile={agent.profile} saved={agent.saved} />
          <ul className="mission-list" aria-label="Missions">
            {MISSION_CATALOGUE.map((mission) => (
              <li key={mission.missionId} className="mission-card" data-mission={mission.missionId}>
                <p className="mission-card__ref hq-tab hq-tab--folder">{mission.fileReference}</p>
                <div className="mission-card__file hq-paper">
                  <h2 className="mission-card__title">{mission.title}</h2>
                  <p className="mission-card__status hq-stamp">Open</p>
                  <p className="mission-card__location">{mission.location}</p>
                  <p className="mission-card__premise">{mission.premise}</p>
                  <a className="button button--primary" href={hashFor(BRIEFING)} data-testid="open-briefing">
                    Read the briefing
                  </a>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <NoAgent reason={agent.status === 'unreadable' ? agent.text : null} />
      )}

      <p className="register__actions">
        <a className="register__back" href={hashFor(ENTRANCE)}>
          Back to the entrance
        </a>
      </p>
    </section>
  )
}
