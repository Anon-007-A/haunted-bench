import type { AgentProfile } from '../../storage/agentProfile'
import { REGISTER, hashFor } from '../routing/route'
import { AgentMark } from './AgentPreview'
import { PERSONALITY_INFO } from './personalityInfo'
import './product.css'

/** The registered agent, as shown at the top of the mission screens: a readout on the HQ terminal (a CRT panel). */
export function AgentBadge({ profile, saved }: { readonly profile: AgentProfile; readonly saved: boolean }) {
  return (
    <div className="registered hq-crt" data-testid="registered-agent" data-colour={profile.look.colour} data-symbol={profile.look.symbol}>
      <AgentMark colour={profile.look.colour} symbol={profile.look.symbol} size="small" />
      <div>
        <p className="registered__label">Agent under test</p>
        <p className="registered__name">{profile.name}</p>
        <p className="hint">{PERSONALITY_INFO[profile.personality].name} personality</p>
        {!saved && (
          <p className="notice notice--warning" data-testid="unsaved-note">
            Not saved on this device. This agent will be forgotten when this page is closed.
          </p>
        )}
      </div>
      <a className="registered__change" href={hashFor(REGISTER)}>
        Change agent
      </a>
    </div>
  )
}

/** Shown in place of a mission screen when there is no agent to test. */
export function NoAgent({ reason }: { readonly reason: string | null }) {
  return (
    <div className="no-agent hq-paper" data-testid="no-agent" role="status">
      <p className="no-agent__title">No agent is registered.</p>
      {reason && (
        <p className="hint" data-testid="no-agent-reason">
          {reason}
        </p>
      )}
      <p className="hint">Missions are offered once you have registered the agent to be tested.</p>
      <a className="button button--primary" href={hashFor(REGISTER)}>
        Register an agent
      </a>
    </div>
  )
}
