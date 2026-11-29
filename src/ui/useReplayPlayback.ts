import { useEffect, useReducer } from 'react'
import type { Dispatch } from 'react'
import { intervalMs, playbackReducer, startingPlayback } from './playback'
import type { PlaybackAction, PlaybackState } from './playback'

/**
 * Connects the playback rules to the screen: it holds the state and, while playing, sends a `tick`
 * at the interval for the chosen speed. The timer is the only thing here that is not in playback.ts,
 * and it only asks for the next turn: it never touches the simulation.
 */
export function useReplayPlayback(lastTurn: number, initialTurn = 0, options: { readonly autoplay?: boolean } = {}): [PlaybackState, Dispatch<PlaybackAction>] {
  const [state, dispatch] = useReducer(playbackReducer, undefined, () => startingPlayback(lastTurn, initialTurn, options.autoplay ?? false))

  useEffect(() => {
    if (!state.playing) return undefined
    const timer = window.setInterval(() => dispatch({ type: 'tick' }), intervalMs(state.speed))
    return () => window.clearInterval(timer)
  }, [state.playing, state.speed])

  return [state, dispatch]
}
