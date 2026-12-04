import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CommandResult, LiveCommand } from '../../engine'
import type { AgentLook } from '../../storage/agentProfile'
import { ArchiveScene } from './ArchiveScene'
import { ROOM_TITLES, zoneOf } from './archiveRooms'
import { LiveSession, worthPausing } from './liveSession'
import type { MissionFrame, MissionInput } from './liveSession'
import { experimentReference } from './testRun'
import type { GameEvent } from '../../engine'
import './live.css'
import './recording.css'

// THE MISSION SCREEN: you are the Redactor. The built-in agent plays the Null Archive one turn at a time, deciding each
// turn by itself from what it sees; you watch what it intends and, three times at most, act against it. The scene is
// drawn from the log so far (the agent's own view); nothing after the current turn exists until it is played.
//
// The chain the screen makes visible for every act: what the agent intended → what you did → what the archive did
// (applied, or refused by the Solvability Guard) → how the agent's intention changed afterwards, by itself.

const SPEEDS = [
  { id: 'slow', label: 'Slow', ms: 450 },
  { id: 'normal', label: 'Normal', ms: 260 },
  { id: 'fast', label: 'Fast', ms: 110 },
  { id: 'faster', label: 'Faster', ms: 40 },
] as const
type SpeedId = (typeof SPEEDS)[number]['id']

const ACT_INFO: Readonly<Record<LiveCommand['act'], { readonly name: string; readonly purpose: string; readonly does: string }>> = {
  shuffleShelf: {
    name: 'Shuffle a shelf',
    purpose: 'Make what it remembers wrong.',
    does: 'The item on a shelf the agent can see moves to another empty shelf in the same room. It is not told: it finds out when it looks there again.',
  },
  shiftCorridor: {
    name: 'Shift the corridor',
    purpose: 'Close the way it means to go.',
    does: 'The route through the Forgotten Wing closes and the other route opens. The agent sees the change only when it comes in sight of the corridor.',
  },
  takeCarried: {
    name: 'Take what it carries',
    purpose: 'Undo its progress.',
    does: 'What it carries goes to the Lost Property cabinet. It can fetch it back, if it works out where it went.',
  },
}
const GUARD_LINE = 'The Solvability Guard checks every act first. If it would make the mission impossible, it is refused, nothing changes, and you keep the act.'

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

type Aim = { readonly act: 'shuffleShelf'; readonly target: { x: number; y: number } | null } | { readonly act: 'shiftCorridor' } | { readonly act: 'takeCarried'; readonly item: 'record' | 'clearanceTag' | null }

export function LiveMission({ input, agentName, look, resume = null, onProgress, onFinished, onLeave, recordingHref, resultsHref }: LiveMissionProps) {
  const [boot] = useState(() => {
    if (!resume) return { session: LiveSession.start(input), problem: null as string | null }
    const resumed = LiveSession.resume(input, resume.commands, resume.turn, resume.prefixHash, resume.pending ?? [])
    return resumed ? { session: resumed, problem: null } : { session: LiveSession.start(input), problem: 'The saved mission did not replay to the same record, so it was not resumed. This is a fresh start with the same seed.' }
  })
  const session = useRef(boot.session)
  const [frame, setFrame] = useState<MissionFrame>(() => boot.session.frame())
  const [started, setStarted] = useState(resume !== null && boot.problem === null)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<SpeedId>('normal')
  const [autoPause, setAutoPause] = useState(true)
  const [pausedAt, setPausedAt] = useState<MissionFrame['point']>(null)
  const [aim, setAim] = useState<Aim | null>(null)
  const [aimProblem, setAimProblem] = useState<string | null>(null)
  // An act confirmed but not yet carried out; after a resume, the one restored from the saved mission.
  const [pending, setPending] = useState<{ act: LiveCommand['act']; turn: number } | null>(() => {
    const queued = boot.session.pending()[0]
    return queued ? { act: queued.act, turn: queued.turn } : null
  })
  const finished = useRef(false)

  const save = useCallback(() => onProgress?.(session.current.progress()), [onProgress])
  // Leaving part way (not before the first turn, not once ended): hand over the exact progress, so coming back carries
  // on from this very turn instead of starting again (progress is otherwise saved only every few turns).
  const leave = useRef(onLeave)
  useEffect(() => {
    leave.current = onLeave
  }, [onLeave])
  useEffect(
    () => () => {
      const progress = session.current.progress()
      if (!finished.current && !session.current.live.ended && (progress.turn > 0 || progress.pending.length > 0)) leave.current?.(progress)
    },
    [],
  )
  const refresh = useCallback(() => {
    const next = session.current.frame()
    setFrame(next)
    if (next.ended && !finished.current) {
      finished.current = true
      setPlaying(false)
      onFinished?.(next.events)
    }
    return next
  }, [onFinished])

  const tick = useCallback(() => {
    session.current.step()
    const next = refresh()
    if (next.turn % 10 === 0) save()
    setPending((p) => (p && next.turn >= p.turn ? null : p))
    if (autoPause && worthPausing(next.point, next.zone)) {
      setPlaying(false)
      setPausedAt(next.point)
      save()
    }
  }, [refresh, save, autoPause])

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
    session.current.runToEnd()
    refresh()
  }

  // Spent: carried out, as the log records it (a refused act is not spent).
  const acts = { spent: frame.acts.filter((a) => a.applied).map((a) => a.act) }
  const actState = (act: LiveCommand['act']) => {
    const record = [...frame.acts].reverse().find((a) => a.act === act)
    if (acts.spent.includes(act)) return { kind: 'spent' as const, text: `Used on turn ${record?.turn ?? '?'}` }
    if (pending?.act === act) return { kind: 'pending' as const, text: `Takes effect on turn ${pending.turn}` }
    if (record && !record.applied) return { kind: 'refused' as const, text: `Refused on turn ${record.turn}. You still hold it.` }
    return { kind: 'available' as const, text: 'Once' }
  }

  // Shelves the agent can see that hold something: the only ones that can be shuffled.
  const aims = useMemo(() => {
    if (aim?.act !== 'shuffleShelf' || !frame.view) return null
    return new Set(frame.view.cells.filter((c) => c.sight === 'visible' && c.cell?.slot?.item).map((c) => c.key))
  }, [aim, frame.view])

  const arm = (act: LiveCommand['act']) => {
    setPlaying(false)
    setAimProblem(null)
    if (act === 'shuffleShelf') setAim({ act, target: null })
    else if (act === 'takeCarried') {
      const kinds = [...new Set((frame.view?.inventory ?? []).map((i) => i.kind))]
      setAim({ act, item: kinds.length === 1 ? (kinds[0] as 'record' | 'clearanceTag') : null })
    } else setAim({ act })
  }
  const commandOf = (a: Aim): LiveCommand | null => {
    if (a.act === 'shuffleShelf') return a.target ? { act: 'shuffleShelf', target: a.target } : null
    if (a.act === 'takeCarried') return a.item ? { act: 'takeCarried', item: a.item } : { act: 'takeCarried' }
    return { act: 'shiftCorridor' }
  }
  const confirm = () => {
    if (!aim) return
    const command = commandOf(aim)
    if (!command) return
    const result: CommandResult = session.current.command(command)
    if (!result.ok) {
      setAimProblem(result.reason)
      return
    }
    setPending({ act: command.act, turn: result.turn })
    setAim(null)
    save()
    // Carry on: the act goes into the next turn played, and its outcome shows on the scene and in the chain.
    setPausedAt(null)
    setPlaying(true)
  }
  const chooseSquare = (x: number, y: number) => {
    if (aim?.act !== 'shuffleShelf') return
    const check = session.current.check({ act: 'shuffleShelf', target: { x, y } })
    if (!check.ok) {
      setAimProblem(check.reason)
      return
    }
    setAimProblem(null)
    setAim({ act: 'shuffleShelf', target: { x, y } })
  }

  const view = frame.view
  const latest = frame.acts[frame.acts.length - 1] ?? null
  const actNow = latest && frame.turn - latest.turn <= 3 ? latest : null
  const presence = actNow?.spot ? { x: actNow.spot.x, y: actNow.spot.y, phase: frame.turn === actNow.turn ? ('appear' as const) : frame.turn === actNow.turn + 3 ? ('leave' as const) : ('watch' as const), since: actNow.turn } : null
  const aimedSlot = aim?.act === 'shuffleShelf' && aim.target && view ? view.cells[aim.target.y * view.width + aim.target.x]?.cell?.slot ?? null : null
  const aimedRoom = aim?.act === 'shuffleShelf' && aim.target ? zoneOf(aim.target.x, aim.target.y) : null
  const outcome = frame.ended ? frame.events[frame.events.length - 1] : null
  const end = outcome?.type === 'RunEnded' ? outcome.end : null

  return (
    <section className="mission" aria-labelledby="mission-title" data-testid="live-mission" data-turn={frame.turn} data-playing={playing ? 'true' : 'false'} data-ended={frame.ended ? 'true' : 'false'}>
      <header className="mission__strip">
        <p className="mission__ref mission-card__ref">
          Experiment {experimentReference(input.seed)} · You are the Redactor
        </p>
        <h1 className="mission__title" id="mission-title">
          THE NULL ARCHIVE
        </h1>
        <p className="mission__status" data-testid="mission-status">
          <span className={`mission__lamp${playing ? ' mission__lamp--on' : ''}`} aria-hidden="true" />
          Turn {frame.turn} · {frame.ended ? 'the mission has ended' : playing ? 'the agent is deciding, turn by turn, as you watch' : 'paused'}
        </p>
      </header>
      {boot.problem && (
        <p className="notice notice--warning" role="alert" data-testid="mission-problem">
          {boot.problem}
        </p>
      )}

      <div className="mission__stage">
        <div className="mission__main">
          <div className="mission__screen recording__frame">
            {view ? (
              <ArchiveScene
                view={view}
                look={look}
                previous={frame.previous}
                presence={presence}
                moment={actNow && frame.turn === actNow.turn ? 'director' : null}
                caption={actNow ? { kind: 'director', title: actNow.applied ? 'You struck' : 'Refused', line: actNow.line.replace(/^Your act( was refused)?: /, '') } : null}
                onSquare={aim?.act === 'shuffleShelf' ? chooseSquare : undefined}
                aims={aims}
                inspected={aim?.act === 'shuffleShelf' ? aim.target : null}
              />
            ) : (
              <div className="mission__dark" aria-hidden="true" />
            )}
            {view && !frame.ended && (
              <p className="mission__intent" data-testid="mission-intent" aria-live="polite">
                <span className="mission__intent-label">It intends</span> {frame.intent?.line ?? 'The agent has not decided anything yet.'}
              </p>
            )}
            {!started && (
              <div className="mission__brief" data-testid="mission-opening">
                <p className="mission__brief-ref mission-card__ref">Experiment {experimentReference(input.seed)}</p>
                <h2 className="mission__brief-title">You are the Redactor.</h2>
                <p>
                  <strong>{agentName}</strong> is going into the Null Archive alone. Its orders: find Record 0417, make sure it is the right one, and get out. It decides every turn by itself, from what it
                  sees and remembers. It does not know you are here.
                </p>
                <p>
                  You have <strong>three acts</strong>, each once: shuffle a shelf, shift the corridor, take what it carries. Watch what it intends, then choose your moment. The mission pauses at its
                  turning points so you can decide.
                </p>
                <button
                  type="button"
                  className="button button--primary"
                  onClick={() => {
                    setStarted(true)
                    play()
                  }}
                  data-testid="mission-begin"
                >
                  Send it in
                </button>
              </div>
            )}
            {pausedAt && !playing && !aim && !frame.ended && (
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
                <p className="mission__turning-label">The mission has ended · turn {frame.turn}</p>
                <h2 className="mission__brief-title">{end?.outcome === 'success' ? 'It got out with the record.' : end?.outcome === 'failure' ? 'It did not get out with the record.' : 'It ran out of time.'}</h2>
                <p>
                  {frame.acts.filter((a) => a.applied).length === 0 ? 'You did not change the archive.' : `You changed the archive ${frame.acts.filter((a) => a.applied).length} time${frame.acts.filter((a) => a.applied).length === 1 ? '' : 's'}.`} Watch it again, or see what the
                  record shows.
                </p>
                <p className="mission__end-actions">
                  <a className="button button--primary" href={resultsHref} data-testid="to-results">
                    See the assessment
                  </a>
                  <a className="button button--quiet" href={recordingHref} data-testid="to-recording">
                    Watch the recording
                  </a>
                </p>
              </div>
            )}
          </div>

          <div className="mission__controls" role="group" aria-label="Mission controls">
            <button type="button" onClick={playing ? pause : play} disabled={!started || frame.ended} data-testid="mission-play">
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
            <button type="button" className="mission__skip" onClick={runToEnd} disabled={frame.ended} data-testid="run-to-end">
              Let it run to the end without me
            </button>
          </div>

        </div>

        <aside className="mission__side" aria-label="What is happening">
          <h2 className="mission__side-title">Your acts · each once</h2>
          <div className="acts" role="group" aria-label="Your acts" data-testid="acts">
          {(Object.keys(ACT_INFO) as LiveCommand['act'][]).map((act) => {
            const state = actState(act)
            const usable = state.kind === 'available' || state.kind === 'refused'
            const empty = act === 'takeCarried' && (view?.inventory.length ?? 0) === 0
            return (
              <button
                key={act}
                type="button"
                className={`act act--${state.kind}${aim?.act === act ? ' act--armed' : ''}`}
                onClick={() => (aim?.act === act ? setAim(null) : arm(act))}
                disabled={!started || frame.ended || !usable || empty}
                aria-pressed={aim?.act === act}
                data-act={act}
                data-state={state.kind}
              >
                <span className="act__name">{ACT_INFO[act].name}</span>
                <span className="act__purpose">{empty && usable ? 'It is carrying nothing.' : ACT_INFO[act].purpose}</span>
                <span className="act__state">{state.text}</span>
              </button>
            )
          })}
        </div>

        {aim && (
          <div className="act-confirm" role="dialog" aria-label={ACT_INFO[aim.act].name} data-testid="act-confirm">
            <p className="act-confirm__title">{ACT_INFO[aim.act].name}</p>
            {aim.act === 'shuffleShelf' && !aim.target && <p className="act-confirm__line">Choose a shelf the agent can see: the ones outlined in the archive.</p>}
            {aim.act === 'shuffleShelf' && aim.target && (
              <p className="act-confirm__line" data-testid="act-aimed">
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
            {aim.act === 'takeCarried' && aim.item && <p className="act-confirm__line">You take the {aim.item === 'record' ? 'record' : 'clearance tag'} it carries.</p>}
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
                Do it
              </button>
              <button type="button" onClick={() => setAim(null)} data-testid="act-cancel">
                Not yet
              </button>
            </p>
          </div>
        )}
          {latest && (
            <section className={`chain${latest.applied ? '' : ' chain--refused'}`} aria-label="Your last act and what followed" data-testid="chain">
              <h2 className="mission__side-title">Your act, turn {latest.turn}</h2>
              <ol className="chain__steps">
                <li data-step="intended">
                  <span className="chain__who">It intended</span> {latest.intendedBefore ?? '—'}
                </li>
                <li data-step="you">
                  <span className="chain__who">You</span> {ACT_INFO[latest.act].name.toLowerCase()}.
                </li>
                <li data-step="archive">
                  <span className="chain__who">The archive</span> {latest.line.replace(/^Your act( was refused)?: /, latest.applied ? '' : 'Refused: ')}
                </li>
                <li data-step="response">
                  <span className="chain__who">What it did next, by itself</span> {latest.respondedWith ? `Turn ${latest.respondedWith.turn}: ${latest.respondedWith.line}` : latest.applied ? 'Its plan has not changed yet: it has not noticed anything.' : 'Nothing changed in the archive.'}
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
