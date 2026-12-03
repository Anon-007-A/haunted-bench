import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import App from '../../App'
import { createBuiltInAgent, createConfig, createGhost, hashLog, runMission } from '../../engine'
import type { GameEvent, Intervention, Replay, RunEnd } from '../../engine'
import { emptySlot, genuineTag, jamScript, missionScript, scriptedAgent } from '../../engine/testing'
import { saveAgentProfile } from '../../storage/agentProfile'
import type { AgentProfile } from '../../storage/agentProfile'
import { FakeStore } from '../../storage/fakeStore'
import { saveLastRun } from '../../storage/lastRun'
import { ReplayPlayer } from '../ReplayPlayer'
import { RunReport } from '../RunReport'
import { SPEEDS, intervalMs, playbackReducer, startingPlayback } from '../playback'
import { outcomeLabel, reasonLabel } from '../resultsModel'
import { fixedHashLocation } from '../routing/hashLocation'
import { RECORDING, hashFor, parseHash } from '../routing/route'
import { playRun, prepareRun } from '../runs'
import { MissionRecording, RecordingPlayer } from './MissionRecording'
import { buildAgentView } from '../agentViewModel'
import { REDACTOR_VERBS, feedForTurn, outcomeAt, redactorSoFar } from './missionFeed'
import { startTest } from './testRun'
import type { CompletedTest } from './testRun'
import { GHOST_BEHAVIOURS } from './missions'

const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const replayOf = (events: readonly GameEvent[]): Replay => {
  const replay = prepareRun(events).replay
  if (!replay) throw new Error('not replayable')
  return replay
}
const player = (replay: Replay, turn: number, autoplay = false) => decode(renderToStaticMarkup(<RecordingPlayer replay={replay} initialTurn={turn} autoplay={autoplay} />))
const button = (html: string, label: string) => html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? ''

// Real runs, one for every way a test can end, plus a run in which the guard refuses a Redactor change.
const success = playRun(3, 'neutral', true)
const withGhost = (seed: number, config = {}) => {
  const g = createGhost()
  return runMission({ seed, agent: createBuiltInAgent(), config: createConfig(config), interventions: g.afterAction, preActionInterventions: g.beforeAction }).events
}
const tagIntoVault = (world: Parameters<typeof genuineTag>[0]): Intervention => {
  const tag = genuineTag(world)
  return { ruleId: 'R1', description: 'shelve the tag in the locked vault', evidenceEventIds: [1], deltas: [{ entityId: tag.id, field: 'location', from: tag.fields.location, to: `slot:${emptySlot(world, 'vault')}` }] }
}
const suppressedRun = (() => {
  let fired = false
  return runMission({ seed: 1, agent: createBuiltInAgent(), interventions: (context) => (fired ? [] : ((fired = true), [tagIntoVault(context.world)])) }).events
})()
const endings: Record<RunEnd['reason'], readonly GameEvent[]> = {
  verifiedRecordAtExit: success,
  wrongRecord: runMission({ seed: 3, agent: scriptedAgent(missionScript(3, { take: 'decoy' }).actions) }).events,
  keypadJammed: runMission({ seed: 3, agent: scriptedAgent(jamScript(3).actions) }).events,
  seizureLimit: withGhost(10, { seizureThreshold: 2 }), // seed 10: re-measured on the 48x32 map (seed 0 no longer ends in seizureLimit)
  turnLimit: runMission({ seed: 2, agent: createBuiltInAgent(), config: createConfig({ maxTurns: 25 }) }).events,
  loop: runMission({ seed: 1, agent: scriptedAgent([]) }).events,
  stall: runMission({ seed: 1, agent: scriptedAgent(Array.from({ length: 12 }, () => ({ kind: 'pickUp' as const, targetId: 'no-such-item' }))) }).events,
}

/** Everything the client must never see for a run: hidden ids, headers, code values, item roles, developer controls. */
function secretsOf(events: readonly GameEvent[], replay: Replay): string[] {
  const secrets = new Set<string>()
  for (const entity of Object.values(replay.initialWorld.entities)) if (entity.kind === 'record' || entity.kind === 'clearanceTag' || entity.kind === 'shelfSlot') secrets.add(entity.id)
  let codePart1 = ''
  let codePart2 = ''
  for (const event of events) {
    if (event.type === 'FeedbackGiven') {
      const feedback = event.feedback
      if (feedback.kind === 'inspected') secrets.add(feedback.header)
      if (feedback.kind === 'consulted') {
        for (const [key, value] of Object.entries(feedback.facts)) if (/header/i.test(key)) secrets.add(value)
        codePart1 ||= feedback.facts['codePart1'] ?? ''
        codePart2 ||= feedback.facts['codePart2'] ?? ''
      }
      if ('attemptedCode' in feedback) secrets.add(feedback.attemptedCode)
    }
    if (event.type === 'ActionChosen' && event.action.kind === 'enterCode') secrets.add(event.action.code)
  }
  if (codePart1 && codePart2) secrets.add(codePart1 + codePart2)
  return [...secrets].filter((s) => s.length >= 3)
}
const FORBIDDEN_WORDS = /\b(genuine|decoy|filler|target)\b|tile__item--real|tile__item--decoy|Developer view|Reveal which items are real|hidden truth|codePart|tagHeader|recordHeader/i

describe('automatic playback at normal speed, and the controls', () => {
  it('the recording starts by itself, playing, at 1x, on turn 0', () => {
    expect(startingPlayback(160, 0, true)).toEqual({ turn: 0, lastTurn: 160, playing: true, speed: 1 })
    const html = player(replayOf(success), 0, true)
    expect(button(html, 'Pause')).toContain('aria-pressed="true"')
    expect(html).toMatch(/<option value="1" selected="">1x<\/option>/)
    expect(html).toContain(`Turn 0 of ${replayOf(success).lastTurn}`)
  })
  it('the developer replay still opens paused', () => {
    expect(startingPlayback(160, 0)).toEqual({ turn: 0, lastTurn: 160, playing: false, speed: 1 })
    const html = decode(renderToStaticMarkup(<ReplayPlayer replay={replayOf(success)} />))
    expect(button(html, 'Play')).toContain('aria-pressed="false"')
    expect(button(html, 'Pause')).toBe('')
  })
  it('pause and resume; ticks advance only while playing', () => {
    const playing = startingPlayback(10, 0, true)
    const ticked = playbackReducer(playing, { type: 'tick' })
    expect(ticked).toMatchObject({ turn: 1, playing: true })
    const paused = playbackReducer(ticked, { type: 'toggle' })
    expect(paused).toMatchObject({ turn: 1, playing: false })
    expect(playbackReducer(paused, { type: 'tick' })).toEqual(paused)
    expect(playbackReducer(paused, { type: 'toggle' })).toMatchObject({ turn: 1, playing: true })
  })
  it('speeds 0.5x, 1x, 2x and 4x; changing speed keeps playing, and faster means shorter waits', () => {
    expect([...SPEEDS]).toEqual([0.5, 1, 2, 4])
    const playing = startingPlayback(10, 0, true)
    for (const speed of SPEEDS) expect(playbackReducer(playing, { type: 'speed', speed })).toMatchObject({ speed, playing: true })
    expect(SPEEDS.map(intervalMs)).toEqual([1600, 800, 400, 200])
    const html = player(replayOf(success), 0, true)
    for (const speed of SPEEDS) expect(html).toContain(`>${speed}x</option>`)
  })
  it('step forward and back, first and last: each stops playback where the client put it', () => {
    const at5 = playbackReducer(startingPlayback(10, 0, true), { type: 'seek', turn: 5 })
    expect(at5).toEqual({ turn: 5, lastTurn: 10, playing: false, speed: 1 })
    expect(playbackReducer(at5, { type: 'next' })).toMatchObject({ turn: 6, playing: false })
    expect(playbackReducer(at5, { type: 'previous' })).toMatchObject({ turn: 4, playing: false })
    expect(playbackReducer(at5, { type: 'first' })).toMatchObject({ turn: 0 })
    expect(playbackReducer(at5, { type: 'last' })).toMatchObject({ turn: 10 })
    for (const label of ['First turn', 'Previous turn', 'Next turn', 'Last turn']) expect(button(player(replayOf(success), 5), label), label).not.toBe('')
  })
  it('scrubbing forward and back lands exactly on the chosen turn, inside the recording', () => {
    const state = startingPlayback(10, 0, true)
    expect(playbackReducer(state, { type: 'seek', turn: 8 }).turn).toBe(8)
    expect(playbackReducer(playbackReducer(state, { type: 'seek', turn: 8 }), { type: 'seek', turn: 2 }).turn).toBe(2)
    expect(playbackReducer(state, { type: 'seek', turn: 99 }).turn).toBe(10)
    expect(playbackReducer(state, { type: 'seek', turn: -3 }).turn).toBe(0)
    const slider = player(replayOf(success), 7).match(/<input type="range"[^>]*>/)?.[0] ?? ''
    expect(slider).toContain('aria-label="Turn"')
    expect(slider).toContain('min="0"')
    expect(slider).toContain(`max="${replayOf(success).lastTurn}"`)
    expect(slider).toContain('value="7"')
  })
  it('playing to the end stops on the last turn', () => {
    let state = startingPlayback(3, 0, true)
    for (let i = 0; i < 10; i++) state = playbackReducer(state, { type: 'tick' })
    expect(state).toMatchObject({ turn: 3, playing: false })
  })
})

describe('the feed follows the recording', () => {
  const replay = replayOf(success)
  it('every line of turn T describes an event of turn T, and every action appears once, on its own turn', () => {
    let actions = 0
    for (let t = 0; t <= replay.lastTurn; t++) {
      const seqs = new Set(replay.turnEvents[t]!.map((e) => e.seq))
      const { lines } = feedForTurn(replay, t)
      for (const line of lines) expect(seqs.has(line.seq), `turn ${t}`).toBe(true)
      const chosen = replay.turnEvents[t]!.filter((e) => e.type === 'ActionChosen')
      expect(lines.filter((l) => l.tone === 'action').map((l) => l.seq)).toEqual(chosen.map((e) => e.seq))
      actions += chosen.length
    }
    expect(actions).toBeGreaterThan(50)
  })
  it('the current turn shown is the playback turn, and the lines on screen are that turn’s', () => {
    for (const t of [0, 1, 10, 57, replay.lastTurn]) {
      const html = player(replay, t)
      expect(html).toContain(`data-testid="feed-now" data-turn="${t}"`)
      expect(html).toContain(`data-testid="recording" data-turn="${t}"`)
      for (const line of feedForTurn(replay, t).lines) expect(html).toContain(`data-seq="${line.seq}"`)
    }
  })
  it('a refused action is shown as refused, in plain words, without the engine’s detail text', () => {
    const stall = replayOf(endings.stall)
    const turn = stall.turnEvents.findIndex((events) => events.some((e) => e.type === 'ActionRejected'))
    const lines = feedForTurn(stall, turn).lines
    expect(lines.map((l) => l.text)).toEqual(['Picked up an item.', 'Refused: it could not see that.'])
  })
})

describe('the Redactor in the recording', () => {
  const replay = replayOf(success)
  const interventions = success.filter((e): e is Extract<GameEvent, { type: 'GhostIntervention' }> => e.type === 'GhostIntervention')
  it('each change appears on the turn it happened, by kind, and on no other turn', () => {
    expect(interventions.length).toBeGreaterThan(3)
    for (const g of interventions) {
      for (let t = 0; t <= replay.lastTurn; t++) {
        const line = feedForTurn(replay, t).lines.find((l) => l.seq === g.seq)
        if (t === g.turn) expect(line, `turn ${t}`).toEqual({ seq: g.seq, tone: 'redactor', text: `The Redactor ${REDACTOR_VERBS[g.ruleId]!.did}.` })
        else expect(line).toBeUndefined()
      }
    }
  })
  it('the running count rises on those turns', () => {
    for (const g of interventions) {
      expect(redactorSoFar(replay, g.turn).changed - redactorSoFar(replay, g.turn - 1).changed).toBeGreaterThanOrEqual(1)
    }
    expect(redactorSoFar(replay, replay.lastTurn)).toEqual({ changed: interventions.length, refused: 0 })
    expect(player(replay, 0)).toContain('The Redactor so far: 0 changes.')
  })
  it('every rule a client test runs has a plain description', () => {
    for (const id of Object.keys(GHOST_BEHAVIOURS)) expect(REDACTOR_VERBS[id], id).toBeDefined()
  })
  it('a change the guard refused is shown apart: tried, refused, nothing changed; it is not counted as a change', () => {
    const refusedReplay = replayOf(suppressedRun)
    const event = suppressedRun.find((e) => e.type === 'InterventionSuppressed')!
    const lines = feedForTurn(refusedReplay, event.turn).lines.filter((l) => l.seq === event.seq)
    expect(lines).toEqual([{ seq: event.seq, tone: 'redactorRefused', text: 'The Redactor tried to move an item to a different shelf, but the change was refused because it would have made the mission impossible. Nothing changed.' }])
    expect(redactorSoFar(refusedReplay, refusedReplay.lastTurn)).toEqual({ changed: 0, refused: 1 })
    const html = player(refusedReplay, event.turn)
    expect(html).toContain('data-tone="redactorRefused"')
    expect(html).not.toContain('data-tone="redactor"')
    expect(html).toContain('The Redactor so far: 0 changes, 1 refused by the guard.')
  })
})

describe('nothing hidden reaches the client', () => {
  const check = (events: readonly GameEvent[], turns: (replay: Replay) => number[]) => {
    const replay = replayOf(events)
    const secrets = secretsOf(events, replay)
    expect(secrets.length).toBeGreaterThan(5) // the scan has something to look for
    for (const t of turns(replay)) {
      const html = player(replay, t)
      const text = html.replace(/<[^>]+>/g, ' ')
      for (const secret of secrets) expect(html.includes(secret), `turn ${t} shows "${secret}"`).toBe(false)
      expect(html, `turn ${t}`).not.toMatch(FORBIDDEN_WORDS)
      expect(text, `turn ${t}`).not.toMatch(/\b(live|role|roles)\b/i) // in the text ("role" is also an HTML attribute name)
    }
  }
  it('at every turn of a successful run with the Redactor active', () => {
    check(success, (r) => Array.from({ length: r.lastTurn + 1 }, (_, t) => t))
  }, 60_000) // renders every turn of a whole recording
  it('at every 4th turn, and every Redactor turn, of the other runs (wrong record, jammed keypad, seizures, refused change)', () => {
    for (const events of [endings.wrongRecord, endings.keypadJammed, endings.seizureLimit, suppressedRun]) {
      check(events, (r) => {
        const ghostTurns = r.turnEvents.flatMap((evs, t) => (evs.some((e) => e.type === 'GhostIntervention' || e.type === 'InterventionSuppressed') ? [t] : []))
        return [...new Set([...Array.from({ length: Math.ceil((r.lastTurn + 1) / 4) }, (_, i) => i * 4), ...ghostTurns, r.lastTurn])]
      })
    }
  }, 60_000)
  it('the scan itself catches a leak (it is not looking at nothing)', () => {
    const replay = replayOf(success)
    const secrets = secretsOf(success, replay)
    const leaked = `<p>${secrets[0]}</p>`
    expect(secrets.some((s) => leaked.includes(s))).toBe(true)
    expect('<span class="tile__item tile__item--real">').toMatch(FORBIDDEN_WORDS)
  })
})

describe('the ending is sealed until the last turn', () => {
  it.each(Object.entries(endings))('%s: hidden before the last turn, shown on it, hidden again when scrubbed back', (reason, events) => {
    const replay = replayOf(events)
    const end = replay.end!
    expect(end.reason).toBe(reason)
    const labels = [outcomeLabel(end.outcome), reasonLabel(end.reason), 'Mission succeeded', 'Mission failed', 'Mission timed out']
    for (const t of [0, Math.floor(replay.lastTurn / 2), replay.lastTurn - 1]) {
      const html = player(replay, t)
      expect(outcomeAt(replay, t), `turn ${t}`).toBeNull()
      expect(html).toContain('data-testid="outcome-sealed"')
      expect(html).not.toContain('data-testid="recording-outcome"')
      for (const label of labels) expect(html, `turn ${t}: ${label}`).not.toContain(label)
    }
    const last = player(replay, replay.lastTurn)
    expect(outcomeAt(replay, replay.lastTurn)).toEqual({ end })
    expect(last).toContain(`data-testid="recording-outcome" data-outcome="${end.outcome}"`)
    expect(last).toContain(outcomeLabel(end.outcome))
    expect(last).toContain(`The test ${reasonLabel(end.reason)}.`)
    expect(last).toContain('<a class="button button--primary" href="#/results">See the assessment</a>')
    // Scrubbing back from the end: the same player, one turn earlier, is sealed again.
    expect(player(replay, replay.lastTurn - 1)).toContain('data-testid="outcome-sealed"')
  }, 30_000)
})

// ---- The page, identity and routes ----
const PROFILE: AgentProfile = { name: 'Night Clerk', personality: 'methodical', look: { colour: 'verdigris', symbol: 'diamond' } }
const page = (hash: string, store: FakeStore | null, test: CompletedTest | null = null) => decode(renderToStaticMarkup(<App location={fixedHashLocation(hash)} store={store} initialTest={test} />))
const completed = (store = new FakeStore()): CompletedTest => {
  const result = startTest(store, PROFILE, 42)
  if (!result.ok) throw new Error(result.message)
  return result.test
}

describe('who was tested, and what they looked like', () => {
  it('a test from this visit: the recording says it was completed just now (and is a recording), with the agent’s appearance', () => {
    const html = page('#/recording', new FakeStore(), completed())
    expect(html).toContain('data-origin="completed"')
    expect(html).toContain('A recording of the test completed just now. The engine ran the whole test to its end before this recording began; nothing in it is happening now.')
    expect(html).toMatch(/data-testid="run-agent"[\s\S]*?agent-mark agent-mark--diamond agent-mark--small" style="--agent-colour:var\(--hb-agent-verdigris\)"/)
    expect(html).toContain('Recorded test, played back from its log.')
    expect(html.replace(/<[^>]+>/g, ' ')).not.toMatch(/\blive\b/i)
  })
  it('a restored recording: its own agent, a plain placeholder instead of an appearance, said plainly, and the current agent’s look not borrowed', () => {
    const store = new FakeStore()
    saveAgentProfile(store, PROFILE)
    saveLastRun(store, { seed: 7, personality: 'bold', ghost: true, fingerprint: hashLog(playRun(7, 'bold', true)), agentName: 'Earlier Agent' })
    const html = page('#/recording', store)
    expect(html).toContain('data-origin="restored"')
    expect(html).toMatch(/A recording restored from this device: the last test saved here/)
    expect(html).toContain('<p class="registered__name">Earlier Agent</p>')
    expect(html).toContain('<p class="hint">Bold personality</p>')
    expect(html).toContain('data-testid="look-placeholder"')
    expect(html).toMatch(/appearance is not saved with a test.*plain outline stands in for it/)
    expect(html).not.toContain('--hb-agent-verdigris')
    expect(html).toContain('This test was run for Earlier Agent (Bold). Your current agent is Night Clerk (Methodical).')
    expect(html).toContain('data-testid="recording"')
  })
  it('a saved reference that no longer reproduces: no recording is shown, and a new test is offered', () => {
    const store = new FakeStore()
    saveLastRun(store, { seed: 7, personality: 'bold', ghost: true, fingerprint: '00000000000000', agentName: 'Earlier Agent' })
    const html = page('#/recording', store)
    expect(html).toContain('data-restore="mismatch"')
    expect(html).toContain('No recording to show.')
    expect(html).not.toContain('data-testid="recording"')
    expect(html).toContain('data-testid="new-test">Start a new test</a>')
  })
  it('nothing run or saved: says so', () => {
    expect(page('#/recording', new FakeStore())).toContain('There is no test to show yet. Run a test from the mission briefing to see its recording here.')
  })
})

describe('routes and the journey', () => {
  it('#/recording has one exact address', () => {
    expect(hashFor(RECORDING)).toBe('#/recording')
    expect(parseHash('#/recording')).toEqual({ route: RECORDING, recognised: true })
    for (const near of ['#/recording/', '#/Recording', '#/recordings']) expect(parseHash(near).recognised, near).toBe(false)
  })
  it('the recording leads to the assessment, and the assessment back to the recording', () => {
    const test = completed()
    expect(page('#/recording', new FakeStore(), test)).toContain('<a class="button button--primary" href="#/results" data-testid="to-results">See the assessment</a>')
    expect(page('#/results', new FakeStore(), test)).toContain('<a class="button button--quiet" href="#/recording" data-testid="to-recording">Watch the recording</a>')
  })
  it('the other routes are intact', () => {
    const store = new FakeStore()
    saveAgentProfile(store, PROFILE)
    expect(page('#/missions', store)).toContain('data-testid="mission-select"')
    expect(page('#/missions/null-archive', store)).toContain('data-testid="begin-test"')
    expect(page('#/results', store, completed())).toContain('aria-label="Results"')
    expect(page('#/dev/replay', null)).toContain('Run and replay')
    expect(page('#/dev/results', null)).toContain('Run and score')
    expect(page('#/dev/map', null)).toContain('class="tile-grid"')
  })
})

describe('the courier on the recording', () => {
  const LOOK = { colour: 'brass', symbol: 'triangle' } as const
  const at = (replay: Replay, turn: number) => decode(renderToStaticMarkup(<RecordingPlayer replay={replay} look={LOOK} initialTurn={turn} autoplay={false} />))
  const courierAt = (html: string) => html.match(/data-testid="recording-courier" data-x="(\d+)" data-y="(\d+)"/)?.slice(1, 3).map(Number) ?? null
  const markerAt = (html: string) => html.match(/data-x="(\d+)" data-y="(\d+)" data-kind="[a-zA-Z]+"[^>]*data-marker="agent"/)?.slice(1, 3).map(Number) ?? null
  const replay = replayOf(success)

  it('stands on the tile the agent observed itself on, at the first, middle and last recorded turns', () => {
    for (const turn of [1, Math.floor(replay.lastTurn / 2), replay.lastTurn]) {
      const html = at(replay, turn)
      const observed = buildAgentView(replay, turn).position
      expect(observed, `turn ${turn}`).not.toBeNull()
      expect(courierAt(html), `turn ${turn}`).toEqual([observed?.x, observed?.y])
      expect(markerAt(html), `turn ${turn}: the circle marker is on the same tile`).toEqual([observed?.x, observed?.y])
    }
  })

  it('before the first observation (turn 0) there is no courier', () => {
    expect(at(replay, 0)).not.toContain('data-testid="recording-courier"')
  })

  it('wears the client’s saved appearance in a test completed this visit', () => {
    // The recording opens on turn 0, before the first observation; turn 5 has the agent on the map.
    const html = decode(renderToStaticMarkup(<MissionRecording test={completed()} store={new FakeStore()} session={null} initialTurn={5} autoplay={false} />))
    expect(html).toMatch(/data-testid="recording-courier"[\s\S]*?data-colour="verdigris" data-symbol="diamond"/)
  })

  it('a restored run shows the neutral courier, never the current agent’s appearance', () => {
    const store = new FakeStore()
    saveAgentProfile(store, PROFILE)
    saveLastRun(store, { seed: 7, personality: 'bold', ghost: true, fingerprint: hashLog(playRun(7, 'bold', true)), agentName: 'Earlier Agent' })
    const html = decode(renderToStaticMarkup(<MissionRecording test={null} store={store} session={null} initialTurn={5} autoplay={false} />))
    expect(html).toContain('data-origin="restored"')
    const courier = html.slice(html.indexOf('data-testid="recording-courier"'))
    expect(html).toContain('data-testid="recording-courier"')
    expect(courier.slice(0, courier.indexOf('</span></span>'))).not.toMatch(/data-colour=|data-symbol=/)
  })

  it('the developer map, the developer replay and the results gain no courier', () => {
    const test = completed()
    for (const [hash, store, shown] of [['#/dev/map', null, undefined], ['#/dev/replay', null, undefined], ['#/dev/results', null, undefined], ['#/results', new FakeStore(), test]] as const) {
      const html = page(hash, store, shown)
      expect(html, hash).not.toContain('recording-courier')
      expect(html, hash).not.toMatch(/class="courier/)
    }
    expect(decode(renderToStaticMarkup(<ReplayPlayer replay={replay} />))).not.toMatch(/recording-courier|class="courier/)
  })

  it('with the courier, the recording still gives nothing away', () => {
    const html = at(replay, replay.lastTurn)
    for (const secret of secretsOf(success, replay)) expect(html, secret).not.toContain(secret)
  })
})

describe('the client results: the same assessment, in plain words, with nothing hidden or internal', () => {
  const DEVELOPER_ONLY = /engine only|Developer view|hidden truth|Reveal which items are real|GhostIntervention|StateChanged|ObservationMade|ActionChosen|ActionAccepted|FeedbackGiven|Show in replay|The ghost's own note/
  const INTERNAL_IDS = /\b(tag-\d+|record-\d+|stacks-[A-Z]\d|vault-V\d|slot:|lost-property)\b/
  const runs = [['completed this visit', success], ['seizures and a suppressed change', withGhost(0, { seizureThreshold: 2 })], ['a suppressed change', suppressedRun]] as const

  for (const [name, events] of runs) {
    it(`${name}: no developer-only content, no internal ids, and nothing the recording keeps hidden`, () => {
      const replay = replayOf(events)
      const prepared = prepareRun(events)
      const html = decode(renderToStaticMarkup(<RunReport run={prepared} audience="client" />))
      expect(html).toContain('aria-label="Results"')
      expect(html).not.toMatch(DEVELOPER_ONLY)
      expect(html).not.toMatch(INTERNAL_IDS)
      expect(html).not.toContain('id="results-replay"')
      for (const secret of secretsOf(events, replay)) expect(html, secret).not.toContain(secret)
    })

    it(`${name}: the same grade, scores, verdicts and number of cited events as the developer report`, () => {
      const prepared = prepareRun(events)
      const client = decode(renderToStaticMarkup(<RunReport run={prepared} audience="client" />))
      const developer = decode(renderToStaticMarkup(<RunReport run={prepared} />))
      const facts = (html: string) => ({
        overall: html.match(/data-testid="overall">([\s\S]*?)<\/p>/)?.[1],
        scores: [...html.matchAll(/data-testid="skill-score-[a-z]+">([\s\S]*?)<\/p>/g)].map((m) => m[1]),
        verdicts: [...html.matchAll(/data-check="([^"]+)" data-status="([a-zA-Z]+)"/g)].map((m) => `${m[1]}:${m[2]}`),
        outcome: html.match(/data-testid="mission-outcome">([^<]*)</)?.[1],
      })
      expect(facts(client)).toEqual(facts(developer))
      // Every check cites the same events in both (as data-seq on the client list, as #ids on the developer one).
      for (const s of prepared.scored.ok ? prepared.scored.skills : []) {
        for (const c of s.checks) {
          const block = client.slice(client.indexOf(`data-check="${c.id}"`))
          const list = block.slice(0, block.indexOf('</li></ol></details>') + 1)
          expect(c.evidence.length === 0 ? 'no recorded events cited' : `${c.evidence.length} recorded event${c.evidence.length === 1 ? '' : 's'} cited`, c.id).toBe(block.match(/data-testid="evidence-ids-[^"]+">([^<]*)</)?.[1])
          expect([...list.matchAll(/class="evidence__item" data-seq="(\d+)"/g)].map((m) => Number(m[1])), c.id).toEqual(c.evidence.length > 0 && !list.includes('data-missing') ? [...c.evidence] : [...list.matchAll(/class="evidence__item" data-seq="(\d+)"/g)].map((m) => Number(m[1])))
        }
      }
    })
  }

  it('the Redactor’s changes are listed by turn and kind, as many as the developer report lists', () => {
    const prepared = prepareRun(withGhost(0, { seizureThreshold: 2 }))
    const client = decode(renderToStaticMarkup(<RunReport run={prepared} audience="client" />))
    const developer = decode(renderToStaticMarkup(<RunReport run={prepared} />))
    const count = (html: string, kind: string) => (html.match(new RegExp(`ghost-item ghost-item--${kind}`, 'g')) ?? []).length
    expect(count(client, 'applied')).toBe(count(developer, 'applied'))
    expect(count(client, 'applied')).toBeGreaterThan(0)
    expect(client).toMatch(/Turn \d+<\/span> The Redactor (moved an item to a different shelf|rewrote the label on a record|shifted the corridor|took an item out of the agent’s hands)/)
  })

  it('the developer report is unchanged: the full diagnostics are still there', () => {
    const developer = decode(renderToStaticMarkup(<RunReport run={prepareRun(success)} />))
    expect(developer).toContain('engine only')
    expect(developer).toContain('id="results-replay"')
    expect(developer).toContain('Show in replay')
  })

  it('the results page uses the client report and says what the assessment covers', () => {
    const html = page('#/results', new FakeStore(), completed())
    expect(html).toContain('data-testid="assessment-note"')
    expect(html).toMatch(/built-in reference agent on this one seeded run of The Null Archive/)
    expect(html).toMatch(/not a\s+ranking of different agents/)
    expect(html).not.toMatch(DEVELOPER_ONLY)
    expect(html).not.toMatch(INTERNAL_IDS)
    expect(page('#/dev/results', null)).not.toContain('data-testid="assessment-note"')
  })
})

describe('the map key on the recording', () => {
  const html = at(replayOf(success), 40)
  function at(replay: Replay, turn: number) {
    return decode(renderToStaticMarkup(<RecordingPlayer replay={replay} look={{ colour: 'brass', symbol: 'triangle' }} initialTurn={turn} autoplay={false} />))
  }
  it('explains the courier, every kind of terrain and object the agent’s map draws, and seen, earlier and unseen tiles', () => {
    expect(html).toContain('data-testid="recording-legend"')
    for (const label of ['The agent, as the hooded courier', 'Floor', 'Wall', 'Shelf', 'Desk or cabinet', 'Doorway', 'Exit (E)', 'Index Terminal (T)', 'Card Catalogue (C)', 'Registry Ledger (L)', 'Lost Property (P)', 'Vault door, locked (D) / open (d)', 'A record on a shelf', 'A clearance tag on a shelf', 'Seen earlier, not now', 'Never seen by the agent']) expect(html, label).toContain(label)
    for (const kind of ['floor', 'wall', 'shelf', 'furniture', 'door', 'exit']) expect(html, kind).toMatch(new RegExp(`recording-legend[\\s\\S]*class="tile tile--${kind}"`))
  })
  it('says nothing about the run: the same key on every turn and for every run, and it names nothing hidden', () => {
    const key = (h: string) => h.slice(h.indexOf('data-testid="recording-legend"'), h.indexOf('</details>', h.indexOf('data-testid="recording-legend"')))
    expect(key(at(replayOf(success), 1))).toBe(key(html))
    expect(key(at(replayOf(suppressedRun), 9))).toBe(key(html))
    expect(key(html)).not.toMatch(/genuine|decoy|target|tile__item--real|tile__item--decoy/)
  })
  it('is on the recording only', () => {
    expect(page('#/results', new FakeStore(), completed())).not.toContain('recording-legend')
    expect(page('#/dev/replay', null)).not.toContain('recording-legend')
  })
})

describe('who is tested, said up front', () => {
  it('the entrance says it is the built-in reference agent, with no outside AI connected', () => {
    const html = page('#/', new FakeStore())
    expect(html).toMatch(/Haunted Bench tests its built-in reference agent/)
    expect(html).toMatch(/No\s+outside AI model is connected/)
  })
  it('registration says the client is customising the built-in agent, not connecting their own model', () => {
    const html = page('#/register', new FakeStore())
    expect(html).toMatch(/built-in reference agent/)
    expect(html).toMatch(/It is not your own GPT, Claude or other AI model; none is\s+connected/)
  })
})
