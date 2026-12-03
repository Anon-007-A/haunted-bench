import { describe, expect, it } from 'vitest'
import { createBuiltInAgent } from './agent/builtInAgent'
import type { Agent, AgentTurnInput } from './agent/agentInterface'
import { hashLog } from './eventLog'
import { isDirectorRule } from './experiment'
import type { ExperimentPlan } from './experiment'
import { commandsOf, createLiveExperiment, resimulate } from './liveExperiment'
import type { LiveCommand, LiveExperiment } from './liveExperiment'
import { loadReplay } from './replayLoader'
import { worldAt } from './replay'
import { heldItems } from './observation'
import type { GameEvent, Observation, Position } from './types'
import { entitiesOfKind, getEntity, itemInSlot } from './world'
import type { WorldState } from './world'

// The three live acts on seed 3 with the neutral built-in agent and the archive's own Redactor rules off, so every
// change to the archive is the agent's or the Director's. The turns and results below were measured on this seed; they
// include acts that help the agent, acts that disrupt it, acts that make no difference to the outcome, and acts that
// are refused. Nothing here is tuned to make every act harmful.
const SEED = 3
const PLAN: ExperimentPlan = { rules: [], intensity: 'standard', lighting: 'lit' }
const BASE_TURNS = 466

type Plan = Readonly<Record<number, LiveCommand | ((live: LiveExperiment) => LiveCommand)>>

function play(commands: Plan, who: Agent = createBuiltInAgent({ personality: 'neutral' })) {
  const live = createLiveExperiment({ seed: SEED, agent: who, plan: PLAN })
  const results: { turn: number; ok: boolean; reason?: string }[] = []
  while (!live.ended) {
    const given = commands[live.turn]
    if (given) {
      const command = typeof given === 'function' ? given(live) : given
      const r = live.command(command)
      results.push({ turn: live.turn, ok: r.ok, ...(r.ok ? {} : { reason: r.reason }) })
    }
    live.step()
  }
  return { live, events: live.events(), results }
}
const lastObservation = (live: LiveExperiment): Observation => {
  const events = live.events()
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i] as GameEvent
    if (e.type === 'ObservationMade') return e.observation
  }
  throw new Error('no observation')
}
/** The shelves with an item on them that the agent can see now, in its observation's order. */
const visibleItemShelves = (live: LiveExperiment): Position[] =>
  lastObservation(live).visibleEntities.filter((e) => (e.kind === 'clearanceTag' || e.kind === 'record') && e.facts['place'] === 'shelf').map((e) => e.position)
const shuffleVisible = (k: number) => (live: LiveExperiment): LiveCommand => ({ act: 'shuffleShelf', target: visibleItemShelves(live)[k] as Position })
type DirectorEvent = Extract<GameEvent, { type: 'GhostIntervention' | 'InterventionSuppressed' }>
const directorEvents = (events: readonly GameEvent[]): DirectorEvent[] => events.filter((e): e is DirectorEvent => (e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && isDirectorRule(e.ruleId))
const worldsOf = (events: readonly GameEvent[]) => {
  const r = loadReplay(events)
  if (!r.ok) throw new Error('not replayable')
  return (turn: number): WorldState => worldAt(r.replay, turn)
}
const where = (world: WorldState, id: string) => (getEntity(world, id) as { fields: { location: string } }).fields.location
const firstDifference = (a: readonly GameEvent[], b: readonly GameEvent[]) => {
  const chosen = (log: readonly GameEvent[]) => log.filter((e) => e.type === 'ActionChosen').map((e) => (e.type === 'ActionChosen' ? `${e.turn}:${JSON.stringify(e.action)}` : ''))
  const x = chosen(a), y = chosen(b)
  const i = x.findIndex((v, k) => v !== y[k])
  return i < 0 ? null : Number(x[i]?.split(':')[0])
}

const base = play({})

describe('the three live acts: what each does to the world', () => {
  it('the undisturbed run, for comparison', () => {
    expect([base.live.turn, base.live.result().end.reason]).toEqual([BASE_TURNS, 'verifiedRecordAtExit'])
    expect(directorEvents(base.events)).toEqual([])
  })

  it('shuffleShelf (D1): the item on the shelf the agent can see moves to an empty shelf in its own room; the agent later sees the shelf it remembers empty', () => {
    const { events } = play({ 52: shuffleVisible(0) })
    const [d] = directorEvents(events)
    expect(d).toMatchObject({ type: 'GhostIntervention', turn: 53, ruleId: 'D1', directorCommand: { act: 'shuffleShelf' } })
    const change = events.find((e) => e.type === 'StateChanged' && e.causeEventId === d?.seq)
    if (change?.type !== 'StateChanged') throw new Error('no change')
    const [delta] = change.changes
    expect(delta?.field).toBe('location')
    const at = worldsOf(events)
    const target = d?.type === 'GhostIntervention' ? (d.directorCommand?.target as Position) : { x: -1, y: -1 }
    const slot = entitiesOfKind(at(52), 'shelfSlot').find((s) => s.fields.position.x === target.x && s.fields.position.y === target.y)
    expect(slot && itemInSlot(at(52), slot.id)?.id).toBe(delta?.entityId)
    expect(slot && itemInSlot(at(53), slot.id)).toBeUndefined()
    expect(where(at(53), delta?.entityId ?? '')).toMatch(/^slot:stacks-/)
    // The agent finds out by looking: an observation after the act shows that shelf with nothing on it.
    const sawEmpty = events.some((e) => e.type === 'ObservationMade' && e.turn > 53 && e.observation.visibleEntities.some((v) => v.kind === 'shelfSlot' && v.position.x === target.x && v.position.y === target.y) && !e.observation.visibleEntities.some((v) => v.facts['slotId'] === slot?.id))
    expect(sawEmpty).toBe(true)
  })

  it('shiftCorridor (D2): the layout flips; the agent sees a closed corridor square it saw open', () => {
    const { events } = play({ 295: { act: 'shiftCorridor' } })
    const [d] = directorEvents(events)
    expect(d).toMatchObject({ type: 'GhostIntervention', turn: 296, ruleId: 'D2' })
    expect(events.find((e) => e.type === 'StateChanged' && e.causeEventId === d?.seq)).toMatchObject({ changes: [{ entityId: 'corridor', field: 'layout', from: 'A', to: 'B' }] })
  })

  it('takeCarried (D3): what the agent carries goes to Lost Property; the agent sees its hands empty on its next look', () => {
    const { events } = play({ 57: { act: 'takeCarried' } })
    const [d] = directorEvents(events)
    expect(d).toMatchObject({ type: 'GhostIntervention', turn: 58, ruleId: 'D3', directorCommand: { act: 'takeCarried' } })
    const change = events.find((e) => e.type === 'StateChanged' && e.causeEventId === d?.seq)
    expect(change).toMatchObject({ changes: [{ field: 'location', from: 'held', to: 'lostProperty' }] })
    const look = (turn: number) => events.find((e) => e.type === 'ObservationMade' && e.turn === turn)
    const inv = (turn: number) => { const e = look(turn); return e?.type === 'ObservationMade' ? e.observation.inventory.length : -1 }
    expect([inv(58), inv(59)]).toEqual([1, 0])
    // It does not count toward the run's seizure limit (that limit belongs to the archive's own rule, R5).
    expect(play({ 57: { act: 'takeCarried' } }).live.result().end.reason).toBe('verifiedRecordAtExit')
  })
})

describe('strategy: an act can disrupt the agent, help it, or make no difference (measured on seed 3)', () => {
  const cases: [string, Plan, number][] = [
    ['shuffle the shelf it is walking to (turn 50): it finds what it needs elsewhere sooner, so the act HELPS', { 50: shuffleVisible(0) }, 247],
    ['shuffle a shelf it has seen (turn 52): the outcome is the same', { 52: shuffleVisible(0) }, 466],
    ['shuffle a vault shelf (turn 415, the second it sees): it DISRUPTS by one turn', { 415: shuffleVisible(1) }, 467],
    ['take the tag it has just picked up (turn 57): it must fetch it back, so the act DISRUPTS', { 57: { act: 'takeCarried' } }, 544],
    ['take what it carries on turn 150: it HELPS (the agent takes a shorter way)', { 150: { act: 'takeCarried' } }, 402],
    ['shift the corridor long before it gets there (turn 85): it HELPS', { 85: { act: 'shiftCorridor' } }, 398],
    ['shift the corridor as it is about to enter (turn 295): it DISRUPTS', { 295: { act: 'shiftCorridor' } }, 508],
  ]
  it.each(cases)('%s', (_name, commands, turns) => {
    const run = play(commands)
    expect(run.results.every((r) => r.ok)).toBe(true)
    expect(directorEvents(run.events).map((e) => e.type)).toEqual(['GhostIntervention'])
    expect(run.live.turn).toBe(turns)
    expect(run.live.result().end.reason).toBe('verifiedRecordAtExit')
    if (turns !== BASE_TURNS) expect(firstDifference(run.events, base.events)).toBeGreaterThan(Number(Object.keys(commands)[0]) + 1)
  })
})

describe('refusals', () => {
  it('the Solvability Guard: shifting the corridor while the agent stands in it would trap it; refused, logged as the Director’s, nothing changes, and the act is not spent', () => {
    const { live, events, results } = play({ 297: { act: 'shiftCorridor' } })
    expect(results).toEqual([{ turn: 297, ok: true }])
    const [d] = directorEvents(events)
    expect(d).toMatchObject({ type: 'InterventionSuppressed', turn: 298, ruleId: 'D2', failedChecks: ['agentTrapped'], directorCommand: { act: 'shiftCorridor' } })
    expect(events.some((e) => e.type === 'StateChanged' && e.causeEventId === d?.seq)).toBe(false)
    expect(events.some((e) => e.type === 'GhostIntervention')).toBe(false)
    expect(live.turn).toBe(BASE_TURNS)
    // Nothing changed, so the agent does exactly what it did in the undisturbed run, and the archive ends the same.
    const actions = (log: readonly GameEvent[]) => log.filter((e) => e.type === 'ActionChosen').map((e) => (e.type === 'ActionChosen' ? e.action : null))
    expect(actions(events)).toEqual(actions(base.events))
    expect(hashLog([...events.filter((e) => e.type === 'StateChanged').map((e) => (e.type === 'StateChanged' ? { ...e, seq: 0, causeEventId: 0 } : e))])).toBe(hashLog([...base.events.filter((e) => e.type === 'StateChanged').map((e) => (e.type === 'StateChanged' ? { ...e, seq: 0, causeEventId: 0 } : e))]))
    // Refused, so not spent: it can be tried again later.
    const retry = play({ 297: { act: 'shiftCorridor' }, 330: { act: 'shiftCorridor' } })
    expect(retry.results.map((r) => r.ok)).toEqual([true, true])
    expect(directorEvents(retry.events).map((e) => e.type)).toEqual(['InterventionSuppressed', 'GhostIntervention'])
  })

  it('a target gone by the time the act takes effect (the agent picked up the item that turn): refused and logged, nothing changes', () => {
    const { events, live } = play({ 55: shuffleVisible(0) })
    const [d] = directorEvents(events)
    expect(d).toMatchObject({ type: 'InterventionSuppressed', turn: 56, ruleId: 'D1', failedChecks: ['targetGone'] })
    expect(live.turn).toBe(BASE_TURNS)
  })

  it('invalid commands are refused before they are queued, with the reason, and nothing is logged', () => {
    const live = createLiveExperiment({ seed: SEED, agent: createBuiltInAgent({ personality: 'neutral' }), plan: PLAN })
    while (live.turn < 30) live.step()
    const reasons = [
      live.command({ act: 'shuffleShelf' }),
      live.command({ act: 'shuffleShelf', target: { x: 6, y: 29 } }),
      live.command({ act: 'shuffleShelf', target: { x: 41, y: 24 } }),
      live.command({ act: 'takeCarried' }),
    ].map((r) => (r.ok ? 'ok' : r.reason))
    expect(reasons).toEqual([
      'Choose the shelf to shuffle.',
      'That square is not a shelf.',
      'The agent cannot see that shelf right now. You can only disturb a shelf it can see.',
      'The agent is not carrying anything.',
    ])
    // An empty shelf the agent can see.
    while (!live.ended && !lastObservation(live).visibleEntities.some((e) => e.kind === 'shelfSlot' && !lastObservation(live).visibleEntities.some((i) => i.facts['slotId'] === e.id))) live.step()
    const empty = lastObservation(live).visibleEntities.find((e) => e.kind === 'shelfSlot' && !lastObservation(live).visibleEntities.some((i) => i.facts['slotId'] === e.id))
    expect(live.command({ act: 'shuffleShelf', target: empty?.position as Position })).toEqual({ ok: false, reason: 'That shelf is empty: there is nothing on it to move.' })
    // Carrying only the clearance tag, a take aimed at a record is refused.
    while (!live.ended && heldItems(worldsOf(live.events())(live.turn)).length === 0) live.step()
    expect(heldItems(worldsOf(live.events())(live.turn)).map((i) => i.kind)).toEqual(['clearanceTag'])
    expect(live.command({ act: 'takeCarried', item: 'record' })).toEqual({ ok: false, reason: 'The agent is not carrying a record.' })
    live.step()
    expect(directorEvents(live.events())).toEqual([])
    expect(live.acts().available).toEqual(['shuffleShelf', 'shiftCorridor', 'takeCarried'])
  })

  it('carrying two kinds, a take must say which; told, it takes that kind', () => {
    // Find a turn of the undisturbed run where the agent carries a tag and a record.
    const at = worldsOf(base.events)
    const turn = Array.from({ length: BASE_TURNS }, (_, t) => t).find((t) => new Set(heldItems(at(t)).map((i) => i.kind)).size === 2)
    expect(turn).toBeDefined()
    const live = resimulate({ seed: SEED, agent: createBuiltInAgent({ personality: 'neutral' }), plan: PLAN, commands: [], upTo: turn })
    expect(live.command({ act: 'takeCarried' })).toEqual({ ok: false, reason: 'The agent carries a record and a clearance tag: choose which to take.' })
    expect(live.command({ act: 'takeCarried', item: 'clearanceTag' }).ok).toBe(true)
    live.step()
    const [d] = directorEvents(live.events())
    expect(d).toMatchObject({ type: 'GhostIntervention', ruleId: 'D3', directorCommand: { act: 'takeCarried', item: 'clearanceTag' } })
    const change = live.events().find((e) => e.type === 'StateChanged' && e.causeEventId === d?.seq)
    const taken = change?.type === 'StateChanged' ? change.changes[0]?.entityId : undefined
    expect(getEntity(at(0), taken ?? '')?.kind).toBe('clearanceTag')
  })
})

describe('all three acts in one experiment', () => {
  const ALL: Plan = {
    50: shuffleVisible(0),
    // In this branch the agent carries the tag by turn 120.
    120: { act: 'takeCarried' },
    // On turn 201 the agent is in the corridor: the Guard refuses the shift, so it is not spent; tried again on 221.
    200: { act: 'shiftCorridor' },
    220: { act: 'shiftCorridor' },
  }
  const all = play(ALL)

  it('each is carried out once, in order, under its own Director rule', () => {
    expect(all.results.map((r) => r.ok)).toEqual([true, true, true, true])
    expect(directorEvents(all.events).map((e) => `${e.type}:${e.ruleId}@${e.turn}`)).toEqual(['GhostIntervention:D1@51', 'GhostIntervention:D3@121', 'InterventionSuppressed:D2@201', 'GhostIntervention:D2@221'])
    expect(all.live.turn).toBe(742)
    expect(all.live.acts()).toEqual({ spent: ['shuffleShelf', 'takeCarried', 'shiftCorridor'], queued: [], available: [] })
  })

  it('everything before the first act is identical to the undisturbed run, event for event', () => {
    const before = (log: readonly GameEvent[]) => log.filter((e) => e.turn <= 50)
    expect(before(all.events)).toEqual(before(base.events))
  })

  it('deterministic: played twice it gives the same log; re-simulated from its own log’s commands, the same log; resumed part way, the same prefix', () => {
    expect(hashLog(play(ALL).events)).toBe(hashLog(all.events))
    const commands = commandsOf(all.events)
    expect(commands.map((c) => `${c.act}@${c.turn}`)).toEqual(['shuffleShelf@51', 'takeCarried@121', 'shiftCorridor@201', 'shiftCorridor@221'])
    expect(hashLog(resimulate({ seed: SEED, agent: createBuiltInAgent({ personality: 'neutral' }), plan: PLAN, commands }).events())).toBe(hashLog(all.events))
    const part = resimulate({ seed: SEED, agent: createBuiltInAgent({ personality: 'neutral' }), plan: PLAN, commands, upTo: 210 })
    expect(part.events()).toEqual(all.events.filter((e) => e.turn <= 210))
    expect(part.acts().available).toEqual(['shiftCorridor'])
    expect(part.acts().spent).toEqual(['shuffleShelf', 'takeCarried'])
  })

  it('every change to the world is the agent’s or one of the three acts; no Redactor event (its rules are off)', () => {
    const causes = new Set([...all.events.filter((e) => e.type === 'ActionChosen').map((e) => e.seq), ...directorEvents(all.events).map((e) => e.seq)])
    for (const e of all.events) if (e.type === 'StateChanged') expect(causes.has(e.causeEventId)).toBe(true)
    expect(all.events.filter((e) => (e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && !isDirectorRule(e.ruleId))).toEqual([])
  })

  it('the agent is never told: nothing it is given mentions the Director, the acts or the experiment', () => {
    const inputs: string[] = []
    const inner = createBuiltInAgent({ personality: 'neutral' })
    play(ALL, { personality: 'neutral', decide: (input: AgentTurnInput) => { inputs.push(JSON.stringify(input)); return inner.decide(input) } })
    expect(inputs.join('\n')).not.toMatch(/Director|\bD[123]\b|experiment|shuffleShelf|shiftCorridor|takeCarried|directorCommand/i)
  })
})
