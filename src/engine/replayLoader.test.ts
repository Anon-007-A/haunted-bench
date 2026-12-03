import { describe, expect, it } from 'vitest'
import { createBuiltInAgent } from './agent/builtInAgent'
import { LOG_FORMAT_VERSION, serialiseLog } from './eventLog'
import { createNullArchiveWorld } from './missions/nullArchive'
import { buildReplay, worldAt } from './replay'
import { loadReplay, loadReplayFromText } from './replayLoader'
import { runMission } from './runner'
import { missionScript, scriptedAgent } from './testing'
import type { GameEvent } from './types'

const result = runMission({ seed: 42, agent: scriptedAgent(missionScript(42).actions) })
const copy = (): GameEvent[] => JSON.parse(JSON.stringify(result.events)) as GameEvent[]

describe('loadReplay: finding the starting world from the log', () => {
  it('rebuilds the same replay as building it by hand from the same seed', () => {
    const loaded = loadReplay(result.events)
    const manual = buildReplay(createNullArchiveWorld(42), result.events)
    expect(loaded.ok && manual.ok).toBe(true)
    if (loaded.ok && manual.ok) expect(loaded.replay.worlds).toEqual(manual.replay.worlds)
  })

  it('works for logs of the real agent on many seeds, and the last world is the engine\'s', () => {
    for (const seed of [0, 1, 2, 3, 4, 5, 99, 3141592653]) {
      const run = runMission({ seed, agent: createBuiltInAgent() })
      const loaded = loadReplay(run.events)
      expect(loaded.ok, `seed ${seed}`).toBe(true)
      if (loaded.ok) expect(worldAt(loaded.replay, loaded.replay.lastTurn)).toEqual(run.world)
    }
    // Each real run is now several hundred turns long on the 48x32 map, so allow more than the default 5 seconds.
  }, 60_000)

  it('refuses a log for a mission this program does not have', () => {
    const events = copy()
    ;(events[0] as { parameters: { missionId: string } }).parameters.missionId = 'the-sunken-library'
    const loaded = loadReplay(events)
    expect(loaded.ok).toBe(false)
    if (!loaded.ok) expect(loaded.problems.join()).toMatch(/does not have: the-sunken-library/)
  })

  it.each([-1, 1.5, 4294967296, Number.NaN])('refuses a log whose seed %s cannot make a world', (seed) => {
    const events = copy()
    ;(events[0] as { parameters: { seed: number } }).parameters.seed = seed
    const loaded = loadReplay(events)
    expect(loaded.ok).toBe(false)
    if (!loaded.ok) expect(loaded.problems.join()).toMatch(/starting world could not be built/)
  })

  it('refuses a log that was recorded with a different seed than its header says (the changes no longer fit)', () => {
    const events = copy()
    ;(events[0] as { parameters: { seed: number } }).parameters.seed = 7
    expect(loadReplay(events).ok).toBe(false)
  })

  it('refuses a log that does not start with RunStarted', () => {
    const loaded = loadReplay(copy().slice(1))
    expect(loaded.ok).toBe(false)
    if (!loaded.ok) expect(loaded.problems.join()).toMatch(/does not start with RunStarted/)
  })

  it('never throws, whatever it is given', () => {
    const rubbish: unknown[] = [undefined, null, 7, 'text', {}, [], [null], [{ type: 'RunStarted' }], [{ type: 'RunStarted', seq: 0, turn: 0 }], [{ type: 'RunStarted', seq: 0, turn: 0, parameters: null }]]
    for (const value of rubbish) expect(() => loadReplay(value as GameEvent[]), JSON.stringify(value)).not.toThrow()
    for (const value of rubbish) expect(loadReplay(value as GameEvent[]).ok).toBe(false)
  })
})

describe('loadReplayFromText: saved logs', () => {
  const text = serialiseLog(result.events)

  it('loads a saved log and rebuilds the same worlds', () => {
    const loaded = loadReplayFromText(text)
    expect(loaded.ok).toBe(true)
    if (loaded.ok) expect(worldAt(loaded.replay, loaded.replay.lastTurn)).toEqual(result.world)
  })

  it.each(['', 'not json {', '[]', 'null', '42', '{}', '{"formatVersion":1}', '{"formatVersion":1,"events":"no"}'])('refuses %j without throwing', (bad) => {
    const loaded = loadReplayFromText(bad)
    expect(loaded.ok).toBe(false)
    if (!loaded.ok) expect(loaded.problems.length).toBeGreaterThan(0)
  })

  it('refuses a log in a format it does not know', () => {
    const loaded = loadReplayFromText(JSON.stringify({ formatVersion: LOG_FORMAT_VERSION + 1, events: [] }))
    expect(loaded.ok).toBe(false)
    if (!loaded.ok) expect(loaded.problems.join()).toMatch(/Unsupported log format version/)
  })

  it('refuses an event of an unknown kind', () => {
    const events = copy()
    ;(events[3] as { type: string }).type = 'Teleport'
    const loaded = loadReplayFromText(JSON.stringify({ formatVersion: LOG_FORMAT_VERSION, events }))
    expect(loaded.ok).toBe(false)
    if (!loaded.ok) expect(loaded.problems.join()).toMatch(/unknown type: Teleport/)
  })

  it('accepts a log that was cut short, and marks it incomplete (it does not pretend the run finished)', () => {
    const cut = serialiseLog(result.events.slice(0, 60))
    const loaded = loadReplayFromText(cut)
    expect(loaded.ok).toBe(true)
    if (loaded.ok) {
      expect(loaded.replay.complete).toBe(false)
      expect(loaded.replay.end).toBeNull()
      expect(loaded.replay.lastTurn).toBe(result.events[59]?.turn)
    }
  })

  it('refuses a saved log whose events are out of order', () => {
    const events = copy()
    ;[events[3], events[4]] = [events[4] as GameEvent, events[3] as GameEvent]
    const loaded = loadReplayFromText(JSON.stringify({ formatVersion: LOG_FORMAT_VERSION, events }))
    expect(loaded.ok).toBe(false)
  })

  it('refuses a saved log with a change that does not fit, reporting which event', () => {
    const events = copy()
    const change = events.find((event) => event.type === 'StateChanged')
    if (change?.type !== 'StateChanged' || !change.changes[0]) throw new Error('no change')
    ;(change.changes[0] as { from: unknown }).from = { x: 0, y: 0 }
    const loaded = loadReplayFromText(JSON.stringify({ formatVersion: LOG_FORMAT_VERSION, events }))
    expect(loaded.ok).toBe(false)
    if (!loaded.ok) expect(loaded.problems.join()).toMatch(new RegExp(`event ${change.seq} \\(StateChanged`))
  })
})
