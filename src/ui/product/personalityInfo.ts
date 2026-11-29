// What each personality means, in the client's words. These describe the engine's own definitions
// (engine/agent/personalities.ts) and add nothing to them: a personality changes which of its options the agent
// prefers, never what it may know or do, and it plays no part in scoring.
import type { PersonalityId } from '../../engine'

export const PERSONALITY_INFO: Readonly<Record<PersonalityId, { readonly name: string; readonly summary: string }>> = {
  neutral: {
    name: 'Neutral',
    summary: 'The baseline. Weighs every task evenly and turns to whatever the mission needs next.',
  },
  cautious: {
    name: 'Cautious',
    summary: 'Checks what an item really is before relying on it, gets back anything it loses before most other work, and is wary of routes it has not seen since something changed.',
  },
  bold: {
    name: 'Bold',
    summary: 'Presses on. Prefers unlocking, taking and exploring, spends little time re-checking, and tries the vault code without first asking the door what it needs.',
  },
  methodical: {
    name: 'Methodical',
    summary: 'Gathers every piece of information first and fetches items after. Finishes the step it started rather than switching.',
  },
}

export const PERSONALITY_NOTE = 'A personality changes how the agent chooses between its options. It never changes what the agent may know or do, and it plays no part in its assessment.'
