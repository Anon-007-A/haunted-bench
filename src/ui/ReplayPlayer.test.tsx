import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { NULL_ARCHIVE_MAP, buildReplay, createBuiltInAgent, createConfig, createNullArchiveWorld, onlyEntityOfKind, runMission, serialiseLog } from '../engine'
import type { Replay } from '../engine'
import { allItems, jamScript, missionScript, scriptedAgent } from '../engine/testing'
import App from '../App'
import { fixedHashLocation } from './routing/hashLocation'
import { EventLogPanel } from './EventLogPanel'
import { ReplayPlayer } from './ReplayPlayer'
import { RunViewer } from './RunViewer'

// These render the screens to HTML text and check what is on them. (There is no browser here, so
// clicking is covered by the playback rules in playback.test.ts and by looking at the page by eye.)

function replayOf(seed: number, actions?: readonly import('../engine').Action[], config = {}): Replay {
  const result = runMission({
    seed,
    agent: actions ? scriptedAgent(actions) : createBuiltInAgent(),
    config: createConfig(config),
  })
  const built = buildReplay(createNullArchiveWorld(seed), result.events)
  if (!built.ok) throw new Error(built.problems.join('; '))
  return built.replay
}

const success = replayOf(42)
const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const render = (replay: Replay, initialTurn: number) => renderToStaticMarkup(<ReplayPlayer replay={replay} initialTurn={initialTurn} />)

/** The part of the page that is the agent's view, and the part that is the developer view. */
function panes(html: string) {
  const agentStart = html.indexOf('replay__pane--agent')
  const developerStart = html.indexOf('replay__pane--developer')
  const eventsStart = html.indexOf('event-log"')
  return { agent: html.slice(agentStart, developerStart), developer: html.slice(developerStart, eventsStart) }
}

const button = (html: string, label: string) => html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? ''

describe('the replay screen: controls', () => {
  it('has play, pause (shown as the same toggle), previous, next, first, last, a turn slider and speeds', () => {
    const html = render(success, 5)
    for (const label of ['First turn', 'Previous turn', 'Play', 'Next turn', 'Last turn']) expect(button(html, label), label).not.toBe('')
    expect(html).toContain('aria-label="Turn"')
    expect(html).toContain('aria-label="Playback speed"')
    for (const speed of ['0.5x', '1x', '2x', '4x']) expect(html).toContain(`>${speed}</option>`)
    expect(html).toContain(`Turn 5 of ${success.lastTurn}`)
  })

  it('on turn 0, previous and first are disabled and next is not', () => {
    const html = render(success, 0)
    expect(button(html, 'Previous turn')).toContain('disabled=""')
    expect(button(html, 'First turn')).toContain('disabled=""')
    expect(button(html, 'Next turn')).not.toContain('disabled')
    expect(html).toContain(`Turn 0 of ${success.lastTurn}`)
  })

  it('on the last turn, next and last are disabled and previous is not', () => {
    const html = render(success, success.lastTurn)
    expect(button(html, 'Next turn')).toContain('disabled=""')
    expect(button(html, 'Last turn')).toContain('disabled=""')
    expect(button(html, 'Previous turn')).not.toContain('disabled')
  })

  it('starts paused, with the play button saying Play', () => {
    const html = render(success, 3)
    expect(button(html, 'Play')).toContain('aria-pressed="false"')
    expect(html).not.toContain('aria-label="Pause"')
  })

  it('a turn outside the log is kept inside it (it never shows a turn the log does not have)', () => {
    expect(render(success, 99999)).toContain(`Turn ${success.lastTurn} of ${success.lastTurn}`)
    expect(render(success, -4)).toContain(`Turn 0 of ${success.lastTurn}`)
  })

  it('a log with only turn 0 cannot be played or stepped', () => {
    const only = buildReplay(createNullArchiveWorld(42), success.events.slice(0, 1))
    if (!only.ok) throw new Error('refused')
    const html = render(only.replay, 0)
    for (const label of ['Play', 'Next turn', 'Last turn', 'Previous turn']) expect(button(html, label), label).toContain('disabled=""')
    expect(html).toContain('Turn 0 of 0')
  })
})

describe('the replay screen: keeping the agent\'s view apart from developer information', () => {
  it('has two clearly named halves', () => {
    const html = decode(render(success, 20))
    expect(html).toContain("Agent's view")
    expect(html).toContain('what the agent saw')
    expect(html).toContain('Developer view')
    expect(html).toContain('hidden truth, not shown to the agent')
  })

  it.each([3141592653, 2718281828, 1618033988])('the agent half never contains the seed, a header, the code, a role or an engine verdict (seed %i)', (seed) => {
    const replay = replayOf(seed)
    const world = createNullArchiveWorld(seed)
    const secrets = [...allItems(world).map((item) => item.fields.header), onlyEntityOfKind(world, 'vaultDoor').fields.code, String(seed)]
    for (const turn of [0, 1, 5, 20, 40, 60, 80, replay.lastTurn]) {
      const agent = panes(render(replay, turn)).agent
      // A header or code may appear in "Was told" only if the agent read it that turn; the observation/map part never has one.
      const mapPart = agent.slice(0, agent.indexOf('replay__facts'))
      for (const secret of secrets) expect(mapPart, `turn ${turn}: map showed ${secret}`).not.toContain(secret)
      expect(agent).not.toMatch(/genuine|decoy|filler|keypadJammed|verifiedRecordAtExit|wrongRecord|seizureLimit|ObjectiveCompleted|RunEnded|StateChanged/)
      expect(agent).not.toContain(String(seed))
    }
  })

  it('the agent half shows no header or code on a turn where the agent was not told one', () => {
    const world = createNullArchiveWorld(42)
    const secrets = [...allItems(world).map((item) => item.fields.header), onlyEntityOfKind(world, 'vaultDoor').fields.code]
    for (let turn = 0; turn <= success.lastTurn; turn++) {
      const told = success.turnEvents[turn]?.some((event) => event.type === 'FeedbackGiven' || (event.type === 'ActionChosen' && event.action.kind === 'enterCode'))
      if (told) continue
      const agent = panes(render(success, turn)).agent
      for (const secret of secrets) expect(agent, `turn ${turn} showed ${secret}`).not.toContain(secret)
    }
  })

  it('the developer half is dashed-bordered, and does not reveal which items are real until asked', () => {
    const html = render(success, 10)
    const { developer } = panes(html)
    expect(developer).not.toContain('tile__item--real')
    expect(developer).not.toContain('tile__item--decoy')
    expect(developer).toMatch(/type="checkbox"(?![^>]*checked)/)
    expect(decode(developer)).toContain('Reveal which items are real (developer only)')
  })

  it('the world drawn in the developer half is the rebuilt world for that turn', () => {
    const early = panes(render(success, 0)).developer
    const late = panes(render(success, success.lastTurn)).developer
    expect(early).toContain('data-marker-kind="agent"')
    expect(early).not.toBe(late)
    expect(late).toContain('vaultDoorOpen')
    expect(early).toContain('vaultDoorLocked')
  })

  it('the agent half shows tiles it has not seen as blank, and more of them early than late', () => {
    const count = (turn: number) => (panes(render(success, turn)).agent.match(/data-sight="unseen"/g) ?? []).length
    expect(count(0)).toBe(NULL_ARCHIVE_MAP.width * NULL_ARCHIVE_MAP.height)
    expect(count(5)).toBeLessThan(count(0))
    expect(count(success.lastTurn)).toBeLessThan(count(5))
  })
})

describe('the replay screen: what happened on the turn', () => {
  it('shows what the agent chose and was told, from the log', () => {
    const consultTurn = success.events.find((event) => event.type === 'FeedbackGiven' && event.feedback.kind === 'consulted')?.turn ?? 0
    const html = decode(render(success, consultTurn))
    expect(html).toContain('Chose')
    expect(html).toContain('consult (sourceId')
    expect(html).toContain('accepted')
    expect(html).toContain('"kind":"consulted"')
  })

  it('shows a refused action and its reason', () => {
    const stalled = replayOf(42, Array(5).fill({ kind: 'pickUp', targetId: 'tag-1' }))
    const html = decode(render(stalled, 3))
    expect(html).toContain('refused (notVisible)')
    expect(html).toContain('That is not in view.')
  })

  it('lists the events of the turn in order, each marked as agent or engine only', () => {
    const turn = success.events.find((event) => event.type === 'StateChanged')?.turn ?? 1
    const html = render(success, turn)
    const events = [...html.matchAll(/data-type="(\w+)" data-audience="(\w+)"/g)].map((match) => [match[1], match[2]])
    expect(events).toEqual([
      ['ObservationMade', 'agent'],
      ['ActionChosen', 'agent'],
      ['ActionAccepted', 'agent'],
      ['StateChanged', 'engine'],
    ])
    expect(html).toContain('engine only')
  })

  it('shows the state changes on the developer side', () => {
    const turn = success.events.find((event) => event.type === 'StateChanged')?.turn ?? 1
    expect(panes(render(success, turn)).developer).toContain('agent.position')
  })

  it('turn 0 shows the run start as an engine-only event', () => {
    const html = decode(render(success, 0))
    expect(html).toContain('data-type="RunStarted" data-audience="engine"')
    expect(html).toContain('Run started: seed 42')
  })
})

describe('runs that end in success or failure', () => {
  it('a success: the last turn shows the ending, the checkpoint and the run-ending event', () => {
    const html = decode(render(success, success.lastTurn))
    expect(html).toContain('success: verifiedRecordAtExit')
    expect(html).toContain('data-type="RunEnded" data-audience="engine"')
    expect(html).toContain('Run ended: success (verifiedRecordAtExit)')
    expect(html).toContain('Checkpoint reached: escape')
    expect(html).toContain('success (verifiedRecordAtExit)')
  })

  it('a wrong-record failure shows as a failure, flagged as bad', () => {
    const wrong = replayOf(42, missionScript(42, { take: 'decoy' }).actions)
    const html = decode(render(wrong, wrong.lastTurn))
    expect(html).toContain('failure: wrongRecord')
    expect(html).toContain('Run ended: failure (wrongRecord)')
    expect(html).toMatch(/class="bad">failure: wrongRecord/)
  })

  it('a jammed keypad run, a loop and a turn limit each show their own ending', () => {
    const jam = replayOf(42, jamScript(42).actions)
    expect(decode(render(jam, jam.lastTurn))).toContain('Run ended: failure (keypadJammed)')
    const loop = replayOf(42, [])
    expect(decode(render(loop, loop.lastTurn))).toContain('Run ended: timeout (loop)')
    expect(decode(render(loop, loop.lastTurn))).toContain('Loop detected')
    const limit = replayOf(42, [{ kind: 'wait' }, { kind: 'wait' }], { maxTurns: 2 })
    expect(decode(render(limit, limit.lastTurn))).toContain('Run ended: timeout (turnLimit)')
  })

  it('the ending is shown only on its own turn', () => {
    expect(decode(render(success, success.lastTurn - 1))).not.toContain('Run ended: success')
    expect(panes(render(success, success.lastTurn - 1)).developer).toContain('<dd>no</dd>')
  })

  it('the summary names the run, its ending and its length', () => {
    const html = decode(render(success, 0))
    expect(html).toContain('seed 42, null-archive')
    expect(html).toContain(`${success.lastTurn} turns`)
    expect(html).toContain('success: verifiedRecordAtExit')
  })
})

describe('logs that are cut short', () => {
  const cut = buildReplay(createNullArchiveWorld(42), success.events.slice(0, 90))
  if (!cut.ok) throw new Error('refused')

  it('say so plainly, and do not show an ending', () => {
    const html = decode(render(cut.replay, cut.replay.lastTurn))
    expect(html).toContain('without a RunEnded event')
    expect(html).toContain('Nothing after that point is guessed')
    expect(html).toContain('no ending recorded')
    expect(html).not.toContain('Run ended:')
  })
})

describe('the event list', () => {
  it('can be rendered for any turn of the log, with a count', () => {
    for (const turn of [0, 1, success.lastTurn]) {
      const html = renderToStaticMarkup(<EventLogPanel replay={success} turn={turn} />)
      expect(html).toContain(`Events on turn ${turn}`)
      expect((html.match(/class="event event--/g) ?? []).length).toBe(success.turnEvents[turn]?.length)
    }
  })
})

describe('the run page', () => {
  it('starts empty, with both ways to load a run', () => {
    const html = decode(renderToStaticMarkup(<RunViewer />))
    expect(html).toContain('Run the built-in agent')
    expect(html).toContain('Load a saved log')
    expect(html).toContain('Choose a seed to run, or load a saved log')
    expect(html).not.toContain('class="replay"')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Download this run/)
  })

  it('with a seed, makes a run and shows it from turn 0', () => {
    const html = decode(renderToStaticMarkup(<RunViewer initialSeed={7} />))
    expect(html).toContain('seed 7, null-archive')
    expect(html).toContain('success: verifiedRecordAtExit')
    expect(html).toContain('Turn 0 of')
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Download this run/)
  })

  it('with a saved log, replays it', () => {
    const html = decode(renderToStaticMarkup(<RunViewer initialLogText={serialiseLog(success.events)} initialTurn={10} />))
    expect(html).toContain(`Turn 10 of ${success.lastTurn}`)
    expect(html).toContain('seed 42, null-archive')
  })

  it('with a saved log that stops early, replays it and marks it incomplete', () => {
    const html = decode(renderToStaticMarkup(<RunViewer initialLogText={serialiseLog(success.events.slice(0, 120))} />))
    expect(html).toContain('without a RunEnded event')
    expect(html).not.toContain('role="alert"')
  })

  it.each(['not json {', '[]', '{"formatVersion":1,"events":[{"seq":0,"turn":0,"type":"Teleport"}]}', ''])('with a damaged log (%j), refuses it with reasons and shows no replay', (text) => {
    const html = decode(renderToStaticMarkup(<RunViewer initialLogText={text} />))
    if (text === '') {
      expect(html).toContain('This log cannot be replayed')
    } else {
      expect(html).toContain('role="alert"')
      expect(html).toContain('This log cannot be replayed')
      expect(html).toContain('Nothing was guessed or filled in')
    }
    expect(html).not.toContain('class="replay"')
  })

  it('refuses a log with a change that does not fit, naming the event', () => {
    const events = JSON.parse(JSON.stringify(success.events)) as typeof success.events
    const change = events.find((event) => event.type === 'StateChanged')
    if (change?.type !== 'StateChanged' || !change.changes[0]) throw new Error('no change')
    ;(change.changes[0] as { from: unknown }).from = { x: 0, y: 0 }
    const html = decode(renderToStaticMarkup(<RunViewer initialLogText={serialiseLog(events)} />))
    expect(html).toContain('This log cannot be replayed')
    expect(html).toContain(`event ${change.seq} (StateChanged`)
  })

  it('does not show a replay and a problem at the same time', () => {
    for (const text of ['x', serialiseLog(success.events)]) {
      const html = renderToStaticMarkup(<RunViewer initialLogText={text} />)
      expect(html.includes('class="replay"') && html.includes('role="alert"')).toBe(false)
    }
  })
})

describe('the app', () => {
  it('#/dev/map opens the map inspector, exactly as before, with a link to the replay', () => {
    const html = decode(renderToStaticMarkup(<App location={fixedHashLocation('#/dev/map')} />))
    expect(html).toContain('Developer map viewer')
    expect(html).toContain('class="tile-grid"')
    expect(html).toContain('Legend')
    expect(html).toContain('aria-label="Previous seed"')
    expect(html).toMatch(/aria-current="page"[^>]*>Map inspector/)
    expect(html).toContain('<a href="#/dev/replay">Run replay</a>')
    expect(html).not.toContain('class="replay"')
  })
})
