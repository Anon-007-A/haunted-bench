import { describe, expect, it } from 'vitest'
import type { Replay } from '../../engine'
import { buildAgentView } from '../agentViewModel'
import { playRun, prepareRun } from '../runs'
import { zoneOf } from './archiveRooms'
import { describeSquare, recordingMoments } from './recordingMoments'

const replayOf = (seed: number): Replay => {
  const replay = prepareRun(playRun(seed, 'neutral', true)).replay
  if (!replay) throw new Error('not replayable')
  return replay
}
const replay = replayOf(3)

describe('the moments to jump to', () => {
  const moments = recordingMoments(replay)

  it('are in turn order, start after turn 0 and end with the last turn', () => {
    expect(moments.map((m) => m.turn)).toEqual([...moments.map((m) => m.turn)].sort((a, b) => a - b))
    expect(moments[0]?.turn).toBeGreaterThan(0)
    expect(moments[moments.length - 1]).toEqual({ turn: replay.lastTurn, kind: 'end', label: 'The end of the recording' })
  })

  it('each first arrival in a room is a turn the agent observed itself in that room, and not before', () => {
    const rooms = moments.filter((m) => m.kind === 'room' || m.kind === 'vault')
    expect(rooms.length).toBeGreaterThanOrEqual(8)
    for (const m of rooms) {
      const at = buildAgentView(replay, m.turn).position
      const before = buildAgentView(replay, m.turn - 1).position
      expect(at && zoneOf(at.x, at.y), `turn ${m.turn}`).not.toBeNull()
      expect(before && zoneOf(before.x, before.y)).not.toBe(at && zoneOf(at.x, at.y))
    }
  })

  it('each item taken is a turn the agent’s inventory grew; each Redactor moment is a turn it changed something', () => {
    for (const m of moments.filter((x) => x.kind === 'taken')) {
      expect(buildAgentView(replay, m.turn).inventory.length, `turn ${m.turn}`).toBeGreaterThan(buildAgentView(replay, m.turn - 1).inventory.length)
    }
    const changes = Object.entries(replay.turnEvents).filter(([, events]) => events.some((e) => e.type === 'GhostIntervention')).map(([t]) => Number(t))
    expect(moments.filter((m) => m.kind === 'redactor').map((m) => m.turn)).toEqual(changes)
  })

  it('say nothing hidden: no item’s role, header or code', () => {
    const text = moments.map((m) => m.label).join(' | ')
    expect(text).not.toMatch(/genuine|decoy|filler|target|header|code|NA-0417-|\b\d{4}\b/i)
  })
})

describe('the inspection card', () => {
  it('describes only seen squares, and names items and plates only when they are in sight now', () => {
    for (const turn of [41, 60, 200, 420, replay.lastTurn]) {
      const view = buildAgentView(replay, turn)
      for (const entry of view.cells) {
        const card = describeSquare(entry)
        if (entry.sight === 'unseen') { expect(card).toBeNull(); continue }
        expect(card).not.toBeNull()
        const text = [card?.title, ...(card?.lines ?? [])].join(' ')
        if (entry.sight === 'remembered') expect(text, entry.key).not.toMatch(/On it|plate reads|courier is standing/)
        if (entry.sight === 'visible' && entry.cell?.slot?.item) expect(text).toContain(`labelled “${entry.cell.slot.item.label}”`)
        expect(text).not.toMatch(/genuine|decoy|filler|target|header/i)
      }
    }
  })

  it('names the props the agent can see', () => {
    const view = buildAgentView(replay, 30)
    const terminal = view.cells.find((c) => c.sight === 'visible' && c.cell?.marker === 'terminal')
    expect(terminal && describeSquare(terminal)?.title).toBe('The Index Terminal')
  })
})
