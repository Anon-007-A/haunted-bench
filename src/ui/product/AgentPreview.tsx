import type { CSSProperties } from 'react'
import type { PersonalityId } from '../../engine'
import type { AgentColour, AgentSymbol } from '../../storage/agentProfile'
import { CourierSprite } from '../sprites/CourierSprite'
import { COLOUR_LABELS, SYMBOL_LABELS, colourValue } from './agentLooks'
import { PERSONALITY_INFO } from './personalityInfo'
import './agentLooks.css'

/** The agent's mark: a placeholder shape in its colour. Replaceable by a sprite without changing any caller. */
export function AgentMark({ colour, symbol, size = 'large' }: { readonly colour: AgentColour; readonly symbol: AgentSymbol; readonly size?: 'large' | 'small' }) {
  const style = { '--agent-colour': colourValue(colour) } as CSSProperties
  return <span className={`agent-mark agent-mark--${symbol} agent-mark--${size}`} style={style} data-colour={colour} data-symbol={symbol} aria-hidden="true" />
}

interface AgentPreviewProps {
  readonly name: string
  readonly personality: PersonalityId
  readonly colour: AgentColour
  readonly symbol: AgentSymbol
}

/** The operative's identity card: the courier in its chosen coat and pin, and how it will be filed, updated as the form changes. */
export function AgentPreview({ name, personality, colour, symbol }: AgentPreviewProps) {
  const shownName = name.trim()
  return (
    <figure className="agent-card" data-testid="agent-preview" data-colour={colour} data-symbol={symbol} data-personality={personality} aria-label="Preview of your agent">
      <p className="agent-card__heading">Operative identity card</p>
      <div className="agent-card__portrait agent-card__portrait--courier">
        <CourierSprite look={{ colour, symbol }} scale={3} />
      </div>
      <figcaption>
        <dl className="agent-card__facts">
          <dt>Name</dt>
          <dd className={shownName ? undefined : 'agent-card__blank'} data-testid="preview-name">
            {shownName || 'not yet named'}
          </dd>
          <dt>Personality</dt>
          <dd data-testid="preview-personality">{PERSONALITY_INFO[personality].name}</dd>
          <dt>Appearance</dt>
          <dd data-testid="preview-look">
            {COLOUR_LABELS[colour]} {SYMBOL_LABELS[symbol].toLowerCase()}
          </dd>
        </dl>
      </figcaption>
      <div className="agent-card__floor" aria-hidden="true">
        <span className="agent-card__tile" />
        <span className="agent-card__tile agent-card__tile--agent">
          <AgentMark colour={colour} symbol={symbol} size="small" />
        </span>
        <span className="agent-card__tile" />
      </div>
      <p className="agent-card__note">Its plain mark, shown wherever the courier itself is not drawn.</p>
    </figure>
  )
}
