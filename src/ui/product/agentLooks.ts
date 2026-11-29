// What each appearance option is called and how it is drawn. The stored profile keeps only the ids (see
// storage/agentProfile.ts); this file is the one place that turns them into something visible. Today that is a CSS
// colour and a CSS shape. When pixel-art sprites arrive, they replace what is drawn here and in agentLooks.css, and
// saved profiles stay valid because the ids do not change.
import { AGENT_COLOURS, AGENT_SYMBOLS } from '../../storage/agentProfile'
import type { AgentColour, AgentSymbol } from '../../storage/agentProfile'

export { AGENT_COLOURS, AGENT_SYMBOLS }

export const COLOUR_LABELS: Readonly<Record<AgentColour, string>> = {
  paper: 'Paper',
  brass: 'Brass',
  verdigris: 'Verdigris',
  slate: 'Slate',
  rust: 'Rust',
}

export const SYMBOL_LABELS: Readonly<Record<AgentSymbol, string>> = {
  circle: 'Circle',
  square: 'Square',
  diamond: 'Diamond',
  triangle: 'Triangle',
}

/** The CSS colour for an option (defined in styles/palette.css). */
export const colourValue = (colour: AgentColour): string => `var(--hb-agent-${colour})`
