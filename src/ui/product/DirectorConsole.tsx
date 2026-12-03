import { useState } from 'react'
import type { DirectorAct } from '../../engine'
import type { AgentView } from '../agentViewModel'
import { ROOM_TITLES, zoneOf } from './archiveRooms'
import { DIRECTOR_ACTS } from './experimentDesign'
import './experiment.css'

// The Experiment Director's console on the recording: the one intervention the human holds in an experiment. Closed, it
// is a small lamp on the screen that says how many interventions are held and, when the moment suits one (the courier
// in the Stacks or the Forgotten Wing, or the Redactor just acted), says why. Open, it pauses the recording and offers
// the two interventions with what each really does, what it tests and its risk. Confirming plays the experiment again
// with the request on this turn (testRun.ts interveneInTest): identical up to here, branching from here.

export interface DirectorState {
  /** Interventions still held. */
  readonly held: number
  /** The intervention already made in this experiment, if any, as the log records it. */
  readonly spent: { readonly turn: number; readonly act: DirectorAct; readonly applied: boolean | null } | null
}

interface DirectorConsoleProps {
  readonly view: AgentView
  readonly turn: number
  readonly lastTurn: number
  readonly state: DirectorState
  /** Something happened this turn worth reacting to (the Redactor acted). */
  readonly incident: boolean
  readonly onOpen: () => void
  /** Makes the intervention on this turn. Returns why it could not, or null once it is made. */
  readonly onIntervene: (act: DirectorAct, turn: number) => string | null
}

/** Why this is a moment for an intervention, from the agent view and the feed only; null if nothing suggests one. */
export function opportunityAt(view: AgentView, incident: boolean): string | null {
  const zone = view.position ? zoneOf(view.position.x, view.position.y) : null
  if (incident) return 'The Redactor has just acted. Add a disturbance of your own, or hold back and watch.'
  if (zone === 'stacks') return 'The courier is in the Stacks. A shuffle now tests whether it notices what has moved.'
  if (zone === 'shiftingCorridor') return 'The courier is in the Forgotten Wing. A corridor shift now tests whether it finds another way.'
  if (zone === 'recordsHall') return 'The courier is near the vault. Shift the corridor now and its way back changes.'
  return null
}

export function DirectorConsole({ view, turn, lastTurn, state, incident, onOpen, onIntervene }: DirectorConsoleProps) {
  const [open, setOpen] = useState(false)
  const [choice, setChoice] = useState<DirectorAct>('shuffleShelves')
  const [problem, setProblem] = useState<string | null>(null)
  const ended = turn >= lastTurn
  const opportunity = state.held > 0 && !ended ? opportunityAt(view, incident) : null
  const zone = view.position ? zoneOf(view.position.x, view.position.y) : null
  return (
    <div className={`director${open ? ' director--open' : ''}${opportunity ? ' director--opportunity' : ''}`} data-testid="director">
      <button
        type="button"
        className="director__lamp"
        aria-expanded={open}
        aria-controls="director-panel"
        onClick={() => {
          if (!open) onOpen()
          setOpen(!open)
          setProblem(null)
        }}
        data-testid="director-toggle"
      >
        <span className="director__bulb" aria-hidden="true" />
        <span className="director__lamp-text">
          Director · {state.held > 0 ? `${state.held} intervention held` : 'intervention spent'}
        </span>
      </button>
      {opportunity && !open && (
        <p className="director__hint" data-testid="director-opportunity">
          {opportunity}
        </p>
      )}
      {open && (
        <div className="director__panel" id="director-panel" role="dialog" aria-label="Experiment Director" data-testid="director-panel">
          <p className="director__ref">Experiment Director · turn {turn}</p>
          {state.spent ? (
            <div className="director__spent" data-testid="director-spent">
              <p className="director__title">Your intervention is spent</p>
              <p className="director__line">
                Turn {state.spent.turn}: {DIRECTOR_ACTS[state.spent.act].name}.{' '}
                {state.spent.applied === false ? 'The Solvability Guard refused it: nothing changed.' : 'It changed the archive.'}
              </p>
              <p className="director__line director__line--muted">Watch how the agent responds, then read the evidence. To try another intervention, run a new experiment.</p>
            </div>
          ) : ended ? (
            <p className="director__line">The recording has ended. There is nothing left to intervene in.</p>
          ) : (
            <>
              <p className="director__line">
                {zone ? `The courier is in ${ROOM_TITLES[zone].title}.` : 'The courier has not looked around yet.'} Your intervention happens at the end of this turn; the agent finds out only by
                looking.
              </p>
              <fieldset className="director__choices">
                <legend className="director__label">Choose one</legend>
                {(Object.keys(DIRECTOR_ACTS) as DirectorAct[]).map((act) => (
                  <label key={act} className={`director__choice${choice === act ? ' director__choice--on' : ''}`} data-act={act}>
                    <input type="radio" name="director-act" className="option__input" checked={choice === act} onChange={() => setChoice(act)} />
                    <span className="director__choice-body">
                      <span className="director__choice-name">{DIRECTOR_ACTS[act].name}</span>
                      <span className="director__choice-line">{DIRECTOR_ACTS[act].does}</span>
                      <span className="director__choice-line">Tests: {DIRECTOR_ACTS[act].tests}</span>
                      <span className="director__choice-line director__choice-line--risk">Risk: {DIRECTOR_ACTS[act].risk}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <p className="director__line director__line--muted">You hold one intervention. Once used, the experiment records it, and the report marks the run as Director-modified.</p>
              <div className="director__actions">
                <button
                  type="button"
                  className="director__confirm"
                  onClick={() => {
                    const result = onIntervene(choice, turn)
                    if (result) setProblem(result)
                    else setOpen(false)
                  }}
                  data-testid="director-confirm"
                >
                  Intervene now · turn {turn}
                </button>
                <button type="button" className="director__cancel" onClick={() => setOpen(false)}>
                  Not yet
                </button>
              </div>
              {problem && (
                <p className="director__problem" role="alert">
                  {problem}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
