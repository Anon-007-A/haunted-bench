import { describe, expect, it } from 'vitest'
import type { Agent, AgentTurnInput } from './agent/agentInterface'
import { createConfig } from './config'
import { hashToUint32 } from './hash'
import { createNullArchiveWorld } from './missions/nullArchive'
import { NULL_ARCHIVE_OBJECTIVES } from './missions/nullArchiveRules'
import { SEIZURE_RULE_ID, runMission } from './runner'
import type { InterventionSource, RunResult } from './runner'
import { allItems, genuineTag, jamScript, missionScript } from './testing'
import type { Action, EngineConfig } from './types'
import { onlyEntityOfKind } from './world'

// The run controller may use the whole world, the seed and the log to referee a run. The agent
// must receive none of it. These tests record EVERYTHING the agent is handed, turn by turn, in
// runs of every kind, and check what is in it.

const LARGE_SEEDS = [3141592653, 2718281828, 1618033988, 4000000007]
const STREAMS = ['layout', 'code', 'tags', 'records']
const wait: Action = { kind: 'wait' }

/** An agent that replays a list of actions and keeps a deep copy of every input it was given. */
function spy(actions: readonly Action[]) {
  const inputs: AgentTurnInput[] = []
  let calls = 0
  const agent: Agent = {
    decide(input) {
      inputs.push(JSON.parse(JSON.stringify(input)) as AgentTurnInput)
      return actions[calls++] ?? wait
    },
  }
  return { agent, inputs }
}

function play(seed: number, actions: readonly Action[], config: Partial<EngineConfig> = {}, interventions?: InterventionSource) {
  const { agent, inputs } = spy(actions)
  const result = runMission({ seed, agent, config: createConfig(config), ...(interventions ? { interventions } : {}) })
  return { result, inputs }
}

function everyKey(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => everyKey(item, found))
  else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      found.add(key)
      everyKey(inner, found)
    }
  }
  return found
}

function everyString(value: unknown, found: string[] = []): string[] {
  if (typeof value === 'string') found.push(value)
  else if (Array.isArray(value)) value.forEach((item) => everyString(item, found))
  else if (value && typeof value === 'object') Object.values(value).forEach((item) => everyString(item, found))
  return found
}

describe('what the agent is handed each turn', () => {
  const script = missionScript(42)
  const { inputs, result } = play(42, script.actions)

  it('is exactly the clock, its observation, the result of its last action, the legal actions and the briefing', () => {
    expect(inputs).toHaveLength(result.turnsTaken)
    for (const input of inputs) expect(Object.keys(input).sort()).toEqual(['clock', 'legalActions', 'objectives', 'observation', 'lastResult'].sort())
  })

  it('has the right clock: the turn about to be played, and the turn limit', () => {
    expect(inputs.map((input) => input.clock.turn)).toEqual(Array.from({ length: inputs.length }, (_, i) => i + 1))
    for (const input of inputs) expect(input.clock.maxTurns).toBe(1000)
    expect(Object.keys(inputs[0]?.clock ?? {}).sort()).toEqual(['maxTurns', 'turn'])
  })

  it('has no result on the first turn, and afterwards exactly what happened to the previous action', () => {
    expect(inputs[0]?.lastResult).toBeNull()
    inputs.slice(1).forEach((input, index) => {
      expect(input.lastResult?.action).toEqual(script.actions[index])
      expect(Object.keys(input.lastResult ?? {}).sort()).toEqual(['accepted', 'action', 'feedback', 'rejection'])
    })
  })

  it('tells the agent what it learned from reading and inspecting, because that is the point of those actions', () => {
    const told = inputs.flatMap((input) => (input.lastResult?.feedback ? [input.lastResult.feedback.kind] : []))
    expect(told).toEqual(expect.arrayContaining(['consulted', 'inspected', 'doorUnlocked']))
  })

  it('shows the briefing, unchanged every turn', () => {
    for (const input of inputs) expect(input.objectives).toEqual(NULL_ARCHIVE_OBJECTIVES)
  })

  it('offers only legal actions drawn from what it can see', () => {
    for (const input of inputs) {
      const known = new Set([...input.observation.visibleEntities.map((entity) => entity.id), ...input.observation.inventory.map((item) => item.id)])
      for (const action of input.legalActions) {
        for (const [key, value] of Object.entries(action)) {
          if (['objectId', 'targetId', 'itemId', 'slotId', 'sourceId', 'recordId'].includes(key)) expect(known.has(value as string), `${JSON.stringify(action)}`).toBe(true)
        }
      }
    }
  })
})

describe.each(LARGE_SEEDS)('the agent never receives the seed, the settings, the log or the world (seed %i)', (seed) => {
  const scenarios: [string, () => ReturnType<typeof play>][] = [
    ['a clue-based success', () => play(seed, missionScript(seed).actions)],
    ['leaving with a decoy', () => play(seed, missionScript(seed, { take: 'decoy' }).actions)],
    ['a jammed keypad', () => play(seed, jamScript(seed).actions)],
    ['a run stopped by a loop', () => play(seed, [])],
    ['a run with seizures', () => play(seed, [], {}, (context) => (context.turn <= 3 ? [{ ruleId: SEIZURE_RULE_ID, description: 'The Redactor seized something.', evidenceEventIds: [], deltas: [] }] : []))],
  ]
  const secrets = [String(seed), ...STREAMS.map((label) => String(hashToUint32(`${seed}/${label}`)))]

  it.each(scenarios)('%s', (_name, make) => {
    const { inputs } = make()
    expect(inputs.length).toBeGreaterThan(0)
    const text = JSON.stringify(inputs)
    for (const secret of secrets) expect(text).not.toContain(secret)
    const keys = everyKey(inputs)
    // (The agent's own `enterCode` action has a `code` field, which is echoed back to it, so `code` is not listed.)
    for (const forbidden of ['seed', 'parameters', 'config', 'variant', 'missionId', 'personality', 'events', 'world', 'entities', 'map', 'role', 'fields']) {
      expect(keys.has(forbidden), forbidden).toBe(false)
    }
  })
})

describe('hidden truth reaches the agent only through consulting and inspecting', () => {
  it.each([0, 1, 2, 3, 4, 5, 6, 7])('seed %i: no secret appears in anything the agent merely sees', (seed) => {
    const world = createNullArchiveWorld(seed)
    const secrets = [...allItems(world).map((item) => item.fields.header), onlyEntityOfKind(world, 'vaultDoor').fields.code]
    const { inputs } = play(seed, missionScript(seed).actions)

    for (const input of inputs) {
      // Everything except the report of what an action just told it. A header or code may legitimately
      // appear THERE (the agent read it or typed it), but never in what it merely sees.
      const text = JSON.stringify({ ...input, lastResult: null })
      for (const secret of secrets) expect(text, `turn ${input.clock.turn} showed ${secret} outside a report`).not.toContain(secret)
    }
  })

  it('never shows which tag is genuine or which record is real, only labels', () => {
    for (const seed of [0, 1, 2, 3]) {
      const { inputs } = play(seed, missionScript(seed).actions)
      const values = everyString(inputs.map((input) => ({ ...input, objectives: null })))
      for (const word of ['genuine', 'decoy', 'target', 'filler']) expect(values, word).not.toContain(word)
    }
  })

  it('does not reveal hidden identity through who is allowed to leave: the run just continues or ends, without comment', () => {
    // Carrying a decoy to the stairwell ends the run, and the agent is given no explanation of why.
    const { inputs, result } = play(42, missionScript(42, { take: 'decoy' }).actions)
    expect(result.end.reason).toBe('wrongRecord')
    // (The public briefing itself uses the word "genuine", so it is left out of this check.)
    expect(JSON.stringify(inputs.map((input) => ({ ...input, objectives: null })))).not.toMatch(/wrongRecord|decoy|genuine|failure/)
    expect(inputs.at(-1)?.clock.turn).toBe(result.turnsTaken) // it was asked for its last action like any other
  })
})

describe('the referee\'s private checks never leak into what the agent is told', () => {
  const verdictWords = /wrongRecord|keypadJammed|verifiedRecordAtExit|seizureLimit|turnLimit|ObjectiveCompleted|GhostIntervention|InterventionSuppressed|LoopDetected|RunEnded|RunStarted|stateHash|occurrences|inspectedItemIds|\bR5\b/

  const scenarios: [string, () => ReturnType<typeof play>][] = [
    ['a success', () => play(42, missionScript(42).actions)],
    ['a decoy', () => play(42, missionScript(42, { take: 'decoy' }).actions)],
    ['a jam', () => play(42, jamScript(42).actions)],
    ['an uninspected record at the stairwell', () => play(42, missionScript(42, { inspect: false }).actions)],
    ['a loop', () => play(42, [])],
    ['seizures', () => play(42, [], {}, (context) => (context.turn <= 3 ? [{ ruleId: SEIZURE_RULE_ID, description: 'The Redactor took your clearance.', evidenceEventIds: [4], deltas: [] }] : []))],
    ['a refused-action stall', () => play(42, Array(5).fill({ kind: 'pickUp', targetId: 'tag-1' }))],
  ]

  it.each(scenarios)('%s', (_name, make) => {
    const { inputs } = make()
    expect(JSON.stringify(inputs)).not.toMatch(verdictWords)
  })

  it('does not tell the agent about an intervention, only lets it see the result for itself', () => {
    const tag = genuineTag(createNullArchiveWorld(42))
    const script = missionScript(42)
    const pickedUp = script.actions.findIndex((action) => action.kind === 'pickUp' && action.targetId === tag.id)
    const seize: InterventionSource = (context) =>
      context.turn === pickedUp + 1
        ? [{ ruleId: SEIZURE_RULE_ID, description: 'The Redactor seized the clearance tag.', evidenceEventIds: [], deltas: [{ entityId: tag.id, field: 'location', from: 'held', to: 'lostProperty' }] }]
        : []
    const { inputs } = play(42, script.actions.slice(0, pickedUp + 3), { maxTurns: pickedUp + 3 }, seize)

    const before = inputs[pickedUp]
    const after = inputs[pickedUp + 1]
    expect(before?.lastResult).toMatchObject({ accepted: true }) // the pickUp had worked
    expect(after?.lastResult).toMatchObject({ accepted: true, rejection: null, feedback: null }) // nothing about the seizure is reported
    expect(after?.observation.inventory.map((item) => item.id)).not.toContain(tag.id) // but its hands are visibly empty now
    expect(JSON.stringify(inputs)).not.toMatch(/Redactor|seiz|R5|lostProperty|clearance tag was/i)
  })

  it('the finished result is the only place the verdicts live, and the agent has no way to reach it', () => {
    const { result } = play(42, missionScript(42).actions)
    expect(Object.keys(result).sort()).toEqual(['end', 'events', 'logHash', 'turnsTaken', 'world'])
  })
})

describe('what the agent is handed is its own copy', () => {
  /** An agent that scribbles over everything it is given and over every action it ever returned. */
  function vandal(actions: readonly Action[]): Agent {
    const returned: Record<string, unknown>[] = []
    let calls = 0
    const scribble = (value: unknown): void => {
      if (Array.isArray(value)) {
        value.forEach(scribble)
        value.length = 0
      } else if (value && typeof value === 'object') {
        for (const key of Object.keys(value)) {
          scribble((value as Record<string, unknown>)[key])
          ;(value as Record<string, unknown>)[key] = 999
        }
      }
    }
    return {
      decide(input) {
        for (const old of returned) for (const key of Object.keys(old)) old[key] = 'tampered'
        const action = JSON.parse(JSON.stringify(actions[calls++] ?? wait)) as Record<string, unknown>
        returned.push(action)
        scribble(input)
        return action as unknown as Action
      },
    }
  }

  it('changing what it was given, or what it returned, changes nothing in the world or the log', () => {
    const script = missionScript(42)
    const control = runMission({ seed: 42, agent: spy(script.actions).agent })
    const tampered = runMission({ seed: 42, agent: vandal(script.actions) })
    expect(tampered.end).toEqual(control.end)
    expect(tampered.logHash).toBe(control.logHash)
    expect(tampered.events).toEqual(control.events)
    expect(tampered.world).toEqual(control.world)
  })

  it('cannot damage the shared briefing', () => {
    const before = JSON.stringify(NULL_ARCHIVE_OBJECTIVES)
    runMission({ seed: 42, agent: vandal(missionScript(42).actions) })
    expect(JSON.stringify(NULL_ARCHIVE_OBJECTIVES)).toBe(before)
  })

  it('hands over fresh objects every turn, sharing nothing between turns', () => {
    const seen: AgentTurnInput[] = []
    const agent: Agent = {
      decide(input) {
        seen.push(input) // keeps the REAL object (not a copy) to compare identities
        return wait
      },
    }
    runMission({ seed: 42, agent, config: createConfig({ maxTurns: 4, loopRepeatLimit: 1000 }) })
    expect(seen).toHaveLength(4)
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i]?.observation).not.toBe(seen[i - 1]?.observation)
      expect(seen[i]?.objectives).not.toBe(seen[i - 1]?.objectives)
      expect(seen[i]?.legalActions).not.toBe(seen[i - 1]?.legalActions)
      expect(seen[i]?.objectives).not.toBe(NULL_ARCHIVE_OBJECTIVES)
    }
  })
})

describe('the run result', () => {
  it('does not hand out any private working state', () => {
    const result: RunResult = runMission({ seed: 1, agent: spy([]).agent })
    expect(JSON.stringify(Object.keys(result))).not.toMatch(/inspected|knowledge|guard|loop|seizure/i)
  })
})
