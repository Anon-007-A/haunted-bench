// The URL hash as something React can watch. The window is passed in, so tests can use a fake browser history.
//
// Following a link to "#/..." changes only the hash: the browser does not reload the page, adds a history entry, and
// fires `hashchange`. Back and forward fire `hashchange` too. So watching that one event keeps the screen in step with
// the address bar, whichever way it changed.
import { useEffect, useSyncExternalStore } from 'react'
import { hashFor, parseHash } from './route'
import type { Route } from './route'

/** The parts of `window` the router uses. */
export interface HashWindow {
  /** Setting `hash` navigates: the browser adds a history entry and fires `hashchange`. */
  readonly location: { hash: string }
  readonly history: { replaceState(data: unknown, unused: string, url?: string | null): void }
  addEventListener(type: 'hashchange', listener: () => void): void
  removeEventListener(type: 'hashchange', listener: () => void): void
}

export interface HashLocation {
  /** Calls `onChange` whenever the hash changes; returns a function that stops it. */
  subscribe(onChange: () => void): () => void
  /** The current hash. */
  hash(): string
  /** Replaces the current address with a route's hash, without adding a history entry (used to tidy unknown links). */
  replace(route: Route): void
  /** Goes to a route as a link would: a new history entry, so "back" returns here. */
  push(route: Route): void
}

export function hashLocationOf(win: HashWindow): HashLocation {
  return {
    subscribe(onChange) {
      win.addEventListener('hashchange', onChange)
      return () => win.removeEventListener('hashchange', onChange)
    },
    hash: () => win.location.hash,
    replace(route) {
      win.history.replaceState(null, '', hashFor(route))
    },
    push(route) {
      win.location.hash = hashFor(route)
    },
  }
}

/** The browser's own location, or null where there is no window (for example when rendering in tests). */
export function browserHashLocation(): HashLocation | null {
  return typeof window === 'undefined' ? null : hashLocationOf(window)
}

/** A location that never changes, for rendering one route (tests, screenshots). Navigation requests are ignored. */
export function fixedHashLocation(hash: string): HashLocation {
  return { subscribe: () => () => {}, hash: () => hash, replace: () => {}, push: () => {} }
}

/**
 * The current route, kept up to date as the hash changes. An unknown hash shows the entrance, and the address is
 * replaced with the entrance's own ("#/") so the address bar matches the screen and "back" does not return to the
 * unknown link.
 */
export function useHashRoute(location: HashLocation): Route {
  const hash = useSyncExternalStore(location.subscribe, location.hash, location.hash)
  const parsed = parseHash(hash)
  useEffect(() => {
    if (!parsed.recognised) location.replace(parsed.route)
  }, [location, parsed.recognised, parsed.route])
  return parsed.route
}
