// Which agent the client has: the one registered during this visit, else the one saved on this device. Plain
// functions over the validated storage layer; a saved record that fails its checks is never used.
import { loadAgentProfile } from '../../storage/agentProfile'
import type { AgentProfile } from '../../storage/agentProfile'
import type { KeyValueStore } from '../../storage/storage'
import { loadProblemText } from './registrationModel'
import type { SessionAgent } from './registrationModel'

export type CurrentAgent =
  /** `saved` is false only for an agent registered this visit that storage refused to keep. */
  | { readonly status: 'found'; readonly profile: AgentProfile; readonly saved: boolean }
  | { readonly status: 'none' }
  /** A saved agent exists but cannot be used; `text` says why, in plain words. */
  | { readonly status: 'unreadable'; readonly text: string }

export function currentAgent(session: SessionAgent | null, store: KeyValueStore | null): CurrentAgent {
  if (session) return { status: 'found', profile: session.profile, saved: session.saved }
  const load = loadAgentProfile(store)
  switch (load.status) {
    case 'loaded':
      return { status: 'found', profile: load.profile, saved: true }
    case 'missing':
      return { status: 'none' }
    case 'rejected':
      // Storage that cannot be reached holds no agent to speak of; a record that cannot be read is worth mentioning.
      return load.problem.kind === 'storage' ? { status: 'none' } : { status: 'unreadable', text: loadProblemText(load.problem) }
  }
}
