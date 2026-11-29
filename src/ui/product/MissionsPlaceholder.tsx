import { loadAgentProfile } from '../../storage/agentProfile'
import type { KeyValueStore } from '../../storage/storage'
import { ENTRANCE, REGISTER, hashFor } from '../routing/route'
import { AgentMark } from './AgentPreview'
import { PERSONALITY_INFO } from './personalityInfo'
import type { SessionAgent } from './registrationModel'
import './product.css'

// Where mission selection will be. For now it confirms who is registered and says plainly that the next screen is not
// built yet. The agent shown is this visit's, or the one saved on this device; nothing else.

export function MissionsPlaceholder({ store, session }: { readonly store: KeyValueStore | null; readonly session: SessionAgent | null }) {
  const saved = session ? null : loadAgentProfile(store)
  const profile = session?.profile ?? (saved?.status === 'loaded' ? saved.profile : null)
  return (
    <section className="register" aria-labelledby="missions-title" data-testid="missions-placeholder">
      <header className="register__header">
        <p className="entrance__kicker">Assignments</p>
        <h1 className="register__title" id="missions-title">
          Missions
        </h1>
      </header>
      {profile ? (
        <div className="registered" data-testid="registered-agent">
          <AgentMark colour={profile.look.colour} symbol={profile.look.symbol} />
          <div>
            <p className="registered__name">{profile.name}</p>
            <p className="hint">{PERSONALITY_INFO[profile.personality].name} personality</p>
            {session && !session.saved && (
              <p className="notice notice--warning" data-testid="unsaved-note">
                Not saved on this device. This agent will be forgotten when this page is closed.
              </p>
            )}
          </div>
        </div>
      ) : (
        <p className="notice notice--info" data-testid="no-agent">
          No agent is registered yet.
        </p>
      )}
      <div className="shell__placeholder">
        <p className="shell__placeholder-title">Mission selection is not built yet.</p>
        <p className="hint">The Null Archive will be offered here in the next stage.</p>
      </div>
      <div className="register__actions">
        <a className="button button--quiet" href={hashFor(REGISTER)}>
          {profile ? 'Change agent' : 'Register an agent'}
        </a>
        <a className="register__back" href={hashFor(ENTRANCE)}>
          Back to the entrance
        </a>
      </div>
    </section>
  )
}
