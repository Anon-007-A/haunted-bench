import { describe, expect, it } from 'vitest'
import { LiveSession } from './liveSession'
import type { MissionInput } from './liveSession'
import { CUTSCENES, chapters, cutsceneFor } from './story'
// The story is a pure function of the log: it tells what the log says happened, in order, and never who caused it.
const INPUT: MissionInput = { seed: 3, personality: 'neutral', plan: { rules: [], intensity: 'standard', lighting: 'lit' } }
function played() {
  const s = LiveSession.start(INPUT)
  while (!s.live.ended) s.step()
  return s.frame().replay
}
describe('story', () => {
  const replay = played()
  it('has chapters in the order reached, each once, starting with the descent', () => {
    expect(replay).not.toBeNull()
    if (!replay) return
    const list = chapters(replay)
    expect(list[0]?.key).toBe('descent')
    expect(new Set(list.map((c) => c.key)).size).toBe(list.length)
    for (let i = 1; i < list.length; i++) expect(list[i]!.turn).toBeGreaterThanOrEqual(list[i - 1]!.turn)
  })
  it('shows a chapter only once its turn has been played', () => {
    if (!replay) return
    expect(chapters(replay, 0)).toHaveLength(0)
    const all = chapters(replay)
    for (const c of all) expect(chapters(replay, c.turn - 1).some((x) => x.key === c.key)).toBe(false)
  })
  it('calls for a cutscene only on the turn of a logged objective', () => {
    if (!replay) return
    const turns = new Map<number, string>()
    for (let t = 0; t <= replay.lastTurn; t++) {
      const id = cutsceneFor(replay, t)
      if (id) turns.set(t, id)
      const logged = (replay.turnEvents[t] ?? []).some((e) => e.type === 'ObjectiveCompleted' && (e.objectiveId === 'unlockVault' || e.objectiveId === 'verifyRecord'))
      expect(!!id).toBe(logged)
    }
  })
  it('never claims cause in its words', () => {
    for (const c of Object.values(CUTSCENES)) for (const l of c.lines) expect(l).not.toMatch(/because (of )?you|you (made|caused|forced)|thanks to you/i)
  })
})
