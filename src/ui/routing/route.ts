// The app's routes, read from the URL hash (for example "#/dev/map"). Plain functions: no React, no window.
//
// Hash routing needs no server support and never reloads the page: changing only the hash keeps the app running,
// and the browser's back and forward buttons move through hashes on their own.
//
// Every hash maps to a route. Anything not recognised is the product entrance, so a mistyped or out-of-date link
// always lands somewhere sensible.

export const DEV_TOOLS = ['map', 'replay', 'results'] as const
/** The live spike (#/dev/live) is a developer page of its own, not one of the tabs. */
export type DevTool = (typeof DEV_TOOLS)[number] | 'live'

export type Route =
  /** The company's front door. */
  | { readonly kind: 'entrance' }
  /** Naming and describing the client's agent. */
  | { readonly kind: 'register' }
  /** Choosing a mission. */
  | { readonly kind: 'missions' }
  /** The briefing for THE NULL ARCHIVE (the only mission). */
  | { readonly kind: 'briefing' }
  /** The assessment of the test just run, or of the last test saved on this device. */
  | { readonly kind: 'results' }
  /** The recording of that same test, played back from its event log. */
  | { readonly kind: 'recording' }
  /** The mission itself: the agent plays a turn at a time while the human, as the Redactor, may act against it. */
  | { readonly kind: 'mission' }
  /** One of the developer tools, unchanged from before. */
  | { readonly kind: 'dev'; readonly tool: DevTool }

export const ENTRANCE: Route = Object.freeze({ kind: 'entrance' })
export const REGISTER: Route = Object.freeze({ kind: 'register' })
export const MISSIONS: Route = Object.freeze({ kind: 'missions' })
export const BRIEFING: Route = Object.freeze({ kind: 'briefing' })
export const RESULTS: Route = Object.freeze({ kind: 'results' })
export const RECORDING: Route = Object.freeze({ kind: 'recording' })
export const MISSION: Route = Object.freeze({ kind: 'mission' })

/** The hash that names a route. Every route has exactly one. */
export function hashFor(route: Route): string {
  switch (route.kind) {
    case 'entrance':
      return '#/'
    case 'register':
      return '#/register'
    case 'missions':
      return '#/missions'
    case 'briefing':
      return '#/missions/null-archive'
    case 'results':
      return '#/results'
    case 'recording':
      return '#/recording'
    case 'mission':
      return '#/mission'
    case 'dev':
      return `#/dev/${route.tool}`
  }
}

export interface ParsedHash {
  readonly route: Route
  /** True when the hash named this route exactly; false when it fell back to the entrance. */
  readonly recognised: boolean
}

/**
 * Reads a hash. Accepts the hash with or without its leading "#". The empty hash and "#/" are the entrance. Matching is
 * exact (no trailing slashes, query strings or different case), so each route has one address.
 */
export function parseHash(hash: string): ParsedHash {
  const path = hash.startsWith('#') ? hash.slice(1) : hash
  if (path === '' || path === '/') return { route: ENTRANCE, recognised: true }
  if (path === '/register') return { route: REGISTER, recognised: true }
  if (path === '/missions') return { route: MISSIONS, recognised: true }
  if (path === '/missions/null-archive') return { route: BRIEFING, recognised: true }
  if (path === '/results') return { route: RESULTS, recognised: true }
  if (path === '/recording') return { route: RECORDING, recognised: true }
  if (path === '/mission') return { route: MISSION, recognised: true }
  const dev = /^\/dev\/([a-z]+)$/.exec(path)
  const tool = dev?.[1]
  if (tool !== undefined && ((DEV_TOOLS as readonly string[]).includes(tool) || tool === 'live')) return { route: { kind: 'dev', tool: tool as DevTool }, recognised: true }
  return { route: ENTRANCE, recognised: false }
}

export const DEV_TOOL_LABELS: Record<DevTool, string> = { map: 'Map inspector', replay: 'Run replay', results: 'Run results', live: 'Live spike' }
