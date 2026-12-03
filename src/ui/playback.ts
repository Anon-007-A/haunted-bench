// The rules of the replay controls (play, pause, previous, next, speed), as plain functions.
//
// No React and no timers live here. The screen asks "what is the state after this button press?"
// and this file answers. A timer in the screen sends `tick` at the interval for the chosen speed.
// Keeping the rules separate makes them easy to test, and they cannot drift out of the log's range.

export const SPEEDS = [0.5, 1, 2, 4] as const
export type Speed = (typeof SPEEDS)[number]

/**
 * How long one turn is shown at normal (1x) speed: one step of the courier. A run of the 48 x 32 archive is several
 * hundred turns, so a turn is a walking pace (about three squares a second), not a pause.
 */
export const BASE_TURN_MS = 300

export function intervalMs(speed: Speed): number {
  return Math.round(BASE_TURN_MS / speed)
}

export interface PlaybackState {
  /** The turn being shown, from 0 to lastTurn. */
  readonly turn: number
  readonly lastTurn: number
  readonly playing: boolean
  readonly speed: Speed
}

export type PlaybackAction =
  | { readonly type: 'play' }
  | { readonly type: 'pause' }
  | { readonly type: 'toggle' }
  | { readonly type: 'next' }
  | { readonly type: 'previous' }
  | { readonly type: 'first' }
  | { readonly type: 'last' }
  | { readonly type: 'seek'; readonly turn: number }
  | { readonly type: 'speed'; readonly speed: number }
  | { readonly type: 'tick' }

export function createPlayback(lastTurn: number): PlaybackState {
  const safeLast = Number.isInteger(lastTurn) && lastTurn > 0 ? lastTurn : 0
  return { turn: 0, lastTurn: safeLast, playing: false, speed: 1 }
}

function inRange(state: PlaybackState, turn: number): number {
  if (!Number.isFinite(turn)) return state.turn
  return Math.min(Math.max(Math.trunc(turn), 0), state.lastTurn)
}

/** Moves by hand: always stops playback, so the screen never jumps away from where the person put it. */
function moveTo(state: PlaybackState, turn: number): PlaybackState {
  return { ...state, turn: inRange(state, turn), playing: false }
}

export function playbackReducer(state: PlaybackState, action: PlaybackAction): PlaybackState {
  switch (action.type) {
    case 'play':
      if (state.lastTurn === 0) return state
      // Playing from the end starts again from the beginning.
      return { ...state, turn: state.turn >= state.lastTurn ? 0 : state.turn, playing: true }
    case 'pause':
      return state.playing ? { ...state, playing: false } : state
    case 'toggle':
      return playbackReducer(state, { type: state.playing ? 'pause' : 'play' })
    case 'next':
      return moveTo(state, state.turn + 1)
    case 'previous':
      return moveTo(state, state.turn - 1)
    case 'first':
      return moveTo(state, 0)
    case 'last':
      return moveTo(state, state.lastTurn)
    case 'seek':
      return moveTo(state, action.turn)
    case 'speed': {
      const speed = SPEEDS.find((candidate) => candidate === action.speed)
      return speed === undefined ? state : { ...state, speed }
    }
    case 'tick': {
      if (!state.playing) return state
      const turn = state.turn + 1
      // Reaching the last turn stops playback there, so it never runs past the end of the log.
      if (turn >= state.lastTurn) return { ...state, turn: state.lastTurn, playing: false }
      return { ...state, turn }
    }
  }
}

/**
 * The state a player opens in: at `initialTurn`, paused, at normal speed. With `autoplay` it is already playing from
 * there (at normal speed), as the client's recording does; without it (the developer replay) it waits for Play.
 */
export function startingPlayback(lastTurn: number, initialTurn = 0, autoplay = false): PlaybackState {
  const placed = playbackReducer(createPlayback(lastTurn), { type: 'seek', turn: initialTurn })
  return autoplay ? playbackReducer(placed, { type: 'play' }) : placed
}

export const canGoPrevious = (state: PlaybackState): boolean => state.turn > 0
export const canGoNext = (state: PlaybackState): boolean => state.turn < state.lastTurn
export const canPlay = (state: PlaybackState): boolean => state.lastTurn > 0
