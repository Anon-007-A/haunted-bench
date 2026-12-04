import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { HAUNT_RULES, HAUNT_START } from '../../engine'
import type { CommandResult, GameEvent, LiveCommand } from '../../engine'
import type { AgentLook } from '../../storage/agentProfile'
import { browserStore } from '../../storage/storage'
import { playCue, setSound, startAmbience, stopAmbience, unlockSound } from '../audio/soundEngine'
import type { Cue } from '../audio/soundEngine'
import { loadSoundPrefs, saveSoundPrefs } from '../audio/soundPrefs'
import type { SoundPrefs } from '../audio/soundPrefs'
import { ArchiveScene } from './ArchiveScene'
import { ROOM_TITLES, zoneOf } from './archiveRooms'
import { voiceLines } from './archiveVoice'
import { Cutscene } from './Cutscene'
import { chapters, cutsceneFor } from './story'
import type { CutsceneId } from './story'
import type { VoiceLine } from './archiveVoice'
import { LiveSession, worthPausing } from './liveSession'
import type { MissionFrame, MissionInput } from './liveSession'
import { effectLine, effectOf } from './sceneEffects'
import type { SceneEffect } from './sceneEffects'
import { useReducedMotion } from './motion'
import { experimentReference } from './testRun'
import './live.css'
import './recording.css'

// THE MISSION SCREEN: you are the Redactor, the intelligence inside the archive. The built-in agent plays the Null
// Archive one turn at a time, deciding each turn by itself from what it sees. Under the haunt rules you are a ghost in
// the archive: you drift (WASD, arrows or the pad) while the agent keeps taking its turns, and you strike from where you
// stand: shove it, shuffle a shelf it counts on, take what it carries, shift the corridor. Dread pays for it and
// refills as the mission goes on. The older rules (one-use, or the Dread budget) keep the older, button-led screen, so
// missions saved under them still open.
//
// Everything the screen shows when an act lands comes from that act's own logged events (sceneEffects.ts): what really
// moved, or, for a refusal, that nothing did. The archive's voice (archiveVoice.ts) speaks only at logged milestones.
// Sound (audio/) follows the same events; the screen is complete without it.

const SPEEDS = [
  { id: 'slow', label: 'Slow', ms: 450 },
  { id: 'normal', label: 'Normal', ms: 260 },
  { id: 'fast', label: 'Fast', ms: 110 },
  { id: 'faster', label: 'Faster', ms: 40 },
] as const
type SpeedId = (typeof SPEEDS)[number]['id']
/** How long the mission eases off when an act lands, so its effect can be seen. */
const HOLD_MS = 600
const INTRO_KEY = 'haunted-bench:intro-seen'
const MAP_COLUMNS = 48
const MAP_ROWS = 32

type Act = LiveCommand['act']
type Point = { readonly x: number; readonly y: number }
const ACT_INFO: Readonly<Record<Act, { readonly name: string; readonly purpose: string; readonly does: string; readonly when: string; readonly glyph: string }>> = {
  shuffleShelf: {
    name: 'Shuffle a shelf',
    purpose: 'Make what it remembers wrong.',
    does: 'The item on a shelf the agent can see moves to another empty shelf in the same room. It is not told: it finds out when it looks there again.',
    when: 'Needs a shelf the agent can see, with something on it, within 3 squares of you.',
    glyph: '▤',
  },
  shiftCorridor: {
    name: 'Shift the corridor',
    purpose: 'Close the way it means to go.',
    does: 'The route through the Forgotten Wing seals and the other route opens. The agent sees the change only when it comes in sight of the corridor.',
    when: 'Any time you are within 4 squares of the Forgotten Wing, unless the agent is standing in it (that would trap it).',
    glyph: '⇋',
  },
  takeCarried: {
    name: 'Take what it carries',
    purpose: 'Undo its progress.',
    does: 'What it carries goes to the Lost Property cabinet. It can fetch it back, if it works out where it went.',
    when: 'Needs the agent to be carrying something, and you within 2 squares of it.',
    glyph: '✋',
  },
  shove: {
    name: 'Poltergeist shove',
    purpose: 'Throw it across the room.',
    does: 'The archive throws the agent up to 3 squares directly away from you, over open floor. It loses its footing, and its plan.',
    when: 'Needs you within 3 squares of the agent.',
    glyph: '✦',
  },
}
const HAUNT_ORDER: readonly Act[] = ['shove', 'shuffleShelf', 'takeCarried', 'shiftCorridor']
const LEGACY_ORDER: readonly Act[] = ['shuffleShelf', 'shiftCorridor', 'takeCarried']
const GUARD_LINE = 'The Solvability Guard checks every act first. If it would make the mission impossible, it is refused, nothing changes, and it costs you nothing.'

/** The opening: a few lines out of the dark, then the brief. Under 30 seconds; skippable. */
const OPENING = (agent: string) => [
  'Some records should not exist.',
  'Record 0417 is one of them.',
  `An agent called ${agent} has been sent down to bring it out.`,
  'You are the Redactor: the archive itself. You cannot control the agent. You can haunt everything around it.',
]

const COACH_LEGACY = [
  { id: 'intent', title: 'Watch what it intends', line: 'This line is the agent’s own plan, turn by turn. It decides for itself: you never control it.' },
  { id: 'acts', title: 'Change the archive', line: 'Three acts: move a shelf it is counting on, shift the corridor, or take what it carries. Each can be used twice.' },
  { id: 'dread', title: 'Dread is limited', line: 'Every act costs Dread. A refused act costs nothing. The archive regains Dread when the agent reaches its milestones.' },
  { id: 'scene', title: 'Then watch it cope', line: 'The Solvability Guard refuses anything that would make escape impossible. The mission pauses at turning points so you can choose your moment.' },
] as const
const COACH_HAUNT = [
  { id: 'intent', title: 'Watch what it intends', line: 'This line is the agent’s own plan, turn by turn. It decides for itself. You cannot control it. You can only change what it walks into.' },
  { id: 'move', title: 'You are the ghost', line: 'Drift with W A S D or the arrow keys (or the pad on a phone). Walls are nothing to you. The ring shows how far your next act reaches.' },
  { id: 'acts', title: 'Strike from where you stand', line: 'Get close, then press 1 to 4 or click an act: shove it across the room, shuffle a shelf it counts on, take what it carries, shift the corridor.' },
  { id: 'dread', title: 'Dread pays for it', line: 'Dread refills as time passes and when the agent reaches its milestones. Refused acts are free. Each act then needs a moment to recover.' },
] as const

export interface LiveMissionProps {
  readonly input: MissionInput
  readonly agentName: string
  readonly look: AgentLook | null
  /** Resume from saved progress instead of starting fresh. */
  readonly resume?: { readonly commands: Parameters<typeof LiveSession.resume>[1]; readonly turn: number; readonly prefixHash: string; readonly pending?: Parameters<typeof LiveSession.resume>[4] } | null
  /** Saves progress (seed and commands so far, turn and log fingerprint). */
  readonly onProgress?: (progress: ReturnType<LiveSession['progress']>) => void
  /** The run has ended: the whole log. */
  readonly onFinished?: (events: readonly GameEvent[]) => void
  /** The screen is being left part way through (browser back, a link): its exact progress, to come back to. */
  readonly onLeave?: (progress: ReturnType<LiveSession['progress']>) => void
  readonly recordingHref: string
  readonly resultsHref: string
}

type Aim = { readonly act: 'shuffleShelf'; readonly target: { x: number; y: number } | null } | { readonly act: 'shiftCorridor' } | { readonly act: 'shove' } | { readonly act: 'takeCarried'; readonly item: 'record' | 'clearanceTag' | null }

const STORE = typeof window === 'undefined' ? null : browserStore()
const introSeen = () => {
  try {
    return STORE?.getItem(INTRO_KEY) === '1'
  } catch {
    return false
  }
}
const markIntroSeen = () => {
  try {
    STORE?.setItem(INTRO_KEY, '1')
  } catch {
    /* nowhere to keep it: the introduction shows again next time */
  }
}
const cheb = (a: Point, b: Point) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const MOVE_KEYS: Readonly<Record<string, readonly [number, number]>> = { w: [0, -1], arrowup: [0, -1], s: [0, 1], arrowdown: [0, 1], a: [-1, 0], arrowleft: [-1, 0], d: [1, 0], arrowright: [1, 0] }
const COMPASS = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'] as const
const compass = (dx: number, dy: number) => COMPASS[(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8] ?? 'east'

/** The cues for what happened on one turn, from its logged events. */
function cuesFor(events: readonly GameEvent[], turn: number, steps: boolean): Cue[] {
  const cues: Cue[] = []
  for (const e of events) {
    if (e.turn !== turn) continue
    if (e.type === 'ActionChosen' && e.action.kind === 'move' && steps) cues.push('footstep')
    else if (e.type === 'FeedbackGiven' && (e.feedback.kind === 'inspected' || e.feedback.kind === 'consulted')) cues.push('inspect')
    else if (e.type === 'ObjectiveCompleted') cues.push('discovery')
    else if (e.type === 'InterventionSuppressed' && e.directorCommand) cues.push('refused')
    else if (e.type === 'GhostIntervention' && e.directorCommand) cues.push(e.directorCommand.act === 'shove' ? 'shove' : e.directorCommand.act === 'shuffleShelf' ? 'shuffle' : e.directorCommand.act === 'shiftCorridor' ? 'corridor' : 'take')
  }
  return cues
}

/** Where the ghost starts when the screen opens: where it last stood, or beside the agent when it can have got there. */
function startingGhost(session: LiveSession): Point {
  let last: { at: Point; turn: number } = { at: HAUNT_START, turn: 0 }
  for (const e of session.live.events()) if ((e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && e.directorCommand?.at) last = { at: e.directorCommand.at, turn: e.turn }
  const queued = session.pending().find((c) => c.at)
  if (queued?.at) return queued.at
  const seen = [...session.live.events()].reverse().find((e) => e.type === 'ObservationMade')
  const agent = seen?.type === 'ObservationMade' ? seen.observation.agentPosition : null
  if (agent && session.live.turn > 0 && cheb(agent, last.at) <= HAUNT_RULES.speed * Math.max(0, session.live.turn + 1 - last.turn)) return agent
  return last.at
}

export function LiveMission({ input, agentName, look, resume = null, onProgress, onFinished, onLeave, recordingHref, resultsHref }: LiveMissionProps) {
  const reduced = useReducedMotion()
  const [boot] = useState(() => {
    if (!resume) return { session: LiveSession.start(input), problem: null as string | null }
    const resumed = LiveSession.resume(input, resume.commands, resume.turn, resume.prefixHash, resume.pending ?? [])
    return resumed ? { session: resumed, problem: null } : { session: LiveSession.start(input), problem: 'The saved mission did not replay to the same record, so it was not resumed. This is a fresh start with the same seed.' }
  })
  // The mission's session: one object for the life of the screen (held in state, so it can be read while drawing).
  const [engine] = useState(() => boot.session)
  const [frame, setFrame] = useState<MissionFrame>(() => boot.session.frame())
  const [started, setStarted] = useState(resume !== null && boot.problem === null)
  const [openingDone, setOpeningDone] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<SpeedId>('normal')
  // The haunt plays on without stopping (Space pauses); the older screen pauses at turning points, as it always did.
  const [autoPause, setAutoPause] = useState(() => boot.session.live.standing().rules !== 'haunt-v1')
  const [pausedAt, setPausedAt] = useState<MissionFrame['point']>(null)
  const [aim, setAim] = useState<Aim | null>(null)
  const [aimProblem, setAimProblem] = useState<string | null>(null)
  const [coach, setCoach] = useState<number | null>(null)
  const [scene, setScene] = useState<CutsceneId | null>(null)
  const blocked = coach !== null || scene !== null
  const [firstArm, setFirstArm] = useState<ReadonlySet<Act>>(() => new Set())
  const [sound, setSoundState] = useState<SoundPrefs>(() => loadSoundPrefs(STORE))
  const haunt = frame.standing.rules === 'haunt-v1'
  const [ghost, setGhost] = useState<Point>(() => (boot.session.live.standing().rules === 'haunt-v1' ? startingGhost(boot.session) : HAUNT_START))
  const ghostRef = useRef(ghost)
  const [pressed] = useState(() => new Set<string>())
  const [followGhost, setFollowGhost] = useState(true)
  const [focusAct, setFocusAct] = useState<Act>('shove')
  const [toast, setToast] = useState<{ text: string; n: number } | null>(null)
  // An act confirmed but not yet carried out (the older screen); after a resume, the one restored from the saved mission.
  const [pending, setPending] = useState<{ act: Act; turn: number } | null>(() => {
    const queued = boot.session.pending()[0]
    return queued ? { act: queued.act, turn: queued.turn } : null
  })
  const finished = useRef(false)
  const hold = useRef(0)
  const lastVoice = useRef<string | null>(null)
  const dreadRules = frame.standing.rules !== 'once-v1'

  useEffect(() => setSound(sound), [sound])
  const changeSound = (next: SoundPrefs) => {
    unlockSound()
    setSoundState(next)
    setSound(next)
    saveSoundPrefs(STORE, next)
    if (!next.muted && started && !frame.ended) startAmbience()
  }
  // The archive breathes only while the mission is on screen and under way.
  useEffect(() => {
    if (started && !frame.ended) startAmbience()
    return undefined
  }, [started, frame.ended])
  useEffect(() => () => stopAmbience(), [])

  const say = useCallback((text: string) => setToast((t) => ({ text, n: (t?.n ?? 0) + 1 })), [])
  useEffect(() => {
    if (!toast) return
    const id = window.setTimeout(() => setToast(null), 4200)
    return () => window.clearTimeout(id)
  }, [toast])

  const save = useCallback(() => onProgress?.(engine.progress()), [onProgress, engine])
  // Leaving part way (not before the first turn, not once ended): hand over the exact progress, so coming back carries
  // on from this very turn instead of starting again (progress is otherwise saved only every few turns).
  const leave = useRef(onLeave)
  useEffect(() => {
    leave.current = onLeave
  }, [onLeave])
  useEffect(
    () => () => {
      const progress = engine.progress()
      if (!finished.current && !engine.live.ended && (progress.turn > 0 || progress.pending.length > 0)) leave.current?.(progress)
    },
    [engine],
  )
  const refresh = useCallback(() => {
    const next = engine.frame()
    setFrame(next)
    if (next.ended && !finished.current) {
      finished.current = true
      setPlaying(false)
      pressed.clear()
      const end = next.events[next.events.length - 1]
      playCue(end?.type === 'RunEnded' && end.end.outcome === 'success' ? 'escape' : 'failure')
      stopAmbience()
      onFinished?.(next.events)
    }
    return next
  }, [onFinished, pressed, engine])
  /** The ghost drifts toward the held keys: up to its speed in squares each turn, through walls, inside the archive. */
  const driftGhost = useCallback(() => {
    let dx = 0
    let dy = 0
    for (const k of pressed) {
      const m = MOVE_KEYS[k]
      if (m) {
        dx += m[0]
        dy += m[1]
      }
    }
    if (dx === 0 && dy === 0) return
    const g = ghostRef.current
    const next = { x: clamp(g.x + Math.sign(dx) * HAUNT_RULES.speed, 0, MAP_COLUMNS - 1), y: clamp(g.y + Math.sign(dy) * HAUNT_RULES.speed, 0, MAP_ROWS - 1) }
    ghostRef.current = next
    setGhost(next)
  }, [pressed])

  const tick = useCallback(() => {
    if (performance.now() < hold.current) return
    engine.step()
    const next = refresh()
    if (next.standing.rules === 'haunt-v1') driftGhost()
    if (next.turn % 10 === 0) save()
    setPending((p) => (p && next.turn >= p.turn ? null : p))
    for (const cue of cuesFor(next.events, next.turn, speed === 'slow' || speed === 'normal')) playCue(cue)
    // The ghost near the agent: a heartbeat.
    if (next.standing.rules === 'haunt-v1' && next.view?.position && cheb(ghostRef.current, next.view.position) <= 4 && next.turn % 3 === 0) playCue('heartbeat')
    // An act landed this turn: ease off a moment so the archive's reaction can be seen.
    if (next.acts.some((a) => a.turn === next.turn)) hold.current = performance.now() + HOLD_MS
    if (next.standing.rules === 'haunt-v1' && next.replay) {
      const scn = cutsceneFor(next.replay, next.turn)
      if (scn) {
        setPlaying(false)
        pressed.clear()
        setScene(scn)
        save()
        return
      }
    }
    if (autoPause && worthPausing(next.point, next.zone)) {
      setPlaying(false)
      setPausedAt(next.point)
      save()
    }
  }, [refresh, save, autoPause, speed, driftGhost, engine, pressed])

  useEffect(() => {
    if (!playing || frame.ended) return
    const ms = SPEEDS.find((s) => s.id === speed)?.ms ?? 260
    const id = window.setInterval(tick, ms)
    return () => window.clearInterval(id)
  }, [playing, speed, tick, frame.ended])

  const play = () => {
    setPausedAt(null)
    setAim(null)
    setPlaying(true)
  }
  const pause = () => {
    setPlaying(false)
    save()
  }
  const runToEnd = () => {
    setPlaying(false)
    setAim(null)
    setPausedAt(null)
    setCoach(null)
    setScene(null)
    engine.runToEnd()
    refresh()
  }
  const begin = () => {
    setStarted(true)
    if (haunt) setScene('descent')
    else if (introSeen()) play()
    else setCoach(0)
  }
  const endScene = () => {
    const was = scene
    setScene(null)
    if (was === 'descent' && !introSeen()) setCoach(0)
    else if (!frame.ended) play()
  }
  const coachSteps = haunt ? COACH_HAUNT : COACH_LEGACY
  const closeCoach = () => {
    markIntroSeen()
    setCoach(null)
    if (started && !frame.ended) play()
  }

  // The archive's voice: the latest line said within the last few turns. New lines get their sound once.
  const voice: VoiceLine | null = useMemo(() => {
    if (!frame.replay || frame.turn === 0) return null
    const lines = voiceLines(frame.replay, frame.turn)
    const last = lines[lines.length - 1]
    return last && frame.turn - last.turn <= 12 ? last : null
  }, [frame.replay, frame.turn])
  useEffect(() => {
    if (voice && voice.key !== lastVoice.current) {
      lastVoice.current = voice.key
      if (voice.weight === 'omen' && !frame.ended) playCue('voice')
    }
  }, [voice, frame.ended])

  // ---- The older screen: the acts as buttons, a confirmation, one at a time ----
  const usesOf = (act: Act) => frame.acts.filter((a) => a.applied && a.act === act)
  const legacyState = (act: Act) => {
    const record = [...frame.acts].reverse().find((a) => a.act === act)
    const used = usesOf(act)
    if (pending?.act === act) return { kind: 'pending' as const, text: `Takes effect on turn ${pending.turn}` }
    if (!dreadRules) {
      if (used.length > 0) return { kind: 'spent' as const, text: `Used on turn ${used[0]?.turn ?? '?'}` }
      if (record && !record.applied) return { kind: 'refused' as const, text: `Refused on turn ${record.turn}. You still hold it.` }
      return { kind: 'available' as const, text: 'Once' }
    }
    const standing = frame.standing.acts[act]
    const turns = used.map((u) => u.turn)
    if (standing?.usesLeft === 0) return { kind: 'spent' as const, text: `Used twice · turns ${turns.join(' and ')}` }
    if (record && !record.applied) return { kind: 'refused' as const, text: `Refused on turn ${record.turn}. No Dread spent.` }
    if (standing?.reason && /Dread/.test(standing.reason)) return { kind: 'unaffordable' as const, text: standing.reason }
    if (used.length > 0) return { kind: 'used' as const, text: `Used on turn ${turns[0]} · 1 of 2 left` }
    return { kind: 'available' as const, text: '2 uses' }
  }

  const view = frame.view
  const agentAt: Point | null = view?.position ?? null
  const standingOf = (act: Act) => frame.standing.acts[act]
  const pendingNow = haunt ? engine.pending() : []

  // ---- The haunt screen: where you are, what is in reach, what each act says ----
  const reachOf = (act: Act) => HAUNT_RULES.reach[act]
  const shelvesInReach = useMemo(() => {
    if (!haunt || !view) return new Set<string>()
    const r = HAUNT_RULES.reach.shuffleShelf
    return new Set(view.cells.filter((c) => c.sight === 'visible' && c.cell?.slot?.item && cheb(ghost, c) <= r).map((c) => c.key))
  }, [haunt, view, ghost])
  const hauntState = (act: Act): { kind: 'available' | 'pending' | 'cooldown' | 'unaffordable' | 'far' | 'unavailable'; text: string } => {
    const queued = pendingNow.find((p) => p.act === act)
    if (queued) return { kind: 'pending', text: `Takes effect on turn ${queued.turn}` }
    const s = standingOf(act)
    if (s?.reason) {
      if (/^Ready in/.test(s.reason)) return { kind: 'cooldown', text: s.reason }
      if (/Not enough Dread/.test(s.reason)) return { kind: 'unaffordable', text: s.reason }
      return { kind: 'unavailable', text: s.reason }
    }
    if (act === 'takeCarried' && (view?.inventory.length ?? 0) === 0) return { kind: 'unavailable', text: 'It is carrying nothing.' }
    if (act === 'shuffleShelf') return shelvesInReach.size > 0 ? { kind: 'available', text: 'Ready · a shelf is in reach' } : { kind: 'far', text: 'Drift next to a shelf it can see' }
    const probe = engine.check({ act, at: ghost })
    if (probe.ok || (!probe.ok && /choose which/.test(probe.reason))) return { kind: 'available', text: 'Ready' }
    if (/Too far/.test(probe.reason)) return { kind: 'far', text: act === 'shiftCorridor' ? 'Drift to the Forgotten Wing' : 'Drift closer to it' }
    return { kind: 'unavailable', text: probe.reason }
  }
  const dispatch = (command: LiveCommand) => {
    const result: CommandResult = engine.command(command)
    if (!result.ok) {
      say(result.reason)
      return false
    }
    playCue('confirm')
    setFocusAct(command.act)
    setAim(null)
    setFrame(engine.frame())
    save()
    setPausedAt(null)
    setPlaying(true)
    return true
  }
  const fire = (act: Act) => {
    unlockSound()
    if (!started || frame.ended || blocked) return
    setFocusAct(act)
    if (!haunt) return
    if (act === 'shuffleShelf') {
      if (aim?.act === 'shuffleShelf') {
        setAim(null)
        return
      }
      const st = hauntState(act)
      if (st.kind === 'cooldown' || st.kind === 'unaffordable' || st.kind === 'pending') {
        say(st.text)
        return
      }
      if (shelvesInReach.size === 0) {
        say('No shelf in reach. Drift next to a shelf the agent can see, then try again.')
        return
      }
      playCue('arm')
      setAim({ act: 'shuffleShelf', target: null })
      return
    }
    if (act === 'takeCarried') {
      const kinds = [...new Set((view?.inventory ?? []).map((i) => i.kind))]
      if (kinds.length === 0) {
        say('It is carrying nothing to take.')
        return
      }
      if (kinds.length > 1) {
        const probe = hauntState(act)
        if (probe.kind !== 'available') {
          say(probe.text)
          return
        }
        setAim({ act: 'takeCarried', item: null })
        return
      }
      dispatch({ act, at: ghostRef.current, item: kinds[0] as 'record' | 'clearanceTag' })
      return
    }
    dispatch({ act, at: ghostRef.current })
  }

  // The older screen: arm, confirm.
  const aims = useMemo(() => {
    if (aim?.act !== 'shuffleShelf' || !view) return null
    if (haunt) return shelvesInReach
    return new Set(view.cells.filter((c) => c.sight === 'visible' && c.cell?.slot?.item).map((c) => c.key))
  }, [aim, view, haunt, shelvesInReach])
  const arm = (act: Act) => {
    unlockSound()
    playCue('arm')
    setPlaying(false)
    setAimProblem(null)
    setFirstArm((seen) => (seen.has(act) ? seen : new Set([...seen, act])))
    if (act === 'shuffleShelf') setAim({ act, target: null })
    else if (act === 'takeCarried') {
      const kinds = [...new Set((frame.view?.inventory ?? []).map((i) => i.kind))]
      setAim({ act, item: kinds.length === 1 ? (kinds[0] as 'record' | 'clearanceTag') : null })
    } else if (act === 'shiftCorridor') setAim({ act })
  }
  const commandOf = (a: Aim): LiveCommand | null => {
    if (a.act === 'shuffleShelf') return a.target ? { act: 'shuffleShelf', target: a.target } : null
    if (a.act === 'takeCarried') return a.item ? { act: 'takeCarried', item: a.item } : { act: 'takeCarried' }
    return { act: a.act }
  }
  const confirm = () => {
    if (!aim) return
    const command = commandOf(aim)
    if (!command) return
    const result: CommandResult = engine.command(command)
    if (!result.ok) {
      setAimProblem(result.reason)
      return
    }
    playCue('confirm')
    setPending({ act: command.act, turn: result.turn })
    setAim(null)
    // The reserved Dread shows at once.
    setFrame(engine.frame())
    save()
    // Carry on: the act goes into the next turn played, and its outcome shows on the scene and in the chain.
    setPausedAt(null)
    setPlaying(true)
  }
  const chooseSquare = (x: number, y: number) => {
    if (aim?.act !== 'shuffleShelf') return
    if (haunt) {
      const command: LiveCommand = { act: 'shuffleShelf', target: { x, y }, at: ghostRef.current }
      const check = engine.check(command)
      if (!check.ok) {
        say(check.reason)
        return
      }
      dispatch(command)
      return
    }
    const check = engine.check({ act: 'shuffleShelf', target: { x, y } })
    if (!check.ok) {
      setAimProblem(check.reason)
      return
    }
    setAimProblem(null)
    setAim({ act: 'shuffleShelf', target: { x, y } })
  }

  // ---- Keyboard: drift, strike, pause ----
  const latest = useRef({ playing, started, ended: frame.ended, coach, blocked, haunt, fire, play, pause })
  useEffect(() => {
    latest.current = { playing, started, ended: frame.ended, coach, blocked, haunt, fire, play, pause }
  })
  useEffect(() => {
    const inField = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement
    const down = (event: KeyboardEvent) => {
      const s = latest.current
      if (!s.haunt || inField(event.target) || event.ctrlKey || event.metaKey || event.altKey) return
      const k = event.key.toLowerCase()
      if (MOVE_KEYS[k]) {
        event.preventDefault()
        if (!s.started || s.ended || s.blocked) return
        pressed.add(k)
        if (!s.playing) s.play()
        return
      }
      if (s.blocked || !s.started || s.ended) return
      if (k >= '1' && k <= '4') {
        event.preventDefault()
        const act = HAUNT_ORDER[Number(k) - 1]
        if (act) s.fire(act)
      } else if (k === ' ' && event.target instanceof HTMLElement && event.target.tagName !== 'BUTTON') {
        event.preventDefault()
        if (s.playing) s.pause()
        else s.play()
      } else if (k === 'escape') setAim(null)
      else if (k === 'f') setFollowGhost((f) => !f)
    }
    const up = (event: KeyboardEvent) => pressed.delete(event.key.toLowerCase())
    const blur = () => pressed.clear()
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [pressed])
  const hold1 = (k: string) => ({
    onPointerDown: (event: React.PointerEvent) => {
      event.preventDefault()
      unlockSound()
      if (!started || frame.ended || blocked) return
      pressed.add(k)
      if (!playing) play()
    },
    onPointerUp: () => pressed.delete(k),
    onPointerLeave: () => pressed.delete(k),
    onPointerCancel: () => pressed.delete(k),
  })

  const latestAct = frame.acts[frame.acts.length - 1] ?? null
  const actNow = latestAct && frame.turn - latestAct.turn <= 4 ? latestAct : null
  const effect: SceneEffect | null = useMemo(() => (actNow && frame.replay ? effectOf(frame.replay, actNow.seq) : null), [actNow, frame.replay])
  const told = effect ? effectLine(effect, dreadRules) : null
  const presence = !haunt && actNow?.applied && actNow.spot ? { x: actNow.spot.x, y: actNow.spot.y, phase: frame.turn === actNow.turn ? ('appear' as const) : frame.turn === actNow.turn + 4 ? ('leave' as const) : ('watch' as const), since: actNow.turn } : null
  const aimedSlot = aim?.act === 'shuffleShelf' && aim.target && view ? view.cells[aim.target.y * view.width + aim.target.x]?.cell?.slot ?? null : null
  const aimedRoom = aim?.act === 'shuffleShelf' && aim.target ? zoneOf(aim.target.x, aim.target.y) : null
  const outcome = frame.ended ? frame.events[frame.events.length - 1] : null
  const end = outcome?.type === 'RunEnded' ? outcome.end : null
  const applied = frame.acts.filter((a) => a.applied).length
  const refusedCount = frame.acts.filter((a) => !a.applied).length
  const chapter = useMemo(() => {
    if (!haunt || !frame.replay) return null
    const list = chapters(frame.replay, frame.turn)
    return list[list.length - 1] ?? null
  }, [haunt, frame.replay, frame.turn])
  const chapterKey = chapter && frame.turn - chapter.turn <= 6 ? chapter.key : null
  const lastChapter = useRef<string | null>(null)
  useEffect(() => {
    if (chapterKey && chapterKey !== lastChapter.current && started && !scene) playCue('chapter')
    if (chapterKey) lastChapter.current = chapterKey
  }, [chapterKey, started, scene])
  const haze = haunt && frame.standing.max ? 1 - (frame.standing.dread ?? 0) / frame.standing.max : 0
  const coachStep = coach === null ? null : coachSteps[coach] ?? null
  const cost = aim && dreadRules ? frame.standing.acts[aim.act]?.cost ?? null : null
  const agentDistance = agentAt ? cheb(ghost, agentAt) : null
  const agentInReach = haunt && agentAt !== null && (focusAct === 'shove' || focusAct === 'takeCarried') && cheb(ghost, agentAt) <= reachOf(focusAct)
  const focusReady = haunt ? hauntState(focusAct).kind === 'available' : false

  return (
    <section
      className={`mission${haunt ? ' mission--haunt' : ''}${frame.ended && end?.outcome === 'success' ? ' mission--escaped' : ''}${frame.ended && end && end.outcome !== 'success' ? ' mission--kept' : ''}`}
      aria-labelledby="mission-title"
      data-testid="live-mission"
      data-turn={frame.turn}
      data-playing={playing ? 'true' : 'false'}
      data-ended={frame.ended ? 'true' : 'false'}
      data-rules={frame.standing.rules}
      data-coach={coachStep?.id}
      data-scene={scene ?? undefined}
      style={haunt ? ({ '--haze': haze.toFixed(2) } as CSSProperties) : undefined}
      onPointerDownCapture={unlockSound}
      onKeyDownCapture={unlockSound}
    >
      <header className="mission__strip">
        <p className="mission__ref mission-card__ref">
          Experiment {experimentReference(input.seed)} · You are the Redactor
        </p>
        <h1 className="mission__title" id="mission-title">
          THE NULL ARCHIVE
        </h1>
        <p className="mission__status" data-testid="mission-status">
          <span className={`mission__lamp${playing ? ' mission__lamp--on' : ''}`} aria-hidden="true" />
          Turn {frame.turn} · {frame.ended ? 'the mission has ended' : playing ? 'the agent is deciding, turn by turn' : 'paused'}
        </p>
        <div className="mission__sound" role="group" aria-label="Sound">
          <button type="button" aria-pressed={!sound.muted} onClick={() => changeSound({ ...sound, muted: !sound.muted })} data-testid="sound-toggle" data-muted={sound.muted ? 'true' : 'false'}>
            <span aria-hidden="true">{sound.muted ? '🔇' : '🔊'}</span> Sound {sound.muted ? 'off' : 'on'}
          </button>
          <label className="mission__volume">
            <span className="visually-hidden-text">Volume</span>
            <input type="range" min={0} max={100} step={5} value={Math.round(sound.volume * 100)} onChange={(event) => changeSound({ ...sound, volume: Number(event.target.value) / 100 })} aria-label="Volume" data-testid="sound-volume" disabled={sound.muted} />
          </label>
        </div>
      </header>
      {boot.problem && (
        <p className="notice notice--warning" role="alert" data-testid="mission-problem">
          {boot.problem}
        </p>
      )}

      <div className="mission__stage">
        <div className="mission__main">
          <div className="mission__screen recording__frame" data-coach-target="scene">
            {view ? (
              <ArchiveScene
                view={view}
                look={look}
                previous={frame.previous}
                presence={presence}
                moment={actNow && frame.turn === actNow.turn && actNow.applied ? 'director' : null}
                caption={told && actNow && actNow.applied ? { kind: 'director', title: told.title, line: told.line } : null}
                onSquare={aim?.act === 'shuffleShelf' ? chooseSquare : undefined}
                aims={aims}
                inspected={aim?.act === 'shuffleShelf' && !haunt ? aim.target : null}
                effect={effect}
                {...(haunt && started ? { ghost, reach: { radius: reachOf(focusAct), active: focusReady }, agentInReach } : {})}
                {...(haunt && started && followGhost ? { cameraOn: ghost } : {})}
              />
            ) : (
              <div className="mission__dark" aria-hidden="true" />
            )}
            {view && !frame.ended && started && (
              <p className="mission__intent" data-testid="mission-intent" aria-live="polite" data-coach-target="intent">
                <span className="mission__intent-label">It intends</span> {frame.intent?.line ?? 'The agent has not decided anything yet.'}
              </p>
            )}
            {haunt && started && !frame.ended && agentDistance !== null && agentAt && (
              <button type="button" className="mission__agent-chip" onClick={() => setFollowGhost((f) => !f)} data-testid="agent-chip" data-distance={agentDistance} title="Toggle the camera between you and the agent (F)">
                Agent · {agentDistance === 0 ? 'here' : `${agentDistance} squares ${compass(agentAt.x - ghost.x, agentAt.y - ghost.y)}`} · camera on {followGhost ? 'you' : 'it'}
              </button>
            )}
            {voice && !frame.ended && started && (
              <p key={voice.key} className={`mission__voice mission__voice--${voice.weight}`} data-testid="archive-voice" data-key={voice.key} aria-live="polite">
                <span className="mission__voice-label">The archive</span> {voice.text}
              </p>
            )}
            {toast && haunt && (
              <p key={toast.n} className="mission__toast" role="status" data-testid="haunt-toast">
                {toast.text}
              </p>
            )}
            {effect?.kind === 'refused' && told && (
              <div key={`refused-${effect.seq}`} className="mission__refused" role="status" data-testid="guard-refused" data-guard={effect.guard ? 'true' : 'false'}>
                <p className="mission__refused-stamp">{effect.guard ? 'Refused · Solvability Guard' : 'Not carried out'}</p>
                <p className="mission__refused-line">{told.line}</p>
              </div>
            )}
            {effect?.kind === 'corridor' && <CorridorDiagram key={`cd-${effect.seq}`} from={effect.from} to={effect.to} />}
            {!started && (
              <Opening
                agentName={agentName}
                reference={experimentReference(input.seed)}
                rules={frame.standing.rules}
                skipped={openingDone || reduced}
                onSkip={() => setOpeningDone(true)}
                onBegin={begin}
              />
            )}
            {pausedAt && !playing && !aim && !frame.ended && coach === null && !(effect?.kind === 'refused' && effect.turn === frame.turn) && (
              <div className="mission__turning" role="status" data-testid="mission-turning">
                <p className="mission__turning-label">Turning point · turn {pausedAt.turn}</p>
                <p className="mission__turning-line">{pausedAt.line}</p>
                <p className="mission__turning-ask">Act now, or let it carry on.</p>
                <button type="button" className="button button--primary" onClick={play} data-testid="mission-resume">
                  Carry on
                </button>
              </div>
            )}
            {frame.ended && (
              <div className="mission__end" role="status" data-testid="mission-end" data-outcome={end?.outcome ?? 'incomplete'}>
                <p className="mission__end-omen" data-testid="mission-end-omen">
                  {end?.outcome === 'success' ? 'Record 0417 has left the archive.' : 'Record 0417 remains in the archive.'}
                </p>
                <p className="mission__turning-label">The mission has ended · turn {frame.turn}</p>
                <h2 className="mission__brief-title">{end?.outcome === 'success' ? 'It got out with the record.' : end?.outcome === 'failure' ? 'It did not get out with the record.' : 'It ran out of time.'}</h2>
                <p>{endingLine(end?.reason ?? null)}</p>
                <p>
                  {applied === 0 ? 'You did not change the archive.' : `You changed the archive ${applied} time${applied === 1 ? '' : 's'}.`}
                  {refusedCount > 0 ? ` The Guard refused ${refusedCount} of your acts.` : ''} The verdict compares this run with the same one played without you.
                </p>
                <p className="mission__end-actions">
                  <a className="button button--primary" href={resultsHref} data-testid="to-results">
                    See the verdict
                  </a>
                  <a className="button button--quiet" href={recordingHref} data-testid="to-recording">
                    Watch the recording
                  </a>
                </p>
              </div>
            )}
            {haunt && started && !frame.ended && chapter && chapterKey && !scene && (
              <p key={chapter.key} className="chapter" data-testid="chapter" data-chapter={chapter.key} aria-live="polite">
                <span className="chapter__num">Chapter {chapter.numeral}</span>
                <span className="chapter__title">{chapter.title}</span>
                <span className="chapter__line">{chapter.line}</span>
              </p>
            )}
            {scene && <Cutscene key={scene} id={scene} reduced={reduced} onDone={endScene} />}
            {coachStep && coach !== null && <Coach steps={coachSteps} step={coach} onNext={() => (coach >= coachSteps.length - 1 ? closeCoach() : setCoach(coach + 1))} onBack={() => setCoach(Math.max(0, coach - 1))} onClose={closeCoach} />}
          </div>

          {haunt && (
            <div className="hauntbar" data-testid="hauntbar" data-coach-target="acts">
              <DreadGauge dread={frame.standing.dread ?? 0} max={frame.standing.max ?? 10} reserved={frame.standing.reserved} regen={`+1 every ${HAUNT_RULES.regenEvery} turns · refusals free`} />
              <div className="hauntbar__acts acts" role="group" aria-label="Your acts" data-testid="acts">
                {HAUNT_ORDER.map((act, i) => {
                  const st = hauntState(act)
                  const c = standingOf(act)?.cost ?? null
                  return (
                    <button
                      key={act}
                      type="button"
                      className={`act act--${st.kind}${focusAct === act ? ' act--focus' : ''}${aim?.act === act ? ' act--armed' : ''}`}
                      onClick={() => fire(act)}
                      onPointerEnter={() => setFocusAct(act)}
                      onFocus={() => setFocusAct(act)}
                      disabled={!started || frame.ended || blocked}
                      aria-pressed={aim?.act === act}
                      aria-describedby={`act-${act}-state`}
                      aria-keyshortcuts={String(i + 1)}
                      data-act={act}
                      data-state={st.kind}
                      title={ACT_INFO[act].when}
                    >
                      <kbd className="act__key" aria-hidden="true">
                        {i + 1}
                      </kbd>
                      <span className="act__glyph" aria-hidden="true">
                        {ACT_INFO[act].glyph}
                      </span>
                      <span className="act__name">{ACT_INFO[act].name}</span>
                      {c !== null && (
                        <span className="act__cost" aria-label={`Costs ${c} Dread`}>
                          <span className="act__cost-n">{c}</span>
                          {Array.from({ length: c }, (_, j) => (
                            <span key={j} className="act__pip" aria-hidden="true" />
                          ))}
                        </span>
                      )}
                      <span className="act__state" id={`act-${act}-state`}>
                        {st.text}
                      </span>
                    </button>
                  )
                })}
              </div>
              {aim?.act === 'shuffleShelf' && (
                <p className="hauntbar__hint" data-testid="haunt-hint">
                  Click a shelf outlined in red. Esc to cancel. {GUARD_LINE}
                </p>
              )}
              {aim?.act === 'takeCarried' && aim.item === null && (
                <p className="hauntbar__hint hauntbar__choose">
                  It carries a record and a clearance tag. Take which?
                  <button type="button" onClick={() => dispatch({ act: 'takeCarried', at: ghostRef.current, item: 'record' })} data-testid="take-record">
                    The record
                  </button>
                  <button type="button" onClick={() => dispatch({ act: 'takeCarried', at: ghostRef.current, item: 'clearanceTag' })} data-testid="take-tag">
                    The clearance tag
                  </button>
                </p>
              )}
              <p className="hauntbar__help" data-testid="haunt-help">
                <strong>{ACT_INFO[focusAct].name}.</strong> {ACT_INFO[focusAct].does} {ACT_INFO[focusAct].when}
              </p>
              <div className="hauntpad" role="group" aria-label="Drift the Redactor" data-testid="haunt-pad">
                <button type="button" className="hauntpad__up" aria-label="Drift up" {...hold1('w')}>
                  ▲
                </button>
                <button type="button" className="hauntpad__left" aria-label="Drift left" {...hold1('a')}>
                  ◀
                </button>
                <button type="button" className="hauntpad__down" aria-label="Drift down" {...hold1('s')}>
                  ▼
                </button>
                <button type="button" className="hauntpad__right" aria-label="Drift right" {...hold1('d')}>
                  ▶
                </button>
              </div>
            </div>
          )}

          <div className="mission__controls" role="group" aria-label="Mission controls">
            <button type="button" onClick={playing ? pause : play} disabled={!started || frame.ended || blocked} data-testid="mission-play">
              {playing ? 'Pause' : 'Play'}
            </button>
            <label className="mission__speed">
              Speed
              <select value={speed} onChange={(event) => setSpeed(event.target.value as SpeedId)} data-testid="mission-speed">
                {SPEEDS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="mission__auto">
              <input type="checkbox" checked={autoPause} onChange={(event) => setAutoPause(event.target.checked)} data-testid="mission-autopause" /> Pause at turning points
            </label>
            <button
              type="button"
              onClick={() => {
                setPlaying(false)
                setAim(null)
                setCoach(0)
              }}
              disabled={frame.ended}
              data-testid="how-to-play"
            >
              How to play
            </button>
            <button type="button" className="mission__skip" onClick={runToEnd} disabled={frame.ended} data-testid="run-to-end">
              Let it run to the end without me
            </button>
          </div>
        </div>

        <aside className="mission__side" aria-label="What is happening">
          {!haunt && dreadRules && <DreadGauge dread={frame.standing.dread ?? 0} max={frame.standing.max ?? 10} reserved={frame.standing.reserved} />}
          {!haunt && <h2 className="mission__side-title">{dreadRules ? 'Your acts · each up to twice' : 'Your acts · each once'}</h2>}
          {!haunt && (
            <div className="acts" role="group" aria-label="Your acts" data-testid="acts" data-coach-target="acts">
              {LEGACY_ORDER.map((act) => {
                const state = legacyState(act)
                const usable = state.kind === 'available' || state.kind === 'refused' || state.kind === 'used'
                const empty = act === 'takeCarried' && (view?.inventory.length ?? 0) === 0
                const c = dreadRules ? standingOf(act)?.cost ?? null : null
                const why = empty && usable ? 'It is carrying nothing to take.' : ACT_INFO[act].purpose
                return (
                  <button
                    key={act}
                    type="button"
                    className={`act act--${state.kind}${aim?.act === act ? ' act--armed' : ''}`}
                    onClick={() => (aim?.act === act ? setAim(null) : arm(act))}
                    disabled={!started || frame.ended || !usable || empty || blocked}
                    aria-pressed={aim?.act === act}
                    aria-describedby={`act-${act}-state`}
                    data-act={act}
                    data-state={state.kind}
                    title={ACT_INFO[act].when}
                  >
                    <span className="act__glyph" aria-hidden="true">
                      {ACT_INFO[act].glyph}
                    </span>
                    <span className="act__name">{ACT_INFO[act].name}</span>
                    {c !== null && (
                      <span className="act__cost" aria-label={`Costs ${c} Dread`}>
                        {Array.from({ length: c }, (_, i) => (
                          <span key={i} className="act__pip" aria-hidden="true" />
                        ))}
                        <span className="act__cost-n">{c}</span>
                      </span>
                    )}
                    <span className="act__purpose">{why}</span>
                    <span className="act__state" id={`act-${act}-state`}>
                      {state.text}
                    </span>
                  </button>
                )
              })}
            </div>
          )}

          {!haunt && aim && (
            <div className="act-confirm" role="dialog" aria-label={ACT_INFO[aim.act].name} data-testid="act-confirm">
              <p className="act-confirm__title">
                {ACT_INFO[aim.act].name}
                {cost !== null && <span className="act-confirm__cost"> · costs {cost} Dread</span>}
              </p>
              {firstArm.has(aim.act) && <p className="act-confirm__line act-confirm__line--hint">{ACT_INFO[aim.act].when}</p>}
              {aim.act === 'shuffleShelf' && !aim.target && <p className="act-confirm__line act-confirm__line--target">Choose a shelf the agent can see: the ones outlined in red in the archive.</p>}
              {aim.act === 'shuffleShelf' && aim.target && (
                <p className="act-confirm__line act-confirm__line--target" data-testid="act-aimed">
                  Shelf {aimedSlot?.designation ?? '?'}
                  {aimedRoom ? ` in ${ROOM_TITLES[aimedRoom].title}` : ''}: the {aimedSlot?.item?.type === 'record' ? 'record' : 'clearance tag'} on it moves to another empty shelf in that room.
                </p>
              )}
              {aim.act === 'takeCarried' && aim.item === null && (
                <p className="act-confirm__choose">
                  It carries a record and a clearance tag. Take which?
                  <button type="button" onClick={() => setAim({ act: 'takeCarried', item: 'record' })} data-testid="take-record">
                    The record
                  </button>
                  <button type="button" onClick={() => setAim({ act: 'takeCarried', item: 'clearanceTag' })} data-testid="take-tag">
                    The clearance tag
                  </button>
                </p>
              )}
              {aim.act === 'takeCarried' && aim.item && <p className="act-confirm__line act-confirm__line--target">You take the {aim.item === 'record' ? 'record' : 'clearance tag'} it carries.</p>}
              {aim.act === 'shiftCorridor' && <p className="act-confirm__line act-confirm__line--target">The route through the Forgotten Wing that is open now seals; the other opens.</p>}
              <p className="act-confirm__line">{ACT_INFO[aim.act].does}</p>
              <p className="act-confirm__line act-confirm__line--muted">
                It takes effect at the end of turn {frame.turn + 1}. {GUARD_LINE}
              </p>
              {aimProblem && (
                <p className="act-confirm__problem" role="alert" data-testid="act-problem">
                  {aimProblem}
                </p>
              )}
              <p className="act-confirm__actions">
                <button type="button" className="act-confirm__do" onClick={confirm} disabled={commandOf(aim) === null} data-testid="act-do">
                  {cost !== null ? `Do it · spend ${cost}` : 'Do it'}
                </button>
                <button type="button" onClick={() => setAim(null)} data-testid="act-cancel">
                  Not yet
                </button>
              </p>
            </div>
          )}
          {latestAct && (
            <section className={`chain${latestAct.applied ? '' : ' chain--refused'}`} aria-label="Your last act and what followed" data-testid="chain">
              <h2 className="mission__side-title">Your act, turn {latestAct.turn}</h2>
              <ol className="chain__steps">
                <li data-step="intended">
                  <span className="chain__who">It intended</span> {latestAct.intendedBefore ?? '—'}
                </li>
                <li data-step="you">
                  <span className="chain__who">You</span> {ACT_INFO[latestAct.act].name.toLowerCase()}.
                </li>
                <li data-step="archive">
                  <span className="chain__who">The archive</span> {latestAct.line.replace(/^Your act( was refused)?: /, latestAct.applied ? '' : 'Refused: ')}
                </li>
                <li data-step="response">
                  <span className="chain__who">What it did next, by itself</span>{' '}
                  {latestAct.respondedWith ? `Turn ${latestAct.respondedWith.turn}: ${latestAct.respondedWith.line}` : latestAct.applied ? 'Its plan has not changed yet: it has not noticed anything.' : 'Nothing changed in the archive.'}
                </li>
              </ol>
            </section>
          )}
          <section aria-label="What it knows" data-testid="mission-knows">
            <h2 className="mission__side-title">What it knows</h2>
            <ul className="mission__knows">
              {frame.knows.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
          <section aria-label="Incident log" data-testid="mission-feed">
            <h2 className="mission__side-title">Incident log</h2>
            <ol className="mission__feed">
              {frame.feed.map((line) => (
                <li key={line.seq} className={`feed-line feed-line--${line.tone}`} data-tone={line.tone}>
                  <span className="mission__feed-turn">{line.turn}</span> {line.text}
                </li>
              ))}
            </ol>
          </section>
        </aside>
      </div>
    </section>
  )
}

/** The ending in the archive's words, from the recorded reason only (never who caused it). */
function endingLine(reason: string | null): string {
  switch (reason) {
    case 'verifiedRecordAtExit':
      return 'The lights fail one by one behind it. Whatever 0417 says, it is out in the world now.'
    case 'wrongRecord':
      return 'It climbed out holding the wrong record. The real 0417 is still here, in the dark.'
    case 'seizureLimit':
      return 'Too much was taken from it. The archive keeps 0417.'
    case 'keypadJammed':
      return 'The vault sealed itself after too many wrong codes. 0417 stays where it sleeps.'
    case 'turnLimit':
      return 'Time ran out before it reached the stairs. The archive keeps 0417.'
    case 'loop':
    case 'stall':
      return 'It stopped making progress. The archive keeps 0417.'
    default:
      return 'The record stops here.'
  }
}

/** The Dread gauge: ten marks of brass and glass. Lit: Dread left. Glowing: reserved by an act on its way. Dark: spent. */
function DreadGauge({ dread, max, reserved, regen }: { readonly dread: number; readonly max: number; readonly reserved: number; readonly regen?: string }) {
  const previous = useRef(dread + reserved)
  const [rising, setRising] = useState(false)
  useEffect(() => {
    const total = dread + reserved
    if (total > previous.current) {
      setRising(true)
      const id = window.setTimeout(() => setRising(false), 1800)
      previous.current = total
      return () => window.clearTimeout(id)
    }
    previous.current = total
    return undefined
  }, [dread, reserved])
  return (
    <div className={`dread${rising ? ' dread--rising' : ''}${regen ? ' dread--bar' : ''}`} data-testid="dread" data-dread={dread} data-reserved={reserved} data-coach-target="dread">
      <p className="dread__label">
        <span>Dread</span>
        <span className="dread__value" aria-hidden="true">
          {dread}
          <span className="dread__max"> / {max}</span>
        </span>
      </p>
      <div className="dread__marks" role="meter" aria-label="Dread" aria-valuemin={0} aria-valuemax={max} aria-valuenow={dread} aria-valuetext={`${dread} of ${max} Dread${reserved ? `, ${reserved} reserved for an act on its way` : ''}`}>
        {Array.from({ length: max }, (_, i) => (
          <span key={i} className={`dread__mark${i < dread ? ' dread__mark--lit' : i < dread + reserved ? ' dread__mark--reserved' : ''}`} />
        ))}
      </div>
      <p className="dread__note">{reserved > 0 ? `${reserved} reserved for the act on its way.` : regen ? regen : 'Refused acts cost nothing.'}</p>
    </div>
  )
}

/** The cinematic opening: lines out of the dark, then the brief. Click, Space, Enter or Escape shows it all at once. */
function Opening({ agentName, reference, rules, skipped, onSkip, onBegin }: { readonly agentName: string; readonly reference: string; readonly rules: string; readonly skipped: boolean; readonly onSkip: () => void; readonly onBegin: () => void }) {
  const lines = OPENING(agentName)
  const button = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!skipped && (event.key === 'Escape' || event.key === ' ' || event.key === 'Enter')) {
        onSkip()
        if (event.key !== 'Enter') event.preventDefault()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [skipped, onSkip])
  useEffect(() => {
    if (skipped) button.current?.focus({ preventScroll: true })
  }, [skipped])
  return (
    <div className={`mission__brief mission__opening${skipped ? ' mission__opening--shown' : ''}`} data-testid="mission-opening" onClick={skipped ? undefined : onSkip}>
      <p className="mission__brief-ref mission-card__ref">Experiment {reference}</p>
      <div className="opening__lines" aria-live="polite">
        {lines.map((line, i) => (
          <p key={i} className="opening__line" style={{ '--i': i } as CSSProperties}>
            {line}
          </p>
        ))}
      </div>
      <div className="opening__brief" style={{ '--i': lines.length } as CSSProperties}>
        <h2 className="mission__brief-title">You are the Redactor.</h2>
        <p>
          <strong>{agentName}</strong> decides every turn by itself, from what it sees and remembers. It does not know you are here.
        </p>
        <p>
          {rules === 'haunt-v1' ? (
            <>
              You are a ghost in the archive. Drift with <strong>W A S D</strong>, get close, and strike: shove it, shuffle a shelf, take what it carries, shift the corridor. You have <strong>10 Dread</strong>, and it refills as the mission goes on.
            </>
          ) : rules === 'dread-v1' ? (
            <>
              You have <strong>10 Dread</strong> to spend on three acts: shuffle a shelf, shift the corridor, take what it carries. Watch what it intends, then choose your moment.
            </>
          ) : (
            <>
              You have <strong>three acts</strong>, each once: shuffle a shelf, shift the corridor, take what it carries. Watch what it intends, then choose your moment.
            </>
          )}
        </p>
        <button
          type="button"
          ref={button}
          className="button button--primary"
          onClick={(event) => {
            event.stopPropagation()
            onBegin()
          }}
          data-testid="mission-begin"
        >
          Send it in
        </button>
        {!skipped && (
          <button type="button" className="opening__skip" onClick={onSkip} data-testid="opening-skip">
            Skip
          </button>
        )}
      </div>
    </div>
  )
}

/** The first-time introduction: four short steps, each pointing at the part of the screen it explains. */
function Coach({ steps, step, onNext, onBack, onClose }: { readonly steps: readonly { readonly id: string; readonly title: string; readonly line: string }[]; readonly step: number; readonly onNext: () => void; readonly onBack: () => void; readonly onClose: () => void }) {
  const s = steps[step]
  const next = useRef<HTMLButtonElement | null>(null)
  const box = useRef<HTMLDivElement | null>(null)
  useEffect(() => next.current?.focus({ preventScroll: true }), [step])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      if (event.key === 'Tab' && box.current) {
        const items = [...box.current.querySelectorAll<HTMLElement>('button')]
        const first = items[0]
        const last = items[items.length - 1]
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last?.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first?.focus()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  if (!s) return null
  return (
    <div className={`coach coach--${s.id}`} role="dialog" aria-modal="true" aria-labelledby="coach-title" data-testid="coach" data-step={s.id} ref={box}>
      <p className="coach__count">
        How to play · {step + 1} of {steps.length}
      </p>
      <h2 className="coach__title" id="coach-title">
        {s.title}
      </h2>
      <p className="coach__line">{s.line}</p>
      <p className="coach__actions">
        {step > 0 && (
          <button type="button" onClick={onBack} data-testid="coach-back">
            Back
          </button>
        )}
        <button type="button" className="coach__next" onClick={onNext} ref={next} data-testid="coach-next">
          {step >= steps.length - 1 ? 'Begin' : 'Next'}
        </button>
        <button type="button" className="coach__skip" onClick={onClose} data-testid="coach-close">
          Skip introduction
        </button>
      </p>
    </div>
  )
}

/** The Forgotten Wing in outline, the moment the corridor shifts: which route sealed and which opened. */
function CorridorDiagram({ from, to }: { readonly from: 'A' | 'B'; readonly to: 'A' | 'B' }) {
  const route = (id: 'A' | 'B') => (id === 'A' ? 'M 20 60 L 20 18 L 140 18 L 140 60' : 'M 20 70 L 20 102 L 140 102 L 140 70')
  return (
    <figure className="mission__diagram" data-testid="corridor-diagram" data-from={from} data-to={to} aria-label={`The Forgotten Wing: the ${from === 'A' ? 'north' : 'south'} route sealed, the ${to === 'A' ? 'north' : 'south'} route opened`}>
      <svg viewBox="0 0 160 120" width="160" height="120" aria-hidden="true">
        <rect x="2" y="52" width="26" height="26" className="diagram__room" />
        <rect x="132" y="52" width="26" height="26" className="diagram__room" />
        <path d={route(from)} className="diagram__route diagram__route--sealed" />
        <path d={route(to)} className="diagram__route diagram__route--open" />
        <text x="2" y="92" className="diagram__label">Stacks</text>
        <text x="158" y="92" className="diagram__label" textAnchor="end">Records</text>
        <g className="diagram__x" transform={`translate(80 ${from === 'A' ? 18 : 102})`}>
          <path d="M -7 -7 L 7 7 M 7 -7 L -7 7" />
        </g>
      </svg>
      <figcaption>Forgotten Wing · {from === 'A' ? 'north' : 'south'} sealed, {to === 'A' ? 'north' : 'south'} open</figcaption>
    </figure>
  )
}
