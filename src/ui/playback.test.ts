import { describe, expect, it } from 'vitest'
import { BASE_TURN_MS, SPEEDS, canGoNext, canGoPrevious, canPlay, createPlayback, intervalMs, playbackReducer } from './playback'
import type { PlaybackAction, PlaybackState } from './playback'

const start = (lastTurn = 10) => createPlayback(lastTurn)
const run = (state: PlaybackState, ...actions: PlaybackAction[]) => actions.reduce(playbackReducer, state)

describe('starting state', () => {
  it('begins at turn 0, paused, at normal speed', () => {
    expect(start(10)).toEqual({ turn: 0, lastTurn: 10, playing: false, speed: 1 })
  })

  it.each([0, -3, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('treats a last turn of %s as a log with nothing to play', (lastTurn) => {
    expect(createPlayback(lastTurn).lastTurn).toBe(0)
  })
})

describe('stepping by hand', () => {
  it('moves one turn forward and back', () => {
    expect(run(start(), { type: 'next' }).turn).toBe(1)
    expect(run(start(), { type: 'next' }, { type: 'next' }, { type: 'previous' }).turn).toBe(1)
  })

  it('cannot go before turn 0 or past the last turn', () => {
    expect(run(start(), { type: 'previous' }).turn).toBe(0)
    expect(run(start(3), { type: 'last' }, { type: 'next' }).turn).toBe(3)
    expect(run(start(3), ...Array.from({ length: 20 }, () => ({ type: 'next' }) as const)).turn).toBe(3)
    expect(run(start(3), { type: 'last' }, ...Array.from({ length: 20 }, () => ({ type: 'previous' }) as const)).turn).toBe(0)
  })

  it('jumps to the first and last turn', () => {
    expect(run(start(), { type: 'last' }).turn).toBe(10)
    expect(run(start(), { type: 'last' }, { type: 'first' }).turn).toBe(0)
  })

  it('seeks to a turn, keeping it inside the log', () => {
    expect(run(start(), { type: 'seek', turn: 4 }).turn).toBe(4)
    expect(run(start(), { type: 'seek', turn: 4.9 }).turn).toBe(4)
    expect(run(start(), { type: 'seek', turn: -5 }).turn).toBe(0)
    expect(run(start(), { type: 'seek', turn: 500 }).turn).toBe(10)
  })

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])('ignores a seek to %s', (turn) => {
    const at5 = run(start(), { type: 'seek', turn: 5 })
    expect(run(at5, { type: 'seek', turn }).turn).toBe(5)
  })

  it('stops playback whenever the person steps, so the screen stays where they put it', () => {
    const playing = run(start(), { type: 'play' })
    for (const action of [{ type: 'next' }, { type: 'previous' }, { type: 'first' }, { type: 'last' }, { type: 'seek', turn: 3 }] as const) {
      expect(playbackReducer(playing, action).playing, action.type).toBe(false)
    }
  })

  it('never changes the length of the log', () => {
    let state = start(7)
    for (const action of [{ type: 'next' }, { type: 'play' }, { type: 'tick' }, { type: 'seek', turn: 99 }, { type: 'speed', speed: 4 }, { type: 'first' }] as PlaybackAction[]) {
      state = playbackReducer(state, action)
      expect(state.lastTurn).toBe(7)
    }
  })
})

describe('playing and pausing', () => {
  it('play starts playing and pause stops, on the same turn', () => {
    const playing = run(start(), { type: 'seek', turn: 4 }, { type: 'play' })
    expect(playing).toMatchObject({ turn: 4, playing: true })
    expect(playbackReducer(playing, { type: 'pause' })).toMatchObject({ turn: 4, playing: false })
  })

  it('toggle flips between them', () => {
    const a = run(start(), { type: 'toggle' })
    expect(a.playing).toBe(true)
    expect(playbackReducer(a, { type: 'toggle' }).playing).toBe(false)
  })

  it('each tick moves one turn forward while playing', () => {
    expect(run(start(), { type: 'play' }, { type: 'tick' }, { type: 'tick' }).turn).toBe(2)
  })

  it('ticks do nothing while paused', () => {
    const paused = run(start(), { type: 'seek', turn: 3 })
    expect(playbackReducer(paused, { type: 'tick' })).toBe(paused)
  })

  it('stops by itself on the last turn and never runs past it', () => {
    let state = run(start(3), { type: 'play' })
    const seen: [number, boolean][] = []
    for (let i = 0; i < 6; i++) {
      state = playbackReducer(state, { type: 'tick' })
      seen.push([state.turn, state.playing])
    }
    expect(seen).toEqual([[1, true], [2, true], [3, false], [3, false], [3, false], [3, false]])
  })

  it('pressing play at the end starts again from the beginning', () => {
    const atEnd = run(start(3), { type: 'last' })
    expect(playbackReducer(atEnd, { type: 'play' })).toMatchObject({ turn: 0, playing: true })
  })

  it('a log with only turn 0 cannot be played', () => {
    const none = start(0)
    expect(playbackReducer(none, { type: 'play' })).toBe(none)
    expect(playbackReducer(none, { type: 'toggle' }).playing).toBe(false)
    expect(canPlay(none)).toBe(false)
    expect(playbackReducer(none, { type: 'next' }).turn).toBe(0)
  })

  it('pausing when already paused changes nothing', () => {
    const paused = start()
    expect(playbackReducer(paused, { type: 'pause' })).toBe(paused)
  })

  it('a whole playback from start to finish visits every turn once, in order', () => {
    let state = run(start(12), { type: 'play' })
    const visited = [state.turn]
    while (state.playing) {
      state = playbackReducer(state, { type: 'tick' })
      visited.push(state.turn)
    }
    expect(visited).toEqual(Array.from({ length: 13 }, (_, i) => i))
  })
})

describe('speed', () => {
  it('offers four speeds', () => {
    expect(SPEEDS).toEqual([0.5, 1, 2, 4])
  })

  it('changes the speed and keeps everything else, including playing', () => {
    const playing = run(start(), { type: 'seek', turn: 2 }, { type: 'play' })
    expect(playbackReducer(playing, { type: 'speed', speed: 4 })).toMatchObject({ turn: 2, playing: true, speed: 4 })
  })

  it.each([0, 3, -1, 10, Number.NaN, 1.0000001])('ignores a speed of %s that is not on offer', (speed) => {
    const state = start()
    expect(playbackReducer(state, { type: 'speed', speed })).toBe(state)
  })

  it('faster speeds mean a shorter wait between turns', () => {
    expect(SPEEDS.map(intervalMs)).toEqual([1600, 800, 400, 200])
    expect(intervalMs(1)).toBe(BASE_TURN_MS)
    const times = SPEEDS.map(intervalMs)
    expect(times).toEqual([...times].sort((a, b) => b - a))
  })
})

describe('what the buttons may do', () => {
  it('previous is disabled on turn 0 and next on the last turn', () => {
    expect(canGoPrevious(start())).toBe(false)
    expect(canGoNext(start())).toBe(true)
    const end = run(start(), { type: 'last' })
    expect(canGoPrevious(end)).toBe(true)
    expect(canGoNext(end)).toBe(false)
    const middle = run(start(), { type: 'seek', turn: 5 })
    expect([canGoPrevious(middle), canGoNext(middle)]).toEqual([true, true])
  })

  it('does not change the state it was given', () => {
    const state = Object.freeze(start())
    expect(() => playbackReducer(state, { type: 'next' })).not.toThrow()
    expect(state.turn).toBe(0)
  })

  it('gives the same answer for the same state and action every time', () => {
    const state = run(start(), { type: 'seek', turn: 3 }, { type: 'play' })
    expect(playbackReducer(state, { type: 'tick' })).toEqual(playbackReducer(state, { type: 'tick' }))
  })
})
