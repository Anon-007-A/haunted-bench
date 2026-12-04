import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import liftUrl from '../../assets/sprites/hq/lift.png'
import type { AgentProfile } from '../../storage/agentProfile'
import { CourierSprite } from '../sprites/CourierSprite'
import { useReducedMotion } from './motion'
import './dispatch.css'

// The dispatch sequence (the game experience pass): a short cut scene between accepting the briefing and the live
// mission. It plays only once the mission has been prepared (a test that cannot start never shows a dispatch); it marks
// the hand-over: the operative's card is stamped, the archive lift takes it down, and the mission's title comes up out
// of the dark. Then the mission screen opens, where the client plays the Redactor.
//
// Three shots, cut by a timer: the card, the lift, the title. Skippable at any point (the button, or Escape). With
// reduced motion nothing moves: the same three shots are shown as still frames, more briefly.

const SHOTS = ['card', 'lift', 'title'] as const
type Shot = (typeof SHOTS)[number]
const DURATION: Readonly<Record<Shot, number>> = { card: 2600, lift: 2300, title: 2100 }
const STILL_DURATION = 1000

/** The experiment being dispatched, as the card shows it. */
export interface DispatchExperiment {
  readonly reference: string
  readonly conditions: string
  readonly challenges: readonly string[]
}

export function DispatchSequence({ profile, onDone, experiment = null }: { readonly profile: AgentProfile; readonly onDone: () => void; readonly experiment?: DispatchExperiment | null }) {
  const reduced = useReducedMotion()
  const [shot, setShot] = useState<Shot>('card')
  const done = useRef(false)
  const finish = useRef(onDone)
  useEffect(() => {
    finish.current = onDone
  }, [onDone])
  const end = () => {
    if (done.current) return
    done.current = true
    finish.current()
  }
  useEffect(() => {
    const index = SHOTS.indexOf(shot)
    const id = window.setTimeout(() => {
      const next = SHOTS[index + 1]
      if (next) setShot(next)
      else end()
    }, reduced ? STILL_DURATION : DURATION[shot])
    return () => window.clearTimeout(id)
  }, [shot, reduced])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') end()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const skip = useRef<HTMLButtonElement | null>(null)
  useEffect(() => skip.current?.focus({ preventScroll: true }), [])
  return (
    <div className={`dispatch dispatch--${shot}`} role="dialog" aria-modal="true" aria-label="Dispatching the operative" data-testid="dispatch" data-shot={shot} style={{ '--lift': `url("${liftUrl}")` } as CSSProperties}>
      {shot === 'card' && (
        <div className="dispatch__card">
          <p className="dispatch__ref">FILE NA-0417 · Operative</p>
          <div className="dispatch__portrait">
            <CourierSprite look={profile.look} scale={4} />
          </div>
          <p className="dispatch__name">{profile.name}</p>
          <p className="dispatch__line">Assigned to the Null Archive. Unaccompanied.</p>
          {experiment && (
            <dl className="dispatch__experiment" data-testid="dispatch-experiment">
              <dt>Experiment</dt>
              <dd>{experiment.reference}</dd>
              <dt>Conditions</dt>
              <dd>{experiment.conditions}</dd>
              <dt>Testing</dt>
              <dd>{experiment.challenges.join(' · ')}</dd>
            </dl>
          )}
          <p className="dispatch__stamp" aria-hidden="true">
            DISPATCHED
          </p>
        </div>
      )}
      {shot === 'lift' && (
        <div className="dispatch__lift">
          <span className="dispatch__shaft" aria-hidden="true">
            <span className="dispatch__courier">
              <CourierSprite look={profile.look} scale={2} />
            </span>
            <span className="dispatch__lamp" />
            <span className="dispatch__door dispatch__door--left" />
            <span className="dispatch__door dispatch__door--right" />
          </span>
          <p className="dispatch__caption">The archive lift. One button, marked DOWN.</p>
        </div>
      )}
      {shot === 'title' && (
        <div className="dispatch__title">
          <p className="dispatch__ref">FILE NA-0417</p>
          <p className="dispatch__mission">THE NULL ARCHIVE</p>
          <p className="dispatch__line">Sub-level unlisted. You have the Redactor’s console.</p>
        </div>
      )}
      <button type="button" className="dispatch__skip" onClick={end} ref={skip} data-testid="dispatch-skip">
        Skip to the archive
      </button>
    </div>
  )
}
