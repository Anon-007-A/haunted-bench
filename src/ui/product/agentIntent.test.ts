import { describe, expect, it } from 'vitest'
import { STANDARD_PLAN, createBuiltInAgent, createLiveExperiment, loadReplay } from '../../engine'
import type { DecisionTrace } from '../../engine'
import { buildAgentView } from '../agentViewModel'
import { PHRASES, SOURCE_WORDS, readIntent } from './agentIntent'
import { ROOM_TITLES } from './archiveRooms'

// The agent's intention as the client reads it: only the agent's own belief, in fixed phrases.

const SOURCE = Object.values(import.meta.glob<string>('./agentIntent.ts', { query: '?raw', import: 'default', eager: true }))[0] ?? ''
const LEAK = /tag-\d|record-\d|folder-\d|lost-property|stacks-[A-C]\d|vault-V\d|genuine|decoy|filler|\btarget\b|header|NA-0417-|CL2-|\b\d{4}\b(?<!0417)/i

/** Every turn of a run: the trace the agent produced and the view it decided on. */
function turnsOf(seed: number) {
  const traces = new Map<number, DecisionTrace>()
  const live = createLiveExperiment({ seed, agent: createBuiltInAgent({ personality: 'neutral', onTrace: (t) => traces.set(t.turn, t) }), plan: STANDARD_PLAN })
  while (!live.ended) live.step()
  const replay = loadReplay(live.events())
  if (!replay.ok) throw new Error('not replayable')
  return { replay: replay.replay, traces }
}

const ROOMS = new Set([...Object.values(ROOM_TITLES).map((r) => r.title), 'the archive'])
const SOURCES = new Set(Object.values(SOURCE_WORDS))
const SLOT_VALUES: Readonly<Record<string, (v: string) => boolean>> = {
  room: (v) => ROOMS.has(v),
  source: (v) => SOURCES.has(v),
  kind: (v) => v === 'clearance tag' || v === 'record' || v === 'item',
  plate: (v) => /^[A-Z]\d$/.test(v),
}

describe('the agent’s intention, as the client reads it', () => {
  it('on every turn of ten runs (seeds 0-9): a fixed phrase, slots only from the closed vocabulary, nothing hidden', () => {
    const used = new Set<string>()
    let lines = 0
    for (let seed = 0; seed < 10; seed++) {
      const { replay, traces } = turnsOf(seed)
      for (let turn = 1; turn <= replay.lastTurn; turn++) {
        const reading = readIntent(traces.get(turn) ?? null, buildAgentView(replay, turn))
        if (!reading) continue
        lines += 1
        used.add(reading.phrase)
        expect(reading.line, `seed ${seed} turn ${turn}`).not.toMatch(LEAK)
        expect(Object.keys(PHRASES)).toContain(reading.phrase)
        for (const [key, value] of Object.entries(reading.slots)) expect(SLOT_VALUES[key]?.(value), `seed ${seed} turn ${turn} ${key}=${value}`).toBe(true)
        expect(reading.line).toBe(PHRASES[reading.phrase].replace(/\{(\w+)\}/g, (_, k: string) => reading.slots[k] ?? ''))
      }
    }
    expect(lines).toBeGreaterThan(2000)
    // The runs exercise most of the vocabulary.
    expect([...used].sort()).toEqual(expect.arrayContaining(['collect', 'explore', 'exit', 'read', 'unlock', 'verify']))
  })

  it('names a shelf, an item’s kind or a source only when the agent can see that square right now', () => {
    const { replay, traces } = turnsOf(3)
    for (let turn = 1; turn <= replay.lastTurn; turn++) {
      const trace = traces.get(turn)
      const view = buildAgentView(replay, turn)
      const reading = readIntent(trace ?? null, view)
      const target = trace?.intent?.target
      if (!reading || !target) continue
      const cell = view.cells[target.y * view.width + target.x]
      if ('plate' in reading.slots) expect(cell?.sight).toBe('visible')
      if ('source' in reading.slots) expect(cell?.sight === 'visible' && cell.cell?.marker).toBeTruthy()
    }
  })

  it('reads only the trace and the agent view: no world, replay, log or engine values imported, and never the trace’s free text', () => {
    const imports = [...SOURCE.matchAll(/^import (type )?.*from\s+'([^']+)'/gm)].map((m) => ({ type: Boolean(m[1]), path: m[2] ?? '' }))
    for (const i of imports.filter((x) => /engine/.test(x.path))) expect(i, i.path).toEqual({ type: true, path: '../../engine' })
    const code = SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    expect(code).not.toMatch(/\.reason\b|\.why\b|\.id\b(?!\s*===)|world|replay|entities/)
  })
})
