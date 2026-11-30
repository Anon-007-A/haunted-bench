/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest'
import type { CellKind } from '../mapModel'
import { SPRITE_SIZE, SPRITE_URLS, isSpriteScale, spriteForKind } from './spriteManifest'

// The placeholder files, as data URLs (Vite's ?inline), so their bytes can be read without Node's file APIs.
const FILES = import.meta.glob<string>('/src/assets/sprites/placeholder/*.png', { query: '?inline', import: 'default', eager: true })
// The sprite code's own sources, to check what it imports.
const SOURCES = import.meta.glob<string>(['./*.ts', './*.tsx', '!./*.test.ts', '!./*.test.tsx'], { query: '?raw', import: 'default', eager: true })

/** Width and height from a PNG's header (IHDR), checking the PNG signature first. */
function pngSize(dataUrl: string) {
  const bytes = Uint8Array.from(atob(dataUrl.split(',')[1] ?? ''), (c) => c.charCodeAt(0))
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  expect([...bytes.slice(0, 8)]).toEqual(signature)
  expect(String.fromCharCode(...bytes.slice(12, 16))).toBe('IHDR')
  const view = new DataView(bytes.buffer)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

const ALL_KINDS: readonly CellKind[] = ['wall', 'floor', 'corridorOpen', 'corridorClosed', 'shelf', 'furniture', 'door', 'exit']

describe('the sprite manifest', () => {
  it('has a file for every sprite, and each is a 16 × 16 PNG', () => {
    expect(Object.keys(SPRITE_URLS).sort()).toEqual(['door', 'floor', 'wall'])
    for (const key of Object.keys(SPRITE_URLS)) {
      const file = FILES[`/src/assets/sprites/placeholder/${key}.png`]
      expect(file, key).toBeDefined()
      expect(pngSize(file ?? ''), key).toEqual({ width: SPRITE_SIZE, height: SPRITE_SIZE })
    }
  })

  it('the placeholder folder holds exactly these three tiles', () => {
    expect(Object.keys(FILES).sort()).toEqual(['/src/assets/sprites/placeholder/door.png', '/src/assets/sprites/placeholder/floor.png', '/src/assets/sprites/placeholder/wall.png'])
  })

  it('floor, wall and door have sprites; every other tile kind is drawn by its CSS tile', () => {
    expect(spriteForKind('floor')).toBe('floor')
    expect(spriteForKind('wall')).toBe('wall')
    expect(spriteForKind('door')).toBe('door')
    for (const kind of ALL_KINDS.filter((k) => !['floor', 'wall', 'door'].includes(k))) expect(spriteForKind(kind), kind).toBeNull()
  })

  it('only whole-number scales from 1 to 4 are allowed', () => {
    expect([1, 2, 3, 4].every(isSpriteScale)).toBe(true)
    expect([0, 0.5, 1.5, 2.25, 5, -2, Number.NaN].some(isSpriteScale)).toBe(false)
  })

  it('the sprite code imports nothing from the engine (artwork stays independent of the simulation)', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThanOrEqual(4)
    for (const [file, source] of Object.entries(SOURCES)) {
      const imports = [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1] ?? '')
      expect(imports.filter((path) => /engine/.test(path)), file).toEqual([])
    }
  })

  it('the manifest uses only the CellKind type from the map model, and nothing else from outside the sprite folder except the files', () => {
    const manifest = SOURCES['./spriteManifest.ts'] ?? ''
    const imports = [...manifest.matchAll(/^import (type )?.*from\s+'([^']+)'/gm)].map((m) => `${m[1] ?? ''}${m[2] ?? ''}`)
    expect(imports.sort()).toEqual(['../../assets/sprites/placeholder/door.png', '../../assets/sprites/placeholder/floor.png', '../../assets/sprites/placeholder/wall.png', 'type ../mapModel'])
  })
})
