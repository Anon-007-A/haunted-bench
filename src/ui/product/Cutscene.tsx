import { useEffect, useRef } from 'react'
import { CUTSCENES } from './story'
import type { CutsceneId } from './story'
import './cutscene.css'

// A short, skippable scene over the archive. Click, Esc, Space or Enter skips it; otherwise it ends by itself.
export function Cutscene({ id, reduced, onDone }: { id: CutsceneId; reduced: boolean; onDone: () => void }) {
  const script = CUTSCENES[id]
  const done = useRef(onDone)
  useEffect(() => {
    done.current = onDone
  })
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    button.current?.focus()
    const timer = window.setTimeout(() => done.current(), reduced ? Math.min(script.ms, 3000) : script.ms)
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === ' ' || event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        done.current()
      }
    }
    window.addEventListener('keydown', key, true)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('keydown', key, true)
    }
  }, [script.ms, reduced])
  const step = reduced ? 0 : Math.round((script.ms * 0.55) / script.lines.length)
  return (
    <div className={`cutscene cutscene--${id}${reduced ? ' cutscene--still' : ''}`} role="dialog" aria-modal="true" aria-label={script.kicker} data-testid="cutscene" data-scene={id}>
      <div className="cutscene__vignette" aria-hidden="true" />
      <p className="cutscene__kicker">{script.kicker}</p>
      {script.lines.map((line, i) => (
        <p key={line} className="cutscene__line" style={{ animationDelay: `${600 + i * step}ms` }}>
          {line}
        </p>
      ))}
      <button type="button" className="cutscene__skip" onClick={() => done.current()} ref={button} data-testid="cutscene-skip">
        Skip
      </button>
    </div>
  )
}
