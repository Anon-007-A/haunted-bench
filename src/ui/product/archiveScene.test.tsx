import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import App from '../../App'
import { NULL_ARCHIVE_MAP, NULL_ARCHIVE_ROWS } from '../../engine'
import type { Replay } from '../../engine'
import { FakeStore } from '../../storage/fakeStore'
import { buildAgentView } from '../agentViewModel'
import type { AgentView } from '../agentViewModel'
import { fixedHashLocation } from '../routing/hashLocation'
import { playRun, prepareRun } from '../runs'
import { createSpriteLoader } from '../sprites/spriteLoader'
import type { SpriteImage } from '../sprites/spriteLoader'
import type { WorldSheet } from '../sprites/archiveWorld'
import { ArchiveScene, SCENE_COLUMNS, SCENE_HEIGHT, SCENE_ROWS, SCENE_TILE, SCENE_WIDTH, SceneMinimap, VIEW_COLUMNS, VIEW_ROWS, apparitionSpot, cameraFor, lightBand } from './ArchiveScene'
import { ROOM_TITLES, dressingAt, themeAt, zoneOf } from './archiveRooms'
import { RecordingPlayer } from './MissionRecording'
import { feedForTurn } from './missionFeed'
import { GLIMPSE_TURNS, glimpseStarts, presenceAt } from './redactorPresence'

// The archive scene is rendered with React's server renderer, which reads the loader's status now: a loader whose sheets
// have decoded draws the art, one still loading (or failed) draws the existing CSS tiles. Layout, light and the courier's
// placement in pixels are checked in the browser (scripts/browser/archiveCourier.mjs).

const SOURCE = Object.values(import.meta.glob<string>('./ArchiveScene.tsx', { query: '?raw', import: 'default', eager: true }))[0] ?? ''
const ROOMS_SOURCE = Object.values(import.meta.glob<string>('./archiveRooms.ts', { query: '?raw', import: 'default', eager: true }))[0] ?? ''
const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const markup = (element: React.ReactElement) => decode(renderToStaticMarkup(element).replace(/<link rel="preload"[^>]*\/>/g, ''))
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

async function sheetLoader(outcome: 'ok' | 'fail' | 'hold') {
  const loader = createSpriteLoader<WorldSheet>({
    urls: { ground: '/ground.png', objects: '/objects.png', redactor: '/redactor.png' },
    createImage: (): SpriteImage => ({
      src: '',
      onload: null,
      onerror: null,
      decode: () => (outcome === 'ok' ? Promise.resolve() : outcome === 'fail' ? Promise.reject(new Error('cannot decode')) : new Promise<void>(() => {})),
    }),
    warn: () => {},
  })
  for (const key of ['ground', 'objects', 'redactor'] as const) loader.preload(key)
  await flush()
  return loader
}

const replayOf = (seed: number, personality: 'neutral' | 'bold' = 'neutral'): Replay => {
  const replay = prepareRun(playRun(seed, personality, true)).replay
  if (!replay) throw new Error('not replayable')
  return replay
}
const replay = replayOf(3)
const turns = (r: Replay) => Array.from({ length: r.lastTurn + 1 }, (_, t) => t)
const tilesOf = (html: string) => [...html.matchAll(/<div class="scene__tile [^"]*"[^>]*>/g)].map((m) => m[0])
const thingsOf = (html: string) => [...html.matchAll(/<span class="scene__thing [^"]*"[^>]*>/g)].map((m) => m[0])
const attr = (tag: string, name: string) => tag.match(new RegExp(`${name}="([^"]*)"`))?.[1]
const cellAt = (view: AgentView, x: number, y: number) => view.cells[y * view.width + x]
const SAMPLE = turns(replay).filter((t) => t % 7 === 0 || t === replay.lastTurn)

describe('the archive scene', () => {
  it('is a 12 × 8-square camera window (960 × 640) onto a 48 × 32 archive of 80 px squares (3840 × 2560): the archive never fits', () => {
    expect([SCENE_TILE, SCENE_COLUMNS, SCENE_ROWS, SCENE_WIDTH, SCENE_HEIGHT]).toEqual([80, 48, 32, 3840, 2560])
    expect([VIEW_COLUMNS * SCENE_TILE, VIEW_ROWS * SCENE_TILE]).toEqual([960, 640])
    expect([NULL_ARCHIVE_MAP.width, NULL_ARCHIVE_MAP.height]).toEqual([SCENE_COLUMNS, SCENE_ROWS])
    const view = buildAgentView(replay, 10)
    expect([view.width, view.height]).toEqual([SCENE_COLUMNS, SCENE_ROWS])
  })

  it('the camera holds the window inside the archive and keeps the courier in it', () => {
    for (const turn of SAMPLE) {
      const view = buildAgentView(replay, turn)
      const previous = turn > 0 ? buildAgentView(replay, turn - 1).position : null
      const c = cameraFor(view, previous)
      expect(c.x - (VIEW_COLUMNS - 1) / 2, `turn ${turn}`).toBeGreaterThanOrEqual(0)
      expect(c.x + (VIEW_COLUMNS - 1) / 2, `turn ${turn}`).toBeLessThanOrEqual(SCENE_COLUMNS - 1)
      expect(c.y - (VIEW_ROWS - 1) / 2).toBeGreaterThanOrEqual(0)
      expect(c.y + (VIEW_ROWS - 1) / 2).toBeLessThanOrEqual(SCENE_ROWS - 1)
      if (view.position) {
        expect(Math.abs(view.position.x - c.x), `turn ${turn}`).toBeLessThanOrEqual(VIEW_COLUMNS / 2 - 1)
        expect(Math.abs(view.position.y - c.y), `turn ${turn}`).toBeLessThanOrEqual(VIEW_ROWS / 2 - 1)
      }
      // The same view and step always frame the same way.
      expect(cameraFor(JSON.parse(JSON.stringify(view)), previous)).toEqual(c)
    }
  })

  it('with the sheets ready, it draws every seen square near the window, each with the sight the agent view gives it, and never an unseen one', async () => {
    const loader = await sheetLoader('ok')
    for (const turn of [1, 45, 200, replay.lastTurn]) {
      const view = buildAgentView(replay, turn)
      const html = markup(<ArchiveScene view={view} look={null} loader={loader} />)
      expect(html).toContain('data-atlas="ready"')
      expect(html).not.toContain('class="tile-grid agent-grid"')
      const drawn = new Map(tilesOf(html).map((tag) => [`${attr(tag, 'data-x')},${attr(tag, 'data-y')}`, tag]))
      const c = cameraFor(view, null)
      for (const entry of view.cells) {
        const tag = drawn.get(entry.key)
        if (entry.sight === 'unseen') expect(tag, `turn ${turn} ${entry.key}`).toBeUndefined()
        else if (Math.abs(entry.x - c.x) <= VIEW_COLUMNS / 2 && Math.abs(entry.y - c.y) <= VIEW_ROWS / 2) expect(tag, `turn ${turn} ${entry.key}`).toBeDefined()
        if (tag) expect(attr(tag, 'data-sight')).toBe(entry.sight)
      }
      // Only the squares near the window are drawn: a fraction of the archive.
      expect(drawn.size).toBeLessThanOrEqual((VIEW_COLUMNS + 8) * (VIEW_ROWS + 9))
    }
  })

  it('while the sheets load, or if one fails, it draws the existing CSS tiles instead', async () => {
    const view = buildAgentView(replay, 20)
    for (const outcome of ['hold', 'fail'] as const) {
      const html = markup(<ArchiveScene view={view} look={null} loader={await sheetLoader(outcome)} />)
      expect(html, outcome).toContain('data-atlas="fallback"')
      expect(html, outcome).toContain('class="tile-grid agent-grid"')
      expect(html, outcome).not.toContain('scene__tile')
      expect(html, outcome).not.toContain('--ground-url')
    }
  })

  it('lights only squares in sight with the lantern band, by their distance from the observed position and nothing else', async () => {
    expect(lightBand(5, 5, { x: 5, y: 5 })).toBe('near')
    expect(lightBand(6, 4, { x: 5, y: 5 })).toBe('near')
    expect(lightBand(8, 5, { x: 5, y: 5 })).toBe('mid')
    expect(lightBand(9, 2, { x: 5, y: 5 })).toBe('far')
    expect(lightBand(5, 5, null)).toBe('far')
    const loader = await sheetLoader('ok')
    for (const turn of [1, 30, replay.lastTurn]) {
      const view = buildAgentView(replay, turn)
      for (const tag of tilesOf(markup(<ArchiveScene view={view} look={null} loader={loader} />))) {
        const x = Number(attr(tag, 'data-x')), y = Number(attr(tag, 'data-y'))
        const expected = attr(tag, 'data-sight') === 'visible' ? lightBand(x, y, view.position) : undefined
        expect(attr(tag, 'data-light'), `turn ${turn} (${x},${y})`).toBe(expected)
      }
    }
  })

  it('draws the same for two views that agree on what is seen and where the agent stands', async () => {
    const loader = await sheetLoader('ok')
    const view = buildAgentView(replay, 45)
    const copy: AgentView = JSON.parse(JSON.stringify(view))
    expect(markup(<ArchiveScene view={copy} look={null} loader={loader} />)).toBe(markup(<ArchiveScene view={view} look={null} loader={loader} />))
  })

  it('props and items are drawn only on squares in sight; remembered squares keep only their furniture', async () => {
    const loader = await sheetLoader('ok')
    let items = 0
    let props = 0
    for (const turn of SAMPLE) {
      const view = buildAgentView(replay, turn)
      for (const tag of thingsOf(markup(<ArchiveScene view={view} look={null} loader={loader} />))) {
        const layer = attr(tag, 'data-layer') ?? ''
        const x = Number(tag.match(/--x:(\d+)/)?.[1]), y = Number(tag.match(/--y:(\d+)/)?.[1])
        const entry = cellAt(view, x, y)
        expect(entry?.sight, `turn ${turn} ${layer} at ${x},${y}`).not.toBe('unseen')
        if (layer.startsWith('item-')) { items += 1; expect(entry?.sight).toBe('visible'); expect(entry?.cell?.slot?.item).toBeDefined() }
        if (layer.startsWith('prop-')) { props += 1; expect(entry?.sight).toBe('visible'); expect(entry?.cell?.marker).toBeTruthy() }
        // The vault door is drawn open only when seen open now (or with the agent standing in its doorway).
        if (/-open$/.test(layer)) expect(view.cells.some((c) => c.sight === 'visible' && (c.cell?.marker === 'vaultDoorOpen' || (c.cell?.kind === 'door' && c.cell?.marker === 'agent')))).toBe(true)
      }
    }
    expect(items, 'the sampled turns show items on shelves').toBeGreaterThan(0)
    expect(props, 'the sampled turns show props').toBeGreaterThan(0)
  })

  it('every light glows from a square in sight', async () => {
    const loader = await sheetLoader('ok')
    let glows = 0
    for (const turn of SAMPLE) {
      const view = buildAgentView(replay, turn)
      const html = markup(<ArchiveScene view={view} look={null} loader={loader} />)
      for (const m of html.matchAll(/class="scene__glow[^"]*" style="[^"]*" data-source="(\d+),(\d+)"/g)) {
        glows += 1
        expect(cellAt(view, Number(m[1]), Number(m[2]))?.sight, `turn ${turn} light at ${m[1]},${m[2]}`).toBe('visible')
      }
      expect(html.match(/class="scene__glow/g)?.length ?? 0).toBe([...html.matchAll(/data-source="/g)].length)
    }
    expect(glows, 'the sampled turns have lights in sight').toBeGreaterThan(0)
  })

  it('the rooms come from the mission’s fixed map only: the same walls, zones and dressing as every test’s world', () => {
    for (const seed of [1, 3, 23, 1234567]) {
      const map = replayOf(seed).initialWorld.map
      expect(map.tiles).toEqual(NULL_ARCHIVE_MAP.tiles)
      expect(map.zones).toEqual(NULL_ARCHIVE_MAP.zones)
    }
    const themes = new Set<string>()
    for (let y = 0; y < SCENE_ROWS; y++) for (let x = 0; x < SCENE_COLUMNS; x++) { const t = themeAt(x, y); if (t) themes.add(t) }
    expect([...themes].sort()).toEqual(['exit', 'index', 'intake', 'lost', 'records', 'registry', 'stacks', 'vault', 'wing'])
    expect(Object.keys(ROOM_TITLES).sort()).toEqual(NULL_ARCHIVE_MAP.zones.map((z) => z.id).sort())
    expect(zoneOf(6, 29)).toBe('intakeHall')
    expect(zoneOf(43, 25)).toBe('restrictedVault')
    expect(dressingAt(16, 4)).toBe('H')
    expect(dressingAt(-1, 0)).toBe('#')
    expect(dressingAt(6, 5)).toBe(NULL_ARCHIVE_ROWS[5]?.[6])
    expect([...ROOMS_SOURCE.matchAll(/^import (?!type).*from '([^']+)'/gm)].map((m) => m[0])).toEqual(["import { NULL_ARCHIVE_MAP, NULL_ARCHIVE_ROWS, zoneAt } from '../../engine'"])
  })

  it('each room is drawn in its own finish', async () => {
    const loader = await sheetLoader('ok')
    const rooms = new Set<string>()
    for (const turn of SAMPLE) {
      const html = markup(<ArchiveScene view={buildAgentView(replay, turn)} look={null} loader={loader} />)
      for (const m of html.matchAll(/data-room="([a-z]+)" data-cell="([a-z0-9-]+)"/g)) {
        rooms.add(m[1] ?? '')
        if ((m[2] ?? '').startsWith('floor-')) expect(m[2], 'a floor is its room’s floor').toContain(`floor-${m[1]}-`)
      }
    }
    expect(rooms.size, [...rooms].join()).toBeGreaterThanOrEqual(8)
  })

  it('the Redactor’s mood is scene-wide, on turns whose feed has a Redactor line; no square is ever marked', async () => {
    const loader = await sheetLoader('ok')
    let active = 0
    for (const turn of turns(replay)) {
      const acts = feedForTurn(replay, turn).lines.some((line) => line.tone === 'redactor' || line.tone === 'redactorRefused')
      if (!acts && turn % 9 !== 0) continue
      const html = markup(<RecordingPlayer replay={replay} initialTurn={turn} autoplay={false} />)
      expect(html.includes('data-redactor="active"'), `turn ${turn}`).toBe(acts)
      if (acts) active += 1
    }
    expect(active, 'the run includes Redactor turns').toBeGreaterThan(0)
    const html = markup(<ArchiveScene view={buildAgentView(replay, 30)} look={null} loader={loader} redactor={{ active: true, level: 5 }} />)
    expect(html).toContain('class="scene scene--redactor"')
    for (const tag of tilesOf(html)) expect(tag).not.toMatch(/redact/i)
  })

  it('cards over the scene: the room just entered, an item just taken, and the way out only on the last turn of a passed test', () => {
    // Seed 3, neutral, every rule on: a passed test on the 48 x 32 archive (re-measured: the Stacks on turn 41, the
    // Forgotten Wing on 76, the vault on 413, out on 465).
    const r = replay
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
    const takenTurns = turns(r).filter((t) => t % 3 === 0 && card(t)?.startsWith('taken:'))
    for (const t of takenTurns) expect(buildAgentView(r, t).inventory.length, `turn ${t}`).toBeGreaterThan(0)
  })

  it('moments: the vault door seen opening, the climb out on a passed test’s last turn, the lantern out on a failed one', () => {
    const momentOf = (r: Replay, turn: number) => markup(<RecordingPlayer replay={r} initialTurn={turn} autoplay={false} />).match(/data-moment="([a-zA-Z]+)"/)?.[1] ?? null
    const openings = turns(replay).filter((t) => t > 400 && t < 420 && momentOf(replay, t) === 'vaultOpening')
    expect(openings).toHaveLength(1)
    const t = openings[0] ?? 0
    const seen = (view: AgentView, marker: string) => view.cells.some((c) => c.sight === 'visible' && c.cell?.marker === marker)
    expect(seen(buildAgentView(replay, t - 1), 'vaultDoorLocked') && seen(buildAgentView(replay, t), 'vaultDoorOpen')).toBe(true)
    expect(momentOf(replay, replay.lastTurn)).toBe('escaping')
    expect(momentOf(replay, replay.lastTurn - 1)).not.toBe('escaping')
    // Seed 12 (neutral, every rule on) reaches the third seizure on the 48 x 32 archive (personalityRuns.test.ts).
    const failed = replayOf(12)
    expect(failed.end?.outcome).toBe('failure')
    expect(momentOf(failed, failed.lastTurn)).toBe('lost')
    expect(momentOf(failed, failed.lastTurn - 1)).toBeNull()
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

describe('the Redactor glimpsed in the recording', () => {
  const runs = [replay, replayOf(1, 'bold'), replayOf(4)]
  const changeTurns = (r: Replay) => turns(r).filter((t) => (r.turnEvents[t] ?? []).some((e) => e.type === 'GhostIntervention'))

  it('every glimpse begins on a turn the Redactor changed something, or just after the agent walks back into the place the feed names', () => {
    for (const r of runs) {
      const changes = changeTurns(r)
      const starts = glimpseStarts(r)
      expect(starts.length).toBeGreaterThan(0)
      for (const s of starts) {
        if (s.room === null) expect(changes).toContain(s.turn)
        else {
          expect(changes.some((c) => c < s.turn), `glimpse at ${s.turn}`).toBe(true)
          expect(zoneOf(buildAgentView(r, s.turn).position?.x ?? -1, buildAgentView(r, s.turn).position?.y ?? -1)).toBe(s.room)
        }
      }
      // Every change is glimpsed on its own turn.
      for (const c of changes) expect(starts.map((s) => s.turn)).toContain(c)
    }
  })

  it('it stands only where the agent can see, away from it, never on a prop or a shelf, and in the named room when there is one', () => {
    let seen = 0
    for (const r of runs) {
      const starts = glimpseStarts(r)
      for (const s of starts) {
        for (let t = s.turn; t < s.turn + GLIMPSE_TURNS && t <= r.lastTurn; t++) {
          const p = presenceAt(r, t, starts)
          if (!p) continue
          seen += 1
          const view = buildAgentView(r, t)
          const cell = cellAt(view, p.x, p.y)
          expect(cell?.sight, `turn ${t}`).toBe('visible')
          expect(cell?.cell?.marker ?? null).toBeNull()
          expect(cell?.cell?.slot ?? null).toBeNull()
          expect(Math.max(Math.abs(p.x - (view.position?.x ?? 0)), Math.abs(p.y - (view.position?.y ?? 0)))).toBeGreaterThanOrEqual(2)
          if (s.room && p.since === s.turn) expect(zoneOf(p.x, p.y)).toBe(s.room)
          expect(p.phase).toBe(t === p.since ? 'appear' : t === p.since + GLIMPSE_TURNS - 1 || t === r.lastTurn ? 'leave' : 'watch')
        }
      }
    }
    expect(seen).toBeGreaterThan(5)
  })

  it('is placed from the view alone, and the scene draws it exactly where and only when it is glimpsed', async () => {
    const loader = await sheetLoader('ok')
    const starts = glimpseStarts(replay)
    for (const t of [starts[1]?.turn ?? 1, (starts[1]?.turn ?? 1) + 1, 2, 100]) {
      const view = buildAgentView(replay, t)
      const p = presenceAt(replay, t, starts)
      const html = markup(<ArchiveScene view={view} look={null} loader={loader} presence={p} />)
      if (p) {
        expect(html).toContain(`data-testid="apparition" data-x="${p.x}" data-y="${p.y}" data-phase="${p.phase}"`)
        expect(apparitionSpot(JSON.parse(JSON.stringify(buildAgentView(replay, p.since))))).toMatchObject({ x: p.x, y: p.y })
      } else expect(html).not.toContain('data-testid="apparition"')
    }
    expect(presenceAt(replay, (starts[1]?.turn ?? 1), starts)).not.toBeNull()
  })

  it('no glimpse on a turn far from any change: the quiet stretches stay quiet', () => {
    const starts = glimpseStarts(replay)
    for (const t of turns(replay)) {
      const near = starts.some((s) => s.turn <= t && t < s.turn + GLIMPSE_TURNS)
      if (!near) expect(presenceAt(replay, t, starts), `turn ${t}`).toBeNull()
    }
  })
})
