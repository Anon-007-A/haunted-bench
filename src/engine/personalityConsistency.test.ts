import { describe, expect, it } from 'vitest'
import { createBuiltInAgent } from './agent/builtInAgent'
import { NEUTRAL_WEIGHTS, PERSONALITY_IDS } from './agent/personalities'
import type { DecisionTrace } from './agent/trace'
import { createNullArchiveWorld } from './missions/nullArchive'
import { buildReplay } from './replay'
import { loadReplay } from './replayLoader'
import { createRun, PersonalityMismatchError, runMission, runPersonality } from './runner'
import { scriptedAgent } from './testing'
import type { Action, RunPersonality } from './types'

// The personality recorded for a run (RunStarted.parameters.personality) is the one the agent actually plays.
// The agent's own declaration is the source of truth; the run's `personality` option can only agree with it.

const header = (r: ReturnType<typeof runMission>) => (r.events[0] as { parameters: { personality: RunPersonality } }).parameters.personality

/** A built-in agent behind a counter, to prove a refused run never asks the agent anything. */
function counted(agent: ReturnType<typeof createBuiltInAgent>) {
  let calls = 0
  return {
    get calls() {
      return calls
    },
    personality: agent.personality,
    decide(input: Parameters<typeof agent.decide>[0]): Action {
      calls += 1
      return agent.decide(input)
    },
  }
}

describe('1. matching configurations run', () => {
  it.each(PERSONALITY_IDS)('%s: the run and the agent agree, and the run goes ahead', (personality) => {
    const r = runMission({ seed: 3, personality, agent: createBuiltInAgent({ personality }) })
    expect(header(r)).toBe(personality)
    expect(r.end).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
  })
  it.each(PERSONALITY_IDS)('%s: leaving the run\u2019s personality out is fine too, and the agent\u2019s is recorded', (personality) => {
    expect(header(runMission({ seed: 3, agent: createBuiltInAgent({ personality }) }))).toBe(personality)
  })
  it('an agent with hand-set weights is recorded as "custom", and a run asking for "custom" matches it', () => {
    const agent = () => createBuiltInAgent({ weights: NEUTRAL_WEIGHTS })
    expect(header(runMission({ seed: 3, agent: agent() }))).toBe('custom')
    expect(header(runMission({ seed: 3, personality: 'custom', agent: agent() }))).toBe('custom')
  })
})

describe('2. a mismatched configuration cannot run', () => {
  const pairs = PERSONALITY_IDS.flatMap((asked) => PERSONALITY_IDS.filter((played) => played !== asked).map((played) => [asked, played] as const))
  it.each(pairs)('asked for %s, given an agent that plays %s: refused before the run starts', (asked, played) => {
    const agent = counted(createBuiltInAgent({ personality: played }))
    expect(() => runMission({ seed: 3, personality: asked, agent })).toThrow(PersonalityMismatchError)
    expect(() => createRun({ seed: 3, personality: asked, agent })).toThrow(new RegExp(`asked for the "${asked}" personality, but the agent plays "${played}"`))
    expect(agent.calls).toBe(0) // the agent was never asked for a single action
  })
  it('a run asking for a named personality refuses an agent with hand-set weights (even neutral-valued ones)', () => {
    expect(() => runMission({ seed: 3, personality: 'neutral', agent: createBuiltInAgent({ weights: NEUTRAL_WEIGHTS }) })).toThrow(PersonalityMismatchError)
    expect(() => runMission({ seed: 3, personality: 'custom', agent: createBuiltInAgent() })).toThrow(PersonalityMismatchError)
  })
  it('an agent declaring something that is not a personality is refused', () => {
    const odd = { personality: 'reckless', decide: (): Action => ({ kind: 'wait' }) }
    expect(() => runMission({ seed: 3, agent: odd as never })).toThrow(PersonalityMismatchError)
  })
  it('the refusal happens before anything is decided: runPersonality is the whole check', () => {
    expect(runPersonality(createBuiltInAgent({ personality: 'bold' }), 'bold')).toBe('bold')
    expect(runPersonality(createBuiltInAgent({ personality: 'bold' }), undefined)).toBe('bold')
    expect(() => runPersonality(createBuiltInAgent({ personality: 'bold' }), 'cautious')).toThrow(PersonalityMismatchError)
  })
})

describe('3. neutral is the default', () => {
  it('no personality anywhere: the agent plays neutral and the run records neutral', () => {
    const agent = createBuiltInAgent()
    expect(agent.personality).toBe('neutral')
    expect(header(runMission({ seed: 3, agent }))).toBe('neutral')
  })
  it('an agent that declares no personality (a scripted test agent) is recorded as neutral unless the run labels it', () => {
    expect(header(runMission({ seed: 3, agent: scriptedAgent([]) }))).toBe('neutral')
    expect(header(runMission({ seed: 3, agent: scriptedAgent([]), personality: 'cautious' }))).toBe('cautious')
  })
  it('neutral runs log exactly what they logged before this check existed (the header is still "neutral")', () => {
    const plain = runMission({ seed: 5, agent: createBuiltInAgent() })
    const labelled = runMission({ seed: 5, personality: 'neutral', agent: createBuiltInAgent() })
    expect(labelled.logHash).toBe(plain.logHash)
  })
})

describe('4. the recorded personality is the one the agent actually played', () => {
  it.each(PERSONALITY_IDS)('%s: the log header, the agent and every one of its decision traces name the same personality', (personality) => {
    const traced: string[] = []
    const agent = createBuiltInAgent({ personality, onTrace: (t: DecisionTrace) => traced.push(t.personality) })
    const r = runMission({ seed: 8, agent })
    expect(header(r)).toBe(agent.personality)
    expect(new Set(traced)).toEqual(new Set([personality]))
    expect(traced.length).toBe(r.turnsTaken)
  })
  it('the header of each personality differs, and so does the play: the label is not decorative', () => {
    const runs = PERSONALITY_IDS.map((personality) => runMission({ seed: 8, agent: createBuiltInAgent({ personality }) }))
    expect(new Set(runs.map(header)).size).toBe(4)
    expect(new Set(runs.map((r) => r.logHash)).size).toBe(4)
  })
  it('replay accepts every recorded personality, "custom" included', () => {
    for (const agent of [...PERSONALITY_IDS.map((personality) => createBuiltInAgent({ personality })), createBuiltInAgent({ weights: NEUTRAL_WEIGHTS })]) {
      const r = runMission({ seed: 2, agent })
      expect(buildReplay(createNullArchiveWorld(2), r.events).ok).toBe(true)
      expect(loadReplay(r.events).ok, String(agent.personality)).toBe(true)
    }
  })
})
