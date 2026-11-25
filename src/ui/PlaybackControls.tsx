import type { Dispatch } from 'react'
import { SPEEDS, canGoNext, canGoPrevious, canPlay } from './playback'
import type { PlaybackAction, PlaybackState } from './playback'

interface PlaybackControlsProps {
  readonly state: PlaybackState
  readonly dispatch: Dispatch<PlaybackAction>
}

/** Play, pause, previous, next, a scrubber and the speed. All the rules live in playback.ts. */
export function PlaybackControls({ state, dispatch }: PlaybackControlsProps) {
  return (
    <div className="playback" role="group" aria-label="Replay controls">
      <button type="button" onClick={() => dispatch({ type: 'first' })} disabled={!canGoPrevious(state)} aria-label="First turn">
        |&lt;
      </button>
      <button type="button" onClick={() => dispatch({ type: 'previous' })} disabled={!canGoPrevious(state)} aria-label="Previous turn">
        &lt; Prev
      </button>
      <button type="button" onClick={() => dispatch({ type: 'toggle' })} disabled={!canPlay(state)} aria-label={state.playing ? 'Pause' : 'Play'} aria-pressed={state.playing}>
        {state.playing ? 'Pause' : 'Play'}
      </button>
      <button type="button" onClick={() => dispatch({ type: 'next' })} disabled={!canGoNext(state)} aria-label="Next turn">
        Next &gt;
      </button>
      <button type="button" onClick={() => dispatch({ type: 'last' })} disabled={!canGoNext(state)} aria-label="Last turn">
        &gt;|
      </button>

      <label className="playback__scrub">
        <span className="playback__turn" aria-live="polite">
          Turn {state.turn} of {state.lastTurn}
        </span>
        <input
          type="range"
          min={0}
          max={state.lastTurn}
          step={1}
          value={state.turn}
          onChange={(event) => dispatch({ type: 'seek', turn: Number(event.target.value) })}
          aria-label="Turn"
          disabled={state.lastTurn === 0}
        />
      </label>

      <label className="playback__speed">
        Speed
        <select value={state.speed} onChange={(event) => dispatch({ type: 'speed', speed: Number(event.target.value) })} aria-label="Playback speed">
          {SPEEDS.map((speed) => (
            <option key={speed} value={speed}>
              {speed}x
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
