import { describe, expect, it } from 'vitest'
import { commandsOf, hashLog, isDirectorRule } from '../../engine'
import type { ExperimentPlan, GameEvent, LiveCommand } from '../../engine'
import { FakeStore } from '../../storage/fakeStore'
import { MISSION_KEY, loadMissionInProgress, saveMissionInProgress } from '../../storage/missionInProgress'
import { LiveSession } from './liveSession'
import type { MissionInput } from './liveSession'

// A confirmed act takes effect on the NEXT turn, so until then it is in no log. These tests hold that it survives
// leaving the mission screen and reloading, is carried out exactly once on the right turn, keeps the Guard's verdict,
// and leaves the log (and so its fingerprint) exactly as an uninterrupted mission would. Seed 3, the neutral agent and
// the archive's own rules off, as in the engine's live act tests (liveActs.test.ts), whose measured turns are reused:
// a take given on turn 57 lands on 58; a corridor shift given on 297 would trap the agent (the Guard refuses it on 298);
// one given on 330 is carried out on 331.
const PLAN: ExperimentPlan = { rules: [], intensity: 'standard', lighting: 'lit' }
const INPUT: MissionInput = { seed: 3, personality: 'neutral', plan: PLAN }
const TAKE: LiveCommand = { act: 'takeCarried' }
const SHIFT: LiveCommand = { act: 'shiftCorridor' }

const playTo = (session: LiveSession, turn: number) => {
  while (!session.live.ended && session.live.turn < turn) session.step()
}
const playOut = (session: LiveSession) => {
  while (!session.live.ended) session.step()
  return session.live.events()
}
/** The same mission played without interruption, each act given on the turn listed. */
function uninterrupted(given: Readonly<Record<number, LiveCommand>>): readonly GameEvent[] {
  const session = LiveSession.start(INPUT)
  while (!session.live.ended) {
    const act = given[session.live.turn]
    if (act) expect(session.command(act).ok).toBe(true)
    session.step()
  }
  return session.live.events()
}
/** The human's acts in a log: which, how it went, and on which turn. */
const actsIn = (events: readonly GameEvent[]) =>
  events.filter((e) => (e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && isDirectorRule(e.ruleId)).map((e) => `${e.type === 'GhostIntervention' ? 'applied' : 'refused'} ${e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed' ? e.directorCommand?.act : ''}@${e.turn}`)
/** Leaving the screen: the app keeps the session's exact progress in memory and the screen is built again from it. */
function leaveAndReturn(session: LiveSession): LiveSession {
  const p = session.progress()
  const back = LiveSession.resume(INPUT, p.commands, p.turn, p.prefixHash, p.pending)
  if (!back) throw new Error('did not resume')
  return back
}
/** A reload: the progress saved to this device, read back as the app reads it, and the mission resumed from that. */
function reload(session: LiveSession, store = new FakeStore()): LiveSession {
  saveMissionInProgress(store, { seed: INPUT.seed, personality: INPUT.personality, agentName: 'Night Clerk', look: null, plan: PLAN, ...session.progress() })
  const saved = loadMissionInProgress(store)
  if (!saved) throw new Error('nothing saved')
  const back = LiveSession.resume(INPUT, saved.commands, saved.turn, saved.prefixHash, saved.pending)
  if (!back) throw new Error('did not resume')
  return back
}

describe('a confirmed act survives leaving and reloading, and is carried out exactly once', () => {
  const reference = uninterrupted({ 57: TAKE })

  it('the reference: given on turn 57, the take is carried out once, on turn 58', () => {
    expect(actsIn(reference)).toEqual(['applied takeCarried@58'])
  })

  it('confirm → leave the mission at once → return: the act is still pending for turn 58, then carried out once; the log is identical', () => {
    const session = LiveSession.start(INPUT)
    playTo(session, 57)
    expect(session.command(TAKE)).toEqual({ ok: true, turn: 58 })
    const back = leaveAndReturn(session)
    expect(back.live.turn).toBe(57)
    expect(back.pending()).toEqual([{ act: 'takeCarried', turn: 58 }])
    expect(back.live.acts()).toMatchObject({ spent: [], queued: ['takeCarried'] })
    const events = playOut(back)
    expect(actsIn(events)).toEqual(['applied takeCarried@58'])
    expect(hashLog(events)).toBe(hashLog(reference))
  })

  it('confirm → reload before the next turn: the saved mission holds the act; it is restored and carried out once; the log is identical', () => {
    const session = LiveSession.start(INPUT)
    playTo(session, 57)
    session.command(TAKE)
    const store = new FakeStore()
    const back = reload(session, store)
    expect(JSON.parse(store.getItem(MISSION_KEY) ?? '{}').pending).toEqual([{ act: 'takeCarried', turn: 58 }])
    expect(back.pending()).toEqual([{ act: 'takeCarried', turn: 58 }])
    const events = playOut(back)
    expect(actsIn(events)).toEqual(['applied takeCarried@58'])
    expect(hashLog(events)).toBe(hashLog(reference))
  })

  it('confirm → reload three times → play: still one act, queued once, carried out once; reloading after it landed does not give it again', () => {
    const session = LiveSession.start(INPUT)
    playTo(session, 57)
    session.command(TAKE)
    let back = reload(reload(reload(session)))
    expect(back.pending()).toEqual([{ act: 'takeCarried', turn: 58 }])
    expect(back.live.acts().queued).toEqual(['takeCarried'])
    back.step()
    expect(actsIn(back.live.events())).toEqual(['applied takeCarried@58'])
    expect(back.progress().pending).toEqual([])
    back = reload(back)
    expect(back.pending()).toEqual([])
    expect(commandsOf(back.live.events())).toEqual([{ act: 'takeCarried', turn: 58 }])
    const events = playOut(back)
    expect(actsIn(events)).toEqual(['applied takeCarried@58'])
    expect(hashLog(events)).toBe(hashLog(reference))
  })

  it('confirm → the next turn: carried out exactly once, then spent; it cannot be given again, and is no longer pending', () => {
    const session = LiveSession.start(INPUT)
    playTo(session, 57)
    session.command(TAKE)
    expect(session.command(TAKE)).toEqual({ ok: false, reason: 'That act is already on its way: it takes effect this turn.' })
    session.step()
    expect(actsIn(session.live.events())).toEqual(['applied takeCarried@58'])
    expect(session.pending()).toEqual([])
    expect(session.live.acts()).toMatchObject({ spent: ['takeCarried'], queued: [] })
    expect(session.command(TAKE)).toEqual({ ok: false, reason: 'You have already used that act in this experiment.' })
    expect(actsIn(playOut(session))).toEqual(['applied takeCarried@58'])
  })

  it('confirm → reload → the Guard refuses it: logged once as refused, nothing spent, the act still available and later carried out; the log is identical', () => {
    const reference2 = uninterrupted({ 297: SHIFT, 330: SHIFT })
    expect(actsIn(reference2)).toEqual(['refused shiftCorridor@298', 'applied shiftCorridor@331'])
    const session = LiveSession.start(INPUT)
    playTo(session, 297)
    session.command(SHIFT)
    let back = reload(reload(session))
    back.step()
    expect(actsIn(back.live.events())).toEqual(['refused shiftCorridor@298'])
    expect(back.live.acts()).toMatchObject({ spent: [], queued: [] })
    expect(back.live.acts().available).toContain('shiftCorridor')
    back = reload(back)
    expect(back.live.acts().available).toContain('shiftCorridor')
    playTo(back, 330)
    expect(back.command(SHIFT)).toEqual({ ok: true, turn: 331 })
    back = reload(back)
    const events = playOut(back)
    expect(actsIn(events)).toEqual(['refused shiftCorridor@298', 'applied shiftCorridor@331'])
    expect(hashLog(events)).toBe(hashLog(reference2))
  })

  it('no pending act → a reload is as before: nothing pending saved, the same turn and the same log', () => {
    const session = LiveSession.start(INPUT)
    playTo(session, 57)
    session.command(TAKE)
    playTo(session, 100)
    const store = new FakeStore()
    const back = reload(session, store)
    expect(JSON.parse(store.getItem(MISSION_KEY) ?? '{}').pending).toEqual([])
    expect(back.live.turn).toBe(100)
    expect(back.pending()).toEqual([])
    expect(hashLog(back.live.events())).toBe(hashLog(session.live.events()))
    expect(hashLog(playOut(back))).toBe(hashLog(reference))
  })
})

describe('the saved mission’s pending acts', () => {
  const base = () => {
    const session = LiveSession.start(INPUT)
    playTo(session, 57)
    return { version: 1, seed: 3, personality: 'neutral', agentName: 'Night Clerk', look: null, plan: PLAN, ...session.progress() }
  }
  const load = (record: object) => loadMissionInProgress(new FakeStore({ [MISSION_KEY]: JSON.stringify(record) }))

  it('a record saved before pending acts existed (no field) loads with none, and resumes as before', () => {
    const { pending: _omitted, ...old } = base()
    void _omitted
    const saved = load(old)
    expect(saved?.pending).toEqual([])
    expect(saved && LiveSession.resume(INPUT, saved.commands, saved.turn, saved.prefixHash, saved.pending)?.live.turn).toBe(57)
  })

  it('refused: a pending act for any turn but the next, the same act twice, or one that is not a valid act', () => {
    expect(load({ ...base(), pending: [{ act: 'takeCarried', turn: 58 }] })?.pending).toEqual([{ act: 'takeCarried', turn: 58 }])
    expect(load({ ...base(), pending: [{ act: 'takeCarried', turn: 59 }] })).toBeNull()
    expect(load({ ...base(), pending: [{ act: 'takeCarried', turn: 57 }] })).toBeNull()
    expect(load({ ...base(), pending: [{ act: 'takeCarried', turn: 58 }, { act: 'takeCarried', turn: 58 }] })).toBeNull()
    expect(load({ ...base(), pending: [{ act: 'haunt', turn: 58 }] })).toBeNull()
  })

  it('a pending act the engine would not accept again for that turn is not resumed (the mission starts fresh instead)', () => {
    const record = base()
    // The take is already carried out by turn 58; a record claiming it is still pending then cannot be resumed.
    const session = LiveSession.start(INPUT)
    playTo(session, 57)
    session.command(TAKE)
    playTo(session, 60)
    const p = session.progress()
    expect(LiveSession.resume(INPUT, p.commands, p.turn, p.prefixHash, [{ act: 'takeCarried', turn: 61 }])).toBeNull()
    expect(LiveSession.resume(INPUT, record.commands, record.turn, record.prefixHash, [{ act: 'takeCarried', turn: 60 }])).toBeNull()
  })
})

describe('under the Dread rules, a repeated act survives a reload and is carried out once', () => {
  const DREAD: MissionInput = { ...INPUT, rules: 'dread-v1' }
  const save = (session: LiveSession, store = new FakeStore()) => {
    saveMissionInProgress(store, { seed: 3, personality: 'neutral', agentName: 'Night Clerk', look: null, plan: PLAN, liveRules: 'dread-v1', ...session.progress() })
    return loadMissionInProgress(store)
  }
  it('two shifts: the second confirmed, then reloaded twice; it lands once, Dread is counted the same, the log matches', () => {
    const session = LiveSession.start(DREAD)
    playTo(session, 330)
    expect(session.command(SHIFT).ok).toBe(true)
    session.step()
    playTo(session, 334)
    expect(session.command(SHIFT)).toEqual({ ok: true, turn: 335 })
    let saved = save(session)
    expect(saved?.liveRules).toBe('dread-v1')
    let back = saved && LiveSession.resume({ ...DREAD }, saved.commands, saved.turn, saved.prefixHash, saved.pending)
    saved = back ? save(back) : null
    back = saved && LiveSession.resume({ ...DREAD }, saved.commands, saved.turn, saved.prefixHash, saved.pending)
    if (!back) throw new Error('did not resume')
    expect(back.live.standing()).toMatchObject({ dread: 2, reserved: 4 })
    back.step()
    expect(actsIn(back.live.events())).toEqual(['applied shiftCorridor@331', 'applied shiftCorridor@335'])
    expect(back.live.standing()).toMatchObject({ dread: 2, reserved: 0, acts: { shiftCorridor: { usesLeft: 0 } } })
    // The same mission, never interrupted.
    const straight = LiveSession.start(DREAD)
    while (!straight.live.ended) {
      if (straight.live.turn === 330 || straight.live.turn === 334) straight.command(SHIFT)
      straight.step()
    }
    expect(hashLog(playOut(back))).toBe(hashLog(straight.live.events()))
  })
  it('a saved mission without rules (made before Dread) resumes under the original one-use rules', () => {
    const session = LiveSession.start(INPUT)
    playTo(session, 57)
    session.command(TAKE)
    playTo(session, 60)
    const store = new FakeStore()
    saveMissionInProgress(store, { seed: 3, personality: 'neutral', agentName: 'Night Clerk', look: null, plan: PLAN, ...session.progress() })
    const saved = loadMissionInProgress(store)
    expect(saved?.liveRules).toBeUndefined()
    const back = saved && LiveSession.resume(INPUT, saved.commands, saved.turn, saved.prefixHash, saved.pending)
    expect(back?.live.standing().rules).toBe('once-v1')
    expect(back?.live.check(TAKE)).toEqual({ ok: false, reason: 'You have already used that act in this experiment.' })
  })
})

// Under the haunt rules an act carries where the Redactor stood. A reload before it lands must give it back to the
// engine with that position, or the engine refuses it ("say where the Redactor is standing") and the mission is lost.
describe('resuming a haunt mission with a shove not yet carried out', () => {
  it('keeps the shove, where it was given from, and plays on to the same log as an uninterrupted mission', () => {
    const input: MissionInput = { ...INPUT, rules: 'haunt-v1' }
    const session = LiveSession.start(input)
    playTo(session, 40)
    const agent = session.frame().view?.position
    expect(agent).toBeTruthy()
    const at = { x: agent!.x - 1, y: agent!.y }
    const queued = session.command({ act: 'shove', at })
    expect(queued.ok).toBe(true)
    const saved = session.progress()
    expect(saved.pending).toHaveLength(1)
    expect(saved.pending[0]?.at).toEqual(at)
    // Through storage, as a reload does.
    const store = new FakeStore()
    saveMissionInProgress(store, { seed: 3, personality: 'neutral', agentName: 'Night Clerk', look: null, plan: PLAN, ...saved, liveRules: 'haunt-v1' })
    const back = loadMissionInProgress(store)
    expect(back).not.toBeNull()
    const resumed = LiveSession.resume(input, back!.commands, back!.turn, back!.prefixHash, back!.pending)
    expect(resumed).not.toBeNull()
    expect(resumed!.pending()).toEqual(saved.pending)
    const direct = LiveSession.start(input)
    playTo(direct, 40)
    expect(direct.command({ act: 'shove', at }).ok).toBe(true)
    expect(hashLog(playOut(resumed!))).toBe(hashLog(playOut(direct)))
  })
})
