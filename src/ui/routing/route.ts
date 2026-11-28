// The app's routes, read from the URL hash (for example "#/dev/map"). Plain functions: no React, no window.
//
// Hash routing needs no server support and never reloads the page: changing only the hash keeps the app running,
// and the browser's back and forward buttons move through hashes on their own.
//
// Every hash maps to a route. Anything not recognised is the product entrance, so a mistyped or out-of-date link
// always lands somewhere sensible.

export const DEV_TOOLS = ['map', 'replay', 'results'] as const
export type DevTool = (typeof DEV_TOOLS)[number]

export type Route =
  /** The client-facing product (its screens arrive in later steps). */
  | { readonly kind: 'entrance' }
  /** One of the developer tools, unchanged from before. */
  | { readonly kind: 'dev'; readonly tool: DevTool }

export const ENTRANCE: Route = Object.freeze({ kind: 'entrance' })

/** The hash that names a route. Every route has exactly one. */
export function hashFor(route: Route): string {
  return route.kind === 'dev' ? `#/dev/${route.tool}` : '#/'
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
  const dev = /^\/dev\/([a-z]+)$/.exec(path)
  const tool = dev?.[1]
  if (tool !== undefined && (DEV_TOOLS as readonly string[]).includes(tool)) return { route: { kind: 'dev', tool: tool as DevTool }, recognised: true }
  return { route: ENTRANCE, recognised: false }
}

export const DEV_TOOL_LABELS: Record<DevTool, string> = { map: 'Map inspector', replay: 'Run replay', results: 'Run results' }
