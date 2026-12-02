import { useEffect, useState, useSyncExternalStore } from 'react'

// Motion for the game experience: one place that knows whether the client asked for reduced motion, and a typed reveal
// for dialogue that respects it. Outside a browser (tests, server rendering) there is no motion: text is shown whole.

const QUERY = '(prefers-reduced-motion: reduce)'
const media = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null)

/** True when the client asked for reduced motion, or when there is no browser to animate in. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const m = media()
      m?.addEventListener('change', notify)
      return () => m?.removeEventListener('change', notify)
    },
    () => media()?.matches ?? true,
    () => true,
  )
}

/**
 * Reveals `text` a few characters at a time. Returns how much is shown, whether it is all shown, and a way to show it
 * all at once. With reduced motion (or no browser) the whole text is shown at once.
 */
export function useTypedText(text: string, msPerChar = 24): { readonly shown: string; readonly done: boolean; readonly finish: () => void } {
  const reduced = useReducedMotion()
  const [state, setState] = useState({ text, count: reduced ? text.length : 0 })
  // A new line starts from its first character (or whole, with reduced motion).
  const current = state.text === text ? state : { text, count: reduced ? text.length : 0 }
  if (current !== state) setState(current)
  const count = reduced ? text.length : current.count
  useEffect(() => {
    if (reduced || count >= text.length) return
    const id = window.setTimeout(() => setState((s) => (s.text === text ? { text, count: Math.min(text.length, s.count + 2) } : s)), msPerChar * 2)
    return () => window.clearTimeout(id)
  }, [reduced, count, text, msPerChar])
  return { shown: text.slice(0, count), done: count >= text.length, finish: () => setState({ text, count: text.length }) }
}
