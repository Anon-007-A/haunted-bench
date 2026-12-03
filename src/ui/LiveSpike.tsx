import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { commandsOf, createBuiltInAgent, createLiveExperiment, hashLog, isDirectorRule, loadReplay, resimulate } from '../engine'
import type { DecisionTrace, ExperimentPlan, GameEvent, LiveExperiment, PersonalityId, TimedCommand } from '../engine'
import { buildAgentView } from './agentViewModel'
import type { AgentView } from './agentViewModel'
import { ArchiveScene } from './product/ArchiveScene'
import { readIntent } from './product/agentIntent'
import { feedForTurn } from './product/missionFeed'
import { browserStore, readJson, removeKey, writeJson } from '../storage/storage'
import './product/recording.css'

// THE LIVE SPIKE (developer route #/dev/live): proves that an experiment can be played live, a turn at a time, with
// the human's command given during the run. Not the product screen: one seed, one agent, one act.
//
// Each tick plays ONE engine turn (createLiveExperiment.step), then rebuilds the agent's view from the log so far. The
// "Shift the corridor" command is queued for the next turn to be played; nothing after the current turn exists yet.
// Progress (seed, plan, commands, turn reached and a fingerprint of the log so far) is kept on this device; a reload
// plays the same seed and commands again up to that turn, checks the fingerprint, and carries on.

export const SPIKE_KEY = 'haunted-bench:live-spike'
const SEED = 3
const PLAN: ExperimentPlan = { rules: [], intensity: 'standard', lighting: 'lit' }

interface Saved {
  readonly seed: number
  readonly plan: ExperimentPlan
  readonly commands: readonly TimedCommand[]
  readonly turn: number
  readonly prefixHash: string
}

interface Tick {
  readonly turn: number
  /** The engine's step. */
  readonly step: number
  /** Rebuilding the replay and the agent's view from the log so far. */
  readonly view: number
  /** From the start of the tick until React has put the new frame on the page. */
  total: number
}

interface Spike {
  live: LiveExperiment
  traces: Map<number, DecisionTrace>
}

function start(saved: Saved | null): { spike: Spike; problem: string | null } {
  const traces = new Map<number, DecisionTrace>()
  const agent = createBuiltInAgent({ personality: 'neutral', onTrace: (t) => traces.set(t.turn, t) })
  if (!saved) return { spike: { live: createLiveExperiment({ seed: SEED, agent, plan: PLAN }), traces }, problem: null }
  const live = resimulate({ seed: saved.seed, agent, plan: saved.plan, commands: saved.commands, upTo: saved.turn })
  const actual = hashLog(live.events())
  if (actual !== saved.prefixHash) return { spike: { live, traces }, problem: `The saved experiment does not replay to the same log (expected ${saved.prefixHash}, got ${actual}). It was not resumed.` }
  return { spike: { live, traces }, problem: null }
}

function readSaved(): Saved | null {
  const read = readJson(browserStore(), SPIKE_KEY)
  return read.status === 'found' ? (read.value as Saved) : null
}

function save(live: LiveExperiment) {
  const events = live.events()
  const record: Saved = { seed: SEED, plan: PLAN, commands: commandsOf(events), turn: live.turn, prefixHash: hashLog(events) }
  writeJson(browserStore(), SPIKE_KEY, record) // a failed save leaves the spike running, unsaved
}

declare global {
  interface Window {
    __liveSpike?: { turn: number; ticks: Tick[]; events: () => readonly GameEvent[]; commandTurn: number | null; resumed: boolean; problem: string | null }
  }
}

export function LiveSpike() {
  const [initial] = useState(() => {
    const saved = readSaved()
    return { ...start(saved), resumed: saved !== null }
  })
  const spike = useRef<Spike>(initial.spike)
  const [problem] = useState(initial.problem)
  const ticks = useRef<Tick[]>([])
  const [frame, setFrame] = useState(() => frameOf(initial.spike))
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(300)
  const [commandTurn, setCommandTurn] = useState<number | null>(() => commandsOf(initial.spike.live.events())[0]?.turn ?? null)

  const expose = useCallback(() => {
    window.__liveSpike = { turn: spike.current.live.turn, ticks: ticks.current, events: () => spike.current.live.events(), commandTurn, resumed: initial.resumed, problem }
  }, [commandTurn, initial.resumed, problem])
  useEffect(expose, [expose, frame])

  const tickStart = useRef<number | null>(null)
  // The tick's cost includes React putting the new frame on the page.
  useLayoutEffect(() => {
    const last = ticks.current[ticks.current.length - 1]
    if (tickStart.current !== null && last) last.total = performance.now() - tickStart.current
    tickStart.current = null
  }, [frame])
  const playOne = useCallback(() => {
    const { live } = spike.current
    if (live.ended) return false
    const t0 = performance.now()
    tickStart.current = t0
    live.step()
    const t1 = performance.now()
    const next = frameOf(spike.current)
    const t2 = performance.now()
    ticks.current.push({ turn: live.turn, step: t1 - t0, view: t2 - t1, total: t2 - t0 })
    if (live.turn % 10 === 0 || live.ended) save(live)
    setFrame(next)
    return true
  }, [])
  useEffect(() => {
    if (!playing || problem) return
    const id = window.setInterval(() => {
      if (!playOne()) {
        setPlaying(false)
        save(spike.current.live)
      }
    }, speed)
    return () => window.clearInterval(id)
  }, [playing, speed, problem, playOne])

  const shift = () => {
    const result = spike.current.live.command({ act: 'shiftCorridor' })
    if (result.ok) {
      setCommandTurn(result.turn)
      save(spike.current.live)
    }
  }

  const { view, previous, intent, feed, directed, counts, ended } = frame
  return (
    <section className="live-spike" data-testid="live-spike" data-turn={view?.turn ?? 0} data-ended={ended ? 'true' : 'false'} style={{ padding: '1rem', display: 'grid', gap: '0.6rem', maxWidth: 1000 }}>
      <h1 style={{ margin: 0, fontSize: '1.1rem' }}>Live spike · seed {SEED}, neutral agent, the archive’s own rules off</h1>
      {problem && (
        <p role="alert" data-testid="spike-problem">
          {problem}
        </p>
      )}
      <p style={{ margin: 0 }} data-testid="spike-status">
        Turn {view?.turn ?? 0}
        {ended ? ' · the run has ended' : ''}
        {initial.resumed ? ' · resumed on this device' : ''}
      </p>
      <p data-testid="spike-intent" style={{ margin: 0, padding: '0.4rem 0.6rem', borderLeft: '3px solid #c4a05a', background: '#15120d' }}>
        {intent ?? 'The agent has not decided anything yet.'}
      </p>
      {view && (
        <div className="recording__frame" style={{ position: 'relative' }}>
          <ArchiveScene
            view={view}
            look={null}
            previous={previous}
            moment={directed ? 'director' : null}
            caption={directed ? { kind: 'director', title: 'Your intervention', line: 'The corridor shifted: one route closed and the other opened.' } : null}
          />
        </div>
      )}
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          type="button"
          onClick={() => {
            if (playing) save(spike.current.live)
            setPlaying(!playing)
          }}
          disabled={ended || problem !== null}
          data-testid="spike-play"
        >
          {playing ? 'Pause' : 'Play'}
        </button>
        <button
          type="button"
          onClick={() => {
            playOne()
            save(spike.current.live)
          }}
          disabled={playing || ended || problem !== null}
          data-testid="spike-step"
        >
          One turn
        </button>
        <label>
          Speed{' '}
          <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))} data-testid="spike-speed">
            <option value={300}>1 turn / 300 ms</option>
            <option value={80}>1 turn / 80 ms</option>
            <option value={16}>as fast as it goes</option>
          </select>
        </label>
        <button type="button" onClick={shift} disabled={commandTurn !== null || ended || problem !== null} data-testid="spike-shift">
          {commandTurn !== null ? `Shift the corridor · used on turn ${commandTurn}` : 'Shift the corridor'}
        </button>
        <button
          type="button"
          onClick={() => {
            removeKey(browserStore(), SPIKE_KEY)
            window.location.reload()
          }}
        >
          Start again
        </button>
      </div>
      <ul data-testid="spike-feed" style={{ margin: 0 }}>
        {feed.map((line) => (
          <li key={line.seq} data-tone={line.tone}>
            Turn {line.turn}: {line.text}
          </li>
        ))}
      </ul>
      <p data-testid="spike-counts" style={{ margin: 0 }}>
        Agent actions {counts.agent} · Redactor events {counts.redactor} · Director events {counts.director}
      </p>
    </section>
  )
}

interface Frame {
  view: AgentView | null
  previous: { x: number; y: number } | null
  intent: string | null
  feed: { seq: number; turn: number; tone: string; text: string }[]
  directed: boolean
  counts: { agent: number; redactor: number; director: number }
  ended: boolean
}

/**
 * For the spike's measurements: plays a whole run as the page does, timing each turn's engine step and the rebuild of
 * the agent's view from the log so far (without React). Returns the cost at each turn.
 */
export function measureTicks(seed: number, personality: PersonalityId, plan: ExperimentPlan): { turn: number; step: number; view: number }[] {
  const traces = new Map<number, DecisionTrace>()
  const spike: Spike = { live: createLiveExperiment({ seed, agent: createBuiltInAgent({ personality, onTrace: (t) => traces.set(t.turn, t) }), plan }), traces }
  const out: { turn: number; step: number; view: number }[] = []
  while (!spike.live.ended) {
    const t0 = performance.now()
    spike.live.step()
    const t1 = performance.now()
    frameOf(spike)
    out.push({ turn: spike.live.turn, step: t1 - t0, view: performance.now() - t1 })
  }
  return out
}

/** The screen for the turn just played: the agent's view and intent at it, and the feed so far. From the log only. */
function frameOf(spike: Spike): Frame {
  const { live, traces } = spike
  const events = live.events()
  const loaded = loadReplay(events)
  const turn = live.turn
  if (!loaded.ok || turn === 0) return { view: null, previous: null, intent: null, feed: [], directed: false, counts: { agent: 0, redactor: 0, director: 0 }, ended: live.ended }
  const replay = loaded.replay
  const view = buildAgentView(replay, turn)
  const previous = turn > 1 ? buildAgentView(replay, turn - 1).position : null
  const intent = readIntent(traces.get(turn) ?? null, view)?.line ?? null
  const feed: Frame['feed'] = []
  for (let t = Math.max(1, turn - 5); t <= turn; t++) for (const line of feedForTurn(replay, t).lines) feed.push({ ...line, turn: t })
  const directed = (replay.turnEvents[turn] ?? []).some((e) => e.type === 'GhostIntervention' && isDirectorRule(e.ruleId)) || (replay.turnEvents[turn - 1] ?? []).some((e) => e.type === 'GhostIntervention' && isDirectorRule(e.ruleId))
  let agent = 0, redactor = 0, director = 0
  for (const e of events) {
    if (e.type === 'ActionChosen') agent += 1
    if ((e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') && isDirectorRule(e.ruleId)) director += 1
    else if (e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') redactor += 1
  }
  return { view, previous, intent, feed: feed.slice(-8), directed, counts: { agent, redactor, director }, ended: live.ended }
}
