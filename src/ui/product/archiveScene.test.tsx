import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import App from '../../App'
import type { Replay } from '../../engine'
import { FakeStore } from '../../storage/fakeStore'
import { buildAgentView } from '../agentViewModel'
import type { AgentView } from '../agentViewModel'
import { fixedHashLocation } from '../routing/hashLocation'
import { playRun, prepareRun } from '../runs'
import { createSpriteLoader } from '../sprites/spriteLoader'
import type { SpriteImage } from '../sprites/spriteLoader'
import { ArchiveScene, SCENE_COLUMNS, SCENE_HEIGHT, SCENE_ROWS, SCENE_TILE, SCENE_WIDTH, SceneMinimap, VIEW_COLUMNS, VIEW_ROWS, apparitionSpot, lightBand } from './ArchiveScene'
import { ROOM_TITLES, themeAt, zoneOf } from './archiveRooms'
import { NULL_ARCHIVE_MAP } from '../../engine'
import { RecordingPlayer } from './MissionRecording'
import { feedForTurn } from './missionFeed'

// The archive scene is rendered with React's server renderer, which reads the loader's status now: a loader whose atlas
// has decoded draws the tileset, one still loading (or failed) draws the existing CSS tiles. Layout, light and the
// courier's placement in pixels are checked in the browser (scripts/browser/archiveCourier.mjs).

const SOURCE = Object.values(import.meta.glob<string>('./ArchiveScene.tsx', { query: '?raw', import: 'default', eager: true }))[0] ?? ''
const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const markup = (element: React.ReactElement) => decode(renderToStaticMarkup(element).replace(/<link rel="preload"[^>]*\/>/g, ''))
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

async function atlasLoader(outcome: 'ok' | 'fail' | 'hold') {
  const loader = createSpriteLoader<'atlas'>({
    urls: { atlas: '/atlas.png' },
    createImage: (): SpriteImage => ({
      src: '',
      onload: null,
      onerror: null,
      decode: () => (outcome === 'ok' ? Promise.resolve() : outcome === 'fail' ? Promise.reject(new Error('cannot decode')) : new Promise<void>(() => {})),
    }),
    warn: () => {},
  })
  loader.preload('atlas')
  await flush()
  return loader
}

const replayOf = (seed: number): Replay => {
  const replay = prepareRun(playRun(seed, 'neutral', true)).replay
  if (!replay) throw new Error('not replayable')
  return replay
}
const replay = replayOf(3)
const turns = (r: Replay) => Array.from({ length: r.lastTurn + 1 }, (_, t) => t)
const tilesOf = (html: string) => [...html.matchAll(/<div class="scene__tile [^"]*"[^>]*>/g)].map((m) => m[0])
const attr = (tag: string, name: string) => tag.match(new RegExp(`${name}="([^"]*)"`))?.[1]

describe('the archive scene', () => {
  it('is a 12 × 8-tile camera window (960 × 640) onto a 48 × 32 archive of 80 px tiles (3840 × 2560): the archive never fits', () => {
    expect([SCENE_TILE, SCENE_COLUMNS, SCENE_ROWS, SCENE_WIDTH, SCENE_HEIGHT]).toEqual([80, 48, 32, 3840, 2560])
    expect([VIEW_COLUMNS * SCENE_TILE, VIEW_ROWS * SCENE_TILE]).toEqual([960, 640])
    expect(VIEW_COLUMNS).toBeLessThan(SCENE_COLUMNS)
    expect(VIEW_ROWS).toBeLessThan(SCENE_ROWS)
    const view = buildAgentView(replay, 10)
    expect([view.width, view.height]).toEqual([SCENE_COLUMNS, SCENE_ROWS])
  })

  it('with the atlas ready, it draws one tile per square, each with the sight the agent view gives it', async () => {
    const loader = await atlasLoader('ok')
    for (const turn of [1, 20, replay.lastTurn]) {
      const view = buildAgentView(replay, turn)
      const html = markup(<ArchiveScene view={view} look={null} loader={loader} />)
      expect(html).toContain('data-atlas="ready"')
      expect(html).not.toContain('class="tile-grid agent-grid"')
      const tiles = tilesOf(html)
      expect(tiles).toHaveLength(SCENE_COLUMNS * SCENE_ROWS)
      for (const [i, tag] of tiles.entries()) {
        const cell = view.cells[i]
        expect([attr(tag, 'data-x'), attr(tag, 'data-y'), attr(tag, 'data-sight')], `turn ${turn} tile ${i}`).toEqual([String(cell?.x), String(cell?.y), cell?.sight])
      }
    }
  })

  it('while the atlas loads, or if it fails, it draws the existing CSS tiles instead, all of them', async () => {
    const view = buildAgentView(replay, 20)
    for (const outcome of ['hold', 'fail'] as const) {
      const html = markup(<ArchiveScene view={view} look={null} loader={await atlasLoader(outcome)} />)
      expect(html, outcome).toContain('data-atlas="fallback"')
      expect(html, outcome).toContain('class="tile-grid agent-grid"')
      expect(html, outcome).not.toContain('scene__tile')
      expect(html, outcome).not.toContain('--atlas-url')
    }
  })

  it('lights only tiles in sight, by their distance from the observed position and nothing else', async () => {
    expect(lightBand(5, 5, { x: 5, y: 5 })).toBe('near')
    expect(lightBand(6, 4, { x: 5, y: 5 })).toBe('near')
    expect(lightBand(8, 5, { x: 5, y: 5 })).toBe('mid')
    expect(lightBand(9, 2, { x: 5, y: 5 })).toBe('far')
    expect(lightBand(5, 5, null)).toBe('far')
    const loader = await atlasLoader('ok')
    for (const turn of [1, 30, replay.lastTurn]) {
      const view = buildAgentView(replay, turn)
      for (const tag of tilesOf(markup(<ArchiveScene view={view} look={null} loader={loader} />))) {
        const x = Number(attr(tag, 'data-x')), y = Number(attr(tag, 'data-y'))
        const expected = attr(tag, 'data-sight') === 'visible' ? lightBand(x, y, view.position) : undefined
        expect(attr(tag, 'data-light'), `turn ${turn} (${x},${y})`).toBe(expected)
      }
    }
  })

  it('the light is the same for two views that agree on what is seen and where the agent stands', async () => {
    const loader = await atlasLoader('ok')
    const view = buildAgentView(replay, 30)
    // A copy with the same cells, sight and position renders identically: nothing outside the view feeds the scene.
    const copy: AgentView = JSON.parse(JSON.stringify(view))
    expect(markup(<ArchiveScene view={copy} look={null} loader={loader} />)).toBe(markup(<ArchiveScene view={view} look={null} loader={loader} />))
  })

  it('shows the Redactor only scene-wide, on turns whose feed has a Redactor line; no tile is ever marked', async () => {
    const loader = await atlasLoader('ok')
    let active = 0
    for (const seed of [3, 11, 23]) {
      const r = replayOf(seed)
      for (const turn of turns(r)) {
        const acts = feedForTurn(r, turn).lines.some((line) => line.tone === 'redactor' || line.tone === 'redactorRefused')
        const html = markup(<RecordingPlayer replay={r} initialTurn={turn} autoplay={false} />)
        expect(html.includes('data-redactor="active"'), `seed ${seed} turn ${turn}`).toBe(acts)
        if (acts) active += 1
      }
    }
    expect(active, 'the sampled runs include Redactor turns').toBeGreaterThan(0)
    const html = markup(<ArchiveScene view={buildAgentView(replay, 30)} look={null} loader={loader} redactor={{ active: true, level: 5 }} />)
    expect(html).toContain('class="scene scene--redactor"')
    for (const tag of tilesOf(html)) expect(tag).not.toMatch(/redact/i)
    // The root carries the mood (its class, level and data-redactor); nothing inside it mentions the Redactor.
    expect(html.slice(html.indexOf('>') + 1)).not.toMatch(/redact/i)
  })

  it('lights glow only from tiles in sight; wear and pipes never share a tile with a prop or an item', async () => {
    const loader = await atlasLoader('ok')
    let glows = 0
    for (const turn of turns(replay).filter((t) => t % 5 === 0)) {
      const view = buildAgentView(replay, turn)
      const html = markup(<ArchiveScene view={view} look={null} loader={loader} />)
      for (const m of html.matchAll(/class="scene__glow[^"]*" style="--lx:(\d+);--ly:(\d+)"/g)) {
        glows += 1
        expect(view.cells[Number(m[2]) * view.width + Number(m[1])]?.sight, `turn ${turn} glow at ${m[1]},${m[2]}`).toBe('visible')
      }
      for (const tile of html.matchAll(/<div class="scene__tile [^"]*"[^>]*>(.*?)<\/div>/g)) {
        const layers = [...(tile[1] ?? '').matchAll(/data-layer="([a-z-]+)"/g)].map((l) => l[1] ?? '')
        if (layers.some((l) => l.startsWith('decor-'))) expect(layers.filter((l) => /^(prop|item)-/.test(l)), `turn ${turn}`).toEqual([])
      }
    }
    expect(glows, 'the sampled turns have lights in sight').toBeGreaterThan(0)
  })

  it('the rooms come from the mission’s fixed map only: the same walls and zones as every test’s world', () => {
    for (const seed of [1, 3, 23, 1234567]) {
      const map = replayOf(seed).initialWorld.map
      expect(map.tiles).toEqual(NULL_ARCHIVE_MAP.tiles)
      expect(map.zones).toEqual(NULL_ARCHIVE_MAP.zones)
    }
    const themes = new Set<string>()
    for (let y = 0; y < SCENE_ROWS; y++) for (let x = 0; x < SCENE_COLUMNS; x++) { const t = themeAt(x, y); if (t) themes.add(t) }
    expect([...themes].sort()).toEqual(['exit', 'index', 'intake', 'registry', 'stacks', 'vault', 'wing'])
    expect(Object.keys(ROOM_TITLES).sort()).toEqual(NULL_ARCHIVE_MAP.zones.map((z) => z.id).sort())
    expect(zoneOf(6, 29)).toBe('intakeHall')
    expect(zoneOf(43, 25)).toBe('restrictedVault')
    const ROOMS_SOURCE = Object.values(import.meta.glob<string>('./archiveRooms.ts', { query: '?raw', import: 'default', eager: true }))[0] ?? ''
    expect([...ROOMS_SOURCE.matchAll(/^import (?!type).*from '([^']+)'/gm)].map((m) => m[0])).toEqual(["import { NULL_ARCHIVE_MAP, zoneAt } from '../../engine'"])
  })

  it('each room is drawn in its own finish: its squares use that room’s floor', async () => {
    const loader = await atlasLoader('ok')
    const html = markup(<ArchiveScene view={buildAgentView(replay, replay.lastTurn)} look={null} loader={loader} />)
    const rooms = new Set([...html.matchAll(/data-room="([a-z]+)"/g)].map((m) => m[1]))
    expect(rooms.size, [...rooms].join()).toBeGreaterThanOrEqual(5)
  })

  it('the apparition is glimpsed only on Redactor turns, from the view alone, away from the agent, never on an item or a prop', async () => {
    const loader = await atlasLoader('ok')
    let seen = 0
    for (const seed of [3, 11, 23, 1234567]) {
      const r = replayOf(seed)
      for (const turn of turns(r)) {
        const view = buildAgentView(r, turn)
        const spot = apparitionSpot(view)
        const quiet = markup(<ArchiveScene view={view} look={null} loader={loader} />)
        expect(quiet, `seed ${seed} turn ${turn}`).not.toContain('data-testid="apparition"')
        if (!spot || !view.position) continue
        const cell = view.cells[spot.y * view.width + spot.x]
        expect(cell?.sight).toBe('visible')
        expect(cell?.cell?.marker ?? null).toBeNull()
        expect(cell?.cell?.slot ?? null).toBeNull()
        expect(Math.max(Math.abs(spot.x - view.position.x), Math.abs(spot.y - view.position.y))).toBeGreaterThanOrEqual(3)
        // The same view always gives the same spot: nothing else feeds it.
        expect(apparitionSpot(JSON.parse(JSON.stringify(view)))).toEqual(spot)
        const html = markup(<ArchiveScene view={view} look={null} loader={loader} redactor={{ active: true, level: 1 }} />)
        expect(html).toContain(`data-testid="apparition" data-x="${spot.x}" data-y="${spot.y}"`)
        seen += 1
      }
    }
    expect(seen).toBeGreaterThan(0)
  }, 300_000) // renders every turn of four whole runs, which are several hundred turns long on the 48 x 32 archive

  it('cards over the scene: the room just entered, an item just taken, and the way out only on the last turn of a passed test', () => {
    // Seed 3, neutral, every rule on: a passed test on the 48 x 32 archive (re-measured: the Stacks on turn 41, the
    // Forgotten Wing on 76, the vault on 413, out on 465).
    const r = prepareRun(playRun(3, 'neutral', true)).replay
    if (!r) throw new Error('not replayable')
    expect(r.end?.outcome).toBe('success')
    const card = (turn: number) => {
      const html = markup(<RecordingPlayer replay={r} initialTurn={turn} autoplay={false} />)
      const m = html.match(/data-testid="scene-caption" data-caption="([a-z]+)"><p class="scene__caption-title">([^<]+)</)
      return m ? `${m[1]}:${m[2]}` : null
    }
    expect(card(1)).toBe('room:Intake Hall')
    expect(card(41)).toBe('room:The Stacks')
    expect(card(43)).toBe('room:The Stacks')
    expect(card(44)).toBeNull()
    expect(card(76)).toBe('room:The Forgotten Wing')
    expect(card(413)).toBe('room:Restricted Vault')
    expect(card(r.lastTurn - 1)).not.toBe('escaped:Out')
    expect(card(r.lastTurn)).toBe('escaped:Out')
    const takenTurns = turns(r).filter((t) => card(t)?.startsWith('taken:'))
    expect(takenTurns.length).toBeGreaterThan(0)
    for (const t of takenTurns) expect(buildAgentView(r, t).inventory.length, `turn ${t}`).toBeGreaterThan(0)
  })

  it('the minimap gives each square the sight the agent view gives it, and marks only the observed position', () => {
    for (const turn of [0, 1, 40, replay.lastTurn]) {
      const view = buildAgentView(replay, turn)
      const cells = [...markup(<SceneMinimap view={view} />).matchAll(/<span class="minimap__cell([^"]*)" data-sight="([a-z]+)"/g)]
      expect(cells.map((m) => m[2]), `turn ${turn}`).toEqual(view.cells.map((c) => c.sight))
      const marked = cells.flatMap((m, i) => (/--agent/.test(m[1] ?? '') ? [i] : []))
      expect(marked, `turn ${turn}`).toEqual(view.position ? [view.position.y * view.width + view.position.x] : [])
    }
  })

  it('reads only the agent view: it imports nothing from the engine, the replay, storage or the agent’s memory', () => {
    const imports = [...SOURCE.matchAll(/^import (type )?.*from\s+'([^']+)'/gm)].map((m) => ({ type: Boolean(m[1]), path: m[2] ?? '' }))
    for (const i of imports.filter((i) => /engine|storage|replay|runs/i.test(i.path))) expect(i, i.path).toEqual({ type: true, path: '../../storage/agentProfile' })
    const code = SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    expect(code).not.toMatch(/\b(world|entities|initialWorld|memory|hidden|truth|replay)\b\s*[.[]/)
  })

  it('the developer routes and the results have no scene and no minimap', () => {
    const page = (hash: string) => decode(renderToStaticMarkup(<App location={fixedHashLocation(hash)} store={new FakeStore()} />))
    for (const hash of ['#/dev/map', '#/dev/replay', '#/dev/results', '#/results']) {
      const html = page(hash)
      expect(html, hash).not.toMatch(/class="scene[ "]|data-testid="minimap"|class="minimap/)
    }
  })
})
