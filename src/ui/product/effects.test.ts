import { describe, expect, it } from 'vitest'
import { createBuiltInAgent, isDirectorRule, loadReplay, resimulate } from '../../engine'
import type { ExperimentPlan, GameEvent, Replay, TimedCommand } from '../../engine'
import { FakeStore } from '../../storage/fakeStore'
import { DEFAULT_SOUND, SOUND_KEY, loadSoundPrefs, saveSoundPrefs } from '../audio/soundPrefs'
import { voiceLines } from './archiveVoice'
import { LOST_PROPERTY, effectLine, effectOf } from './sceneEffects'

// What the archive shows and says when the human acts: only ever from the logged events. Seed 3, the neutral agent, the
// archive's own rules off (turns from liveActs.test.ts): take on 57 → 58; shift on 297 is refused on 298; shift on 330
// is carried out on 331.
const PLAN: ExperimentPlan = { rules: [], intensity: 'standard', lighting: 'lit' }
function run(commands: TimedCommand[]): Replay {
  const live = resimulate({ seed: 3, personality: 'neutral', agent: createBuiltInAgent({ personality: 'neutral' }), plan: PLAN, commands, rules: 'dread-v1' })
  const loaded = loadReplay(live.events())
  if (!loaded.ok) throw new Error('no replay')
  return loaded.replay
}
const actEvents = (r: Replay) => r.events.filter((e): e is Extract<GameEvent, { type: 'GhostIntervention' | 'InterventionSuppressed' }> => (e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && isDirectorRule(e.ruleId))

describe('scene effects come only from the logged change', () => {
  const r = run([{ turn: 58, act: 'takeCarried' }])
  it('a take: the item that really left its hands, from where it really stood, toward Lost Property', () => {
    const [take] = actEvents(r)
    const fx = take ? effectOf(r, take.seq) : null
    const seen = r.events.find((e) => e.type === 'ObservationMade' && e.turn === 58)
    expect(fx).toMatchObject({ kind: 'take', turn: 58, item: 'clearanceTag', toward: LOST_PROPERTY })
    expect(fx?.kind === 'take' && seen?.type === 'ObservationMade' && fx.at).toEqual(seen?.type === 'ObservationMade' ? seen.observation.agentPosition : null)
    expect(fx && effectLine(fx).line).toBe('The clearance tag it carried is in Lost Property now.')
  })

  it('a refusal draws no change at all: only that it was refused, why, and that nothing changed', () => {
    const refusedRun = run([{ turn: 298, act: 'shiftCorridor' }])
    const [refused] = actEvents(refusedRun)
    expect(refused?.type).toBe('InterventionSuppressed')
    const fx = refused ? effectOf(refusedRun, refused.seq) : null
    expect(fx).toMatchObject({ kind: 'refused', guard: true, act: 'shiftCorridor' })
    expect(fx && 'closing' in fx).toBe(false)
    expect(fx && effectLine(fx)).toEqual({ title: 'Refused · Solvability Guard', line: 'The Solvability Guard stopped it: to shift the corridor then would have made the mission impossible. The archive is unchanged. Your Dread is returned.' })
    expect(fx && effectLine(fx, false).line).toMatch(/You still hold the act\.$/)
  })

  it('a corridor shift: the layout that really closed and the one that opened, square by square from the map', () => {
    const shifted = run([{ turn: 331, act: 'shiftCorridor' }])
    const [shift] = actEvents(shifted)
    const fx = shift ? effectOf(shifted, shift.seq) : null
    const change = shifted.events.find((e) => e.type === 'StateChanged' && e.causeEventId === shift?.seq)
    const layout = change?.type === 'StateChanged' ? change.changes.find((c) => c.field === 'layout') : undefined
    expect(fx).toMatchObject({ kind: 'corridor', from: layout?.from, to: layout?.to })
    expect(fx?.kind === 'corridor' && fx.closing.length > 0 && fx.opening.length > 0).toBe(true)
  })

  it('a shuffle: the shelf it was really on and the shelf it really went to, in the room they are in', () => {
    const at52 = resimulate({ seed: 3, personality: 'neutral', agent: createBuiltInAgent({ personality: 'neutral' }), plan: PLAN, commands: [], upTo: 52, rules: 'dread-v1' })
    const loaded = loadReplay(at52.events())
    if (!loaded.ok) throw new Error('no replay')
    const shelves = Object.values(loaded.replay.initialWorld.entities).filter((e) => e.kind === 'shelfSlot')
    const aimed = shelves.find((s) => s.kind === 'shelfSlot' && at52.check({ act: 'shuffleShelf', target: s.fields.position }).ok)
    if (!aimed || aimed.kind !== 'shelfSlot') throw new Error('no shelf')
    const shuffled = run([{ turn: 53, act: 'shuffleShelf', target: aimed.fields.position }])
    const [shuffle] = actEvents(shuffled)
    const fx = shuffle ? effectOf(shuffled, shuffle.seq) : null
    expect(fx).toMatchObject({ kind: 'shuffle', from: aimed.fields.position, fromShelf: aimed.fields.designation })
    expect(fx && effectLine(fx).line).toMatch(new RegExp(`on shelf ${aimed.fields.designation} is now on shelf [A-Z]\\d+`))
  })

  it('an ordinary event is not an effect', () => {
    expect(effectOf(r, 1)).toBeNull()
  })
})

describe('the archive’s voice', () => {
  it('speaks only at logged milestones, once each, and never says who caused what', () => {
    const r = run([{ turn: 58, act: 'takeCarried' }, { turn: 298, act: 'shiftCorridor' }])
    const lines = voiceLines(r)
    expect(new Set(lines.map((l) => l.key)).size).toBe(lines.length)
    expect(lines.length).toBeLessThan(20)
    expect(lines.map((l) => l.key)).toEqual(expect.arrayContaining(['room:stacks', 'act:takeCarried', 'objective:unlockVault', 'objective:escape']))
    for (const l of lines) expect(l.text).not.toMatch(/\byou\b|because|caused|your act/i)
    // Every line's turn holds the event it speaks of.
    const take = lines.find((l) => l.key === 'act:takeCarried')
    expect(take?.turn).toBe(58)
    const vault = lines.find((l) => l.key === 'objective:unlockVault')
    expect(r.events.some((e) => e.type === 'ObjectiveCompleted' && e.objectiveId === 'unlockVault' && e.turn === vault?.turn)).toBe(true)
    // Dread regained is said when it was regained (the take spent 3, so the vault gives 2 back).
    expect(lines.some((l) => l.key === 'dread:unlockVault' && l.turn === vault?.turn && /\+2 DREAD/.test(l.text))).toBe(true)
  })
  it('a refusal is spoken of as a refusal', () => {
    const lines = voiceLines(run([{ turn: 298, act: 'shiftCorridor' }]))
    expect(lines.find((l) => l.key === 'refused')).toMatchObject({ turn: 298 })
    expect(lines.some((l) => l.key === 'act:shiftCorridor')).toBe(false)
  })
})

describe('sound settings', () => {
  it('default: on, at a low volume; saved and read back; anything unreadable falls back to the default', () => {
    expect(loadSoundPrefs(new FakeStore())).toEqual(DEFAULT_SOUND)
    expect(DEFAULT_SOUND.volume).toBeLessThan(0.5)
    const store = new FakeStore()
    saveSoundPrefs(store, { muted: true, volume: 0.8 })
    expect(loadSoundPrefs(store)).toEqual({ muted: true, volume: 0.8 })
    saveSoundPrefs(store, { muted: false, volume: 7 })
    expect(loadSoundPrefs(store).volume).toBe(1)
    expect(loadSoundPrefs(new FakeStore({ [SOUND_KEY]: '{"muted":"yes"}' }))).toEqual(DEFAULT_SOUND)
    expect(loadSoundPrefs(new FakeStore({ [SOUND_KEY]: 'not json' }))).toEqual(DEFAULT_SOUND)
    expect(loadSoundPrefs(null)).toEqual(DEFAULT_SOUND)
  })
})
