import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import App from '../../App'
import { DEV_TOOLS, ENTRANCE, MISSIONS, REGISTER, hashFor, parseHash } from './route'
import type { Route } from './route'
import { fixedHashLocation, hashLocationOf, useHashRoute } from './hashLocation'
import type { HashWindow } from './hashLocation'

// ---- A fake browser history: link clicks push an entry and fire hashchange; back and forward move and fire it;
// replaceState swaps the current entry and fires nothing. (This is how browsers behave for hash-only changes.)
class FakeWindow implements HashWindow {
  private entries: string[]
  private index = 0
  private listeners = new Set<() => void>()
  constructor(start = '') {
    this.entries = [start]
  }
  get location() {
    // Setting the hash is how code navigates: like a link click, it adds an entry and fires hashchange.
    const win = this // eslint-disable-line @typescript-eslint/no-this-alias
    return {
      get hash() {
        return win.entries[win.index]!
      },
      set hash(value: string) {
        win.click(value)
      },
    }
  }
  readonly history = {
    replaceState: (_data: unknown, _unused: string, url?: string | null) => {
      this.entries[this.index] = url ?? ''
    },
  }
  addEventListener(_type: 'hashchange', listener: () => void) {
    this.listeners.add(listener)
  }
  removeEventListener(_type: 'hashchange', listener: () => void) {
    this.listeners.delete(listener)
  }
  get listenerCount() {
    return this.listeners.size
  }
  private fire() {
    for (const listener of [...this.listeners]) listener()
  }
  click(hash: string) {
    this.entries = [...this.entries.slice(0, this.index + 1), hash]
    this.index += 1
    this.fire()
  }
  back() {
    if (this.index > 0) {
      this.index -= 1
      this.fire()
    }
  }
  forward() {
    if (this.index < this.entries.length - 1) {
      this.index += 1
      this.fire()
    }
  }
  get stack() {
    return { entries: [...this.entries], index: this.index }
  }
}

describe('parsing the hash', () => {
  it('no hash, "#" and "#/" are the entrance', () => {
    for (const hash of ['', '#', '#/', '/']) expect(parseHash(hash), JSON.stringify(hash)).toEqual({ route: ENTRANCE, recognised: true })
  })
  it('the registration and missions routes', () => {
    expect(parseHash('#/register')).toEqual({ route: REGISTER, recognised: true })
    expect(parseHash('#/missions')).toEqual({ route: MISSIONS, recognised: true })
  })
  it('the three developer routes, exactly', () => {
    expect(parseHash('#/dev/map')).toEqual({ route: { kind: 'dev', tool: 'map' }, recognised: true })
    expect(parseHash('#/dev/replay')).toEqual({ route: { kind: 'dev', tool: 'replay' }, recognised: true })
    expect(parseHash('#/dev/results')).toEqual({ route: { kind: 'dev', tool: 'results' }, recognised: true })
  })
  it('anything else falls back to the entrance, and says it was not recognised', () => {
    const unknown = ['#/nowhere', '#/dev', '#/dev/', '#/dev/map/', '#/dev/MAP', '#/dev/maps', '#dev/map', '#/dev/map?x=1', '#/dev/../dev/map', '#/register/', '#/Register', '#/missions/', '#/missions?x', '#//dev/map', '#/DEV/map', '#%2Fdev%2Fmap', '#/dev/constructor', '#/dev/__proto__']
    for (const hash of unknown) expect(parseHash(hash), hash).toEqual({ route: ENTRANCE, recognised: false })
  })
  it('every route has one hash, and that hash reads back as the same route', () => {
    const routes: Route[] = [ENTRANCE, REGISTER, MISSIONS, ...DEV_TOOLS.map((tool) => ({ kind: 'dev' as const, tool }))]
    expect(routes.map(hashFor)).toEqual(['#/', '#/register', '#/missions', '#/dev/map', '#/dev/replay', '#/dev/results'])
    for (const route of routes) expect(parseHash(hashFor(route))).toEqual({ route, recognised: true })
  })
})

// ---- Rendering the app for a route (static HTML, as the other UI tests do) ----
const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const page = (hash: string) => decode(renderToStaticMarkup(<App location={fixedHashLocation(hash)} />))

describe('what each route shows', () => {
  it('the default route is the product entrance: the shell, the entrance, and the developer links in the footer', () => {
    for (const hash of ['', '#/']) {
      const html = page(hash)
      expect(html).toContain('class="shell"')
      expect(html).toContain('aria-labelledby="entrance-title"')
      expect(html).toContain('<a class="entrance__begin" href="#/register" data-testid="entrance-start">Register an agent to begin</a>')
      const footer = html.slice(html.indexOf('<footer'))
      expect(footer).toContain('<a href="#/dev/map">Map inspector</a>')
      expect(footer).toContain('<a href="#/dev/replay">Run replay</a>')
      expect(footer).toContain('<a href="#/dev/results">Run results</a>')
      expect(html).not.toContain('class="tile-grid"')
    }
  })
  it('an unknown route shows the entrance', () => {
    for (const hash of ['#/nowhere', '#/dev/maps', '#/dev/map/', '#/register/']) expect(page(hash), hash).toContain('aria-labelledby="entrance-title"')
  })
  it('#/dev/map is the map inspector, as it opened before, with the tab bar', () => {
    const html = page('#/dev/map')
    expect(html).toContain('Developer map viewer')
    expect(html).toContain('class="tile-grid"')
    expect(html).toContain('aria-label="Previous seed"')
    expect(html).toMatch(/<a href="#\/dev\/map" aria-current="page">Map inspector<\/a>/)
    expect(html).not.toContain('class="shell"')
  })
  it('#/dev/replay is the run replay page, with its forms and nothing loaded', () => {
    const html = page('#/dev/replay')
    expect(html).toContain('Run and replay')
    expect(html).toContain('Load a saved log')
    expect(html).toMatch(/<a href="#\/dev\/replay" aria-current="page">Run replay<\/a>/)
    expect(html).not.toContain('class="replay"')
  })
  it('#/dev/results is the run results page, with its forms and nothing loaded', () => {
    const html = page('#/dev/results')
    expect(html).toContain('Run and score')
    expect(html).toContain('Score a saved log')
    expect(html).toMatch(/<a href="#\/dev\/results" aria-current="page">Run results<\/a>/)
  })
  it('the developer tab bar links to all three tools and back to the entrance; only the open one is current', () => {
    for (const tool of DEV_TOOLS) {
      const html = page(`#/dev/${tool}`)
      const nav = html.slice(html.indexOf('<nav class="app-nav"'), html.indexOf('</nav>') + 6)
      expect(nav.match(/<a /g)).toHaveLength(4)
      expect(nav.match(/aria-current="page"/g)).toHaveLength(1)
      expect(nav).toContain('<a class="app-nav__exit" href="#/">Leave developer tools</a>')
    }
  })
})

// ---- Following the hash as it changes, driven by the fake history ----
const locations = new WeakMap<HashWindow, ReturnType<typeof hashLocationOf>>()
const location = (win: HashWindow) => {
  let loc = locations.get(win)
  if (!loc) locations.set(win, (loc = hashLocationOf(win)))
  return loc
}

describe('following hash changes and back/forward (fake history)', () => {
  it('hashLocationOf: reads the hash, tells subscribers about changes, stops when unsubscribed', () => {
    const win = new FakeWindow('#/dev/map')
    const loc = hashLocationOf(win)
    expect(loc.hash()).toBe('#/dev/map')
    let calls = 0
    const stop = loc.subscribe(() => (calls += 1))
    win.click('#/dev/replay')
    win.back()
    win.forward()
    expect(calls).toBe(3)
    stop()
    win.click('#/')
    expect(calls).toBe(3)
    expect(win.listenerCount).toBe(0)
  })
  it('replace tidies the address without adding a history entry or firing a change', () => {
    const win = new FakeWindow('#/bogus')
    let calls = 0
    hashLocationOf(win).subscribe(() => (calls += 1))
    hashLocationOf(win).replace(ENTRANCE)
    expect(win.stack).toEqual({ entries: ['#/'], index: 0 })
    expect(calls).toBe(0)
  })
  it('push navigates like a link: a new history entry, a change fired, and back returns to where it was', () => {
    const win = new FakeWindow('#/register')
    const loc = hashLocationOf(win)
    let calls = 0
    loc.subscribe(() => (calls += 1))
    loc.push(MISSIONS)
    expect(win.stack).toEqual({ entries: ['#/register', '#/missions'], index: 1 })
    expect(calls).toBe(1)
    win.back()
    expect(parseHash(loc.hash()).route).toEqual(REGISTER)
  })
  it('a sequence of link clicks, back and forward: the route read after each step matches the address', () => {
    const win = new FakeWindow('')
    const loc = hashLocationOf(win)
    const routeNow = () => parseHash(loc.hash()).route
    const steps: [string, () => void, Route][] = [
      ['start', () => {}, ENTRANCE],
      ['click map', () => win.click('#/dev/map'), { kind: 'dev', tool: 'map' }],
      ['click results', () => win.click('#/dev/results'), { kind: 'dev', tool: 'results' }],
      ['back', () => win.back(), { kind: 'dev', tool: 'map' }],
      ['back', () => win.back(), ENTRANCE],
      ['forward', () => win.forward(), { kind: 'dev', tool: 'map' }],
      ['click replay (drops the forward entry)', () => win.click('#/dev/replay'), { kind: 'dev', tool: 'replay' }],
      ['forward (nothing ahead)', () => win.forward(), { kind: 'dev', tool: 'replay' }],
      ['back', () => win.back(), { kind: 'dev', tool: 'map' }],
    ]
    for (const [name, step, expected] of steps) {
      step()
      expect(routeNow(), name).toEqual(expected)
    }
  })
})

// The hook, read through React's renderer after each history change. (Re-rendering on `hashchange` and the address
// tidy-up for unknown links run in effects, which need a browser: they are checked in the browser pass.)
describe('useHashRoute', () => {
  it('renders the route of the current hash, and the route of a new hash after a change', () => {
    const win = new FakeWindow('#/dev/replay')
    const render = () => renderToStaticMarkup(createElement(() => <span>{JSON.stringify(useHashRoute(location(win)))}</span>))
    expect(decode(render())).toContain('{"kind":"dev","tool":"replay"}')
    win.click('#/dev/results')
    expect(decode(render())).toContain('{"kind":"dev","tool":"results"}')
    win.back()
    expect(decode(render())).toContain('{"kind":"dev","tool":"replay"}')
    win.click('#/unknown')
    expect(decode(render())).toContain('{"kind":"entrance"}')
  })
})

// ---- The engine knows nothing of the UI, the router or React ----
describe('the engine does not import UI or routing code', () => {
  // Every engine source file's text, collected by Vite at test time (no Node file APIs needed).
  const sources = import.meta.glob<string>('/src/engine/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true })
  const files = Object.keys(sources)
  it(`scans every engine file (${files.length})`, () => {
    expect(files.length).toBeGreaterThan(50)
  })
  /** The import specifiers in `source` that reach UI, storage, routing, the app or React. */
  const forbiddenImports = (source: string): string[] =>
    [...source.matchAll(/(?:import|export)[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g)]
      .map((match) => match[1] ?? match[2] ?? match[3] ?? '')
      .filter((spec) => /(^|\/)(ui|storage|routing|shell)(\/|$)|(^|\/)App(\.tsx?)?$|^react(-dom)?(\/|$)/.test(spec))
  it('the check catches every form of forbidden import (and passes harmless ones)', () => {
    const bad = [
      "import { x } from '../ui/routing/route'",
      "import type { Route } from '../../ui/routing/route'",
      "import {\n  a,\n  b,\n} from '../storage/storage'",
      "export { hashFor } from '../ui/routing/route'",
      "const m = import('../ui/shell/ProductShell')",
      "import '../ui/replay.css'",
      "import App from '../App'",
      "import { useState } from 'react'",
      "import { createRoot } from 'react-dom/client'",
    ]
    for (const code of bad) expect(forbiddenImports(code), code).toHaveLength(1)
    expect(forbiddenImports("import { hashLog } from './eventLog'\nimport type { Route } from './routeFinder'\nimport { uiHint } from './uiHints'")).toEqual([])
  })
  it('no engine file imports from src/ui, src/storage, src/App, routing, react or react-dom', () => {
    const offenders = files.flatMap((file) => forbiddenImports(sources[file]!).map((spec) => `${file}: ${spec}`))
    expect(offenders).toEqual([])
  })
})
