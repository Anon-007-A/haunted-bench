import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgentProfile } from './storage/agentProfile'
import { browserStore } from './storage/storage'
import type { KeyValueStore } from './storage/storage'
import { Entrance } from './ui/product/Entrance'
import { Briefing } from './ui/product/Briefing'
import { ClientResults } from './ui/product/ClientResults'
import { MissionRecording } from './ui/product/MissionRecording'
import { MissionSelect } from './ui/product/MissionSelect'
import { Registration } from './ui/product/Registration'
import type { SessionAgent } from './ui/product/registrationModel'
import { browserRandom, experimentReference, finishLiveTest, freshSeed } from './ui/product/testRun'
import { commandsOf, hashLog } from './engine'
import type { Experiment, GameEvent, TimedCommand } from './engine'
import { LiveMission } from './ui/product/LiveMission'
import { LiveSession } from './ui/product/liveSession'
import type { MissionInput } from './ui/product/liveSession'
import { clearMissionInProgress, loadMissionInProgress, saveMissionInProgress } from './storage/missionInProgress'
import type { RunAgent } from './ui/product/testRun'
import type { RandomSource, ShownTest } from './ui/product/testRun'
import { browserHashLocation, fixedHashLocation, useHashRoute } from './ui/routing/hashLocation'
import type { HashLocation } from './ui/routing/hashLocation'
import { BRIEFING, MISSION, MISSIONS, RECORDING, RESULTS, hashFor } from './ui/routing/route'
import { DevTools } from './ui/shell/DevTools'
import { ProductShell } from './ui/shell/ProductShell'

// The app picks a screen from the URL hash (see ui/routing). "#/" (or no hash) is the entrance, "#/register" the
// agent registration, "#/missions" mission selection, "#/missions/null-archive" the briefing, "#/recording" the
// recording of the test and "#/results" its assessment; the developer tools live at #/dev/map, #/dev/replay and
// #/dev/results. Anything else falls back to the entrance.

/** The browser's location and storage, found once. Both are null outside a browser (for example in tests). */
const BROWSER_LOCATION = browserHashLocation()
const BROWSER_STORE = typeof window === 'undefined' ? null : browserStore()

interface MissionState {
  readonly input: MissionInput
  readonly agent: RunAgent
  readonly resume: { readonly commands: readonly TimedCommand[]; readonly turn: number; readonly prefixHash: string; readonly pending: readonly TimedCommand[] } | null
  readonly key: number
}

/** A mission left on this device: it carries on where it was. */
function missionFromStore(store: KeyValueStore | null): MissionState | null {
  const saved = loadMissionInProgress(store)
  if (!saved) return null
  return {
    input: { seed: saved.seed, personality: saved.personality, plan: saved.plan, ...(saved.liveRules ? { rules: saved.liveRules } : {}) },
    agent: { name: saved.agentName, personality: saved.personality, look: saved.look },
    resume: { commands: saved.commands, turn: saved.turn, prefixHash: saved.prefixHash, pending: saved.pending },
    key: saved.seed,
  }
}

export interface AppProps {
  /** Where to read the route from. Defaults to the browser's address bar; tests pass a fixed or fake one. */
  readonly location?: HashLocation
  /** Where the agent profile is kept. Defaults to the browser's storage; null means none is available. */
  readonly store?: KeyValueStore | null
  /** For tests: an agent already registered during this visit. */
  readonly initialSession?: SessionAgent | null
  /** For tests: a test already run during this visit. */
  readonly initialTest?: ShownTest | null
  /** For tests: the secure random source for seeds. Defaults to the browser's crypto.getRandomValues. */
  readonly random?: RandomSource | null
}

function App({ location = BROWSER_LOCATION ?? fixedHashLocation(''), store = BROWSER_STORE, initialSession = null, initialTest = null, random }: AppProps) {
  const route = useHashRoute(location)
  // The agent registered during this visit. Kept here (not only in storage) so a client whose browser refuses to save
  // can still carry on for this visit, having been told so.
  const [session, setSession] = useState<SessionAgent | null>(initialSession)
  // The test run during this visit, kept in memory whether or not its reference could be saved.
  const [test, setTest] = useState<ShownTest | null>(initialTest)

  // A run restored on the recording or results page is kept, so the other page shows the same one without replaying it.
  const keepRestored = useCallback((restored: ShownTest) => setTest((current) => current ?? restored), [])

  // Each client page opens at its top (a link or button may have been far down the previous page). Not on first load,
  // and not in the developer tools, which keep their own behaviour.
  const firstRoute = useRef(true)
  useEffect(() => {
    if (firstRoute.current) {
      firstRoute.current = false
      return
    }
    if (route.kind !== 'dev' && typeof window !== 'undefined') window.scrollTo(0, 0)
  }, [route.kind])

  /** Runs a whole test for this agent. Returns why it could not run, or, once it has completed, how to open its recording. */
  // The mission being played on the mission screen: started from the briefing, or found on this device after a reload.
  const [mission, setMission] = useState<MissionState | null>(() => missionFromStore(store))
  /** Sends the agent in: a fresh secure seed and the experiment's plan; the mission screen then plays it. */
  function beginTest(profile: AgentProfile, experiment: Experiment): string | { readonly open: () => void; readonly reference: string } {
    const seed = freshSeed(random === undefined ? browserRandom() : random)
    if (!seed.ok) return seed.message
    // New missions are played under the haunt rules (a roaming Redactor, Dread that refills); saved ones keep their own.
    const input = { seed: seed.seed, personality: profile.personality, plan: experiment.plan, rules: 'haunt-v1' as const }
    const agent = { name: profile.name, personality: profile.personality, look: profile.look }
    const fresh = LiveSession.start(input).progress()
    saveMissionInProgress(store, { seed: input.seed, personality: input.personality, agentName: agent.name, look: agent.look, plan: input.plan, liveRules: 'haunt-v1', ...fresh })
    setMission({ input, agent, resume: null, key: seed.seed })
    return { open: () => location.push(MISSION), reference: experimentReference(seed.seed) }
  }
  const missionDone = useCallback(
    (events: readonly GameEvent[]) => {
      if (!mission) return
      const finished = finishLiveTest(store, mission.agent, mission.input.seed, mission.input.plan, events)
      if (finished.ok) setTest(finished.test)
      clearMissionInProgress(store)
      // Coming back to the mission screen (browser back) shows this mission ended, not a fresh run.
      const last = events[events.length - 1]
      setMission({ ...mission, resume: { commands: commandsOf(events), turn: last?.turn ?? 0, prefixHash: hashLog(events), pending: [] } })
    },
    [mission, store],
  )
  const missionProgress = useCallback(
    (progress: ReturnType<LiveSession['progress']>) => {
      if (!mission) return
      saveMissionInProgress(store, { seed: mission.input.seed, personality: mission.input.personality, agentName: mission.agent.name, look: mission.agent.look, plan: mission.input.plan, ...(mission.input.rules && mission.input.rules !== 'once-v1' ? { liveRules: mission.input.rules } : {}), ...progress })
    },
    [mission, store],
  )

  // The mission screen left part way (browser back, a link): come back to it at the turn it was left on.
  const missionLeft = useCallback(
    (progress: ReturnType<LiveSession['progress']>) => {
      setMission((current) => (current ? { ...current, resume: progress } : current))
      missionProgress(progress)
    },
    [missionProgress],
  )

  if (route.kind === 'dev') return <DevTools tool={route.tool} />
  return (
    <ProductShell>
      {route.kind === 'register' ? (
        <Registration
          store={store}
          session={session}
          onRegistered={(registered) => {
            setSession(registered)
            location.push(MISSIONS)
          }}
        />
      ) : route.kind === 'missions' ? (
        <MissionSelect store={store} session={session} />
      ) : route.kind === 'briefing' ? (
        <Briefing store={store} session={session} onBegin={beginTest} />
      ) : route.kind === 'mission' ? (
        mission ? (
          <LiveMission
            key={mission.key}
            input={mission.input}
            agentName={mission.agent.name}
            look={mission.agent.look}
            resume={mission.resume}
            onProgress={missionProgress}
            onFinished={missionDone}
            onLeave={missionLeft}
            recordingHref={hashFor(RECORDING)}
            resultsHref={hashFor(RESULTS)}
          />
        ) : (
          <section className="register" data-testid="no-mission">
            <h1 className="briefing__title">No mission under way</h1>
            <p>There is no mission in progress on this device. Prepare one from the briefing.</p>
            <p className="register__actions">
              <a className="button button--primary" href={hashFor(BRIEFING)}>
                Go to the briefing
              </a>
            </p>
          </section>
        )
      ) : route.kind === 'recording' ? (
        <MissionRecording test={test} store={store} session={session} onRestored={keepRestored} />
      ) : route.kind === 'results' ? (
        <ClientResults test={test} store={store} session={session} onRestored={keepRestored} />
      ) : (
        <Entrance store={store} session={session} />
      )}
    </ProductShell>
  )
}

export default App
