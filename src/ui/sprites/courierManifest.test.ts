/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest'
import { AGENT_COLOURS, AGENT_SYMBOLS } from '../../storage/agentProfile'
import { COURIER_URLS, courierBodyKey, courierCell, courierInsigniaKey } from './courierManifest'

const FILES = import.meta.glob<string>('/src/assets/sprites/courier/*.png', { query: '?inline', import: 'default', eager: true })
const SOURCES = import.meta.glob<string>(['./courier*.ts', './Courier*.tsx', '!./*.test.ts', '!./*.test.tsx'], { query: '?raw', import: 'default', eager: true })

describe('the courier manifest', () => {
  it('names a file for each of the six bodies and four insignia, and each file exists', () => {
    expect(Object.keys(COURIER_URLS).sort()).toEqual([...AGENT_COLOURS.map((c) => `body-${c}`), 'body-neutral', ...AGENT_SYMBOLS.map((s) => `insignia-${s}`)].sort())
    for (const key of Object.keys(COURIER_URLS)) expect(FILES[`/src/assets/sprites/courier/${key}.png`], key).toBeDefined()
    expect(Object.keys(FILES)).toHaveLength(10)
  })

  it('every saved appearance maps to its own body and insignia; an unknown one to the neutral body and no insignia', () => {
    for (const colour of AGENT_COLOURS) {
      for (const symbol of AGENT_SYMBOLS) {
        expect(courierBodyKey({ colour, symbol })).toBe(`body-${colour}`)
        expect(courierInsigniaKey({ colour, symbol })).toBe(`insignia-${symbol}`)
      }
    }
    expect(courierBodyKey(null)).toBe('body-neutral')
    expect(courierInsigniaKey(null)).toBeNull()
  })

  it('only the style frame exists so far: south, idle, frame 0, at the sheet’s top-left cell', () => {
    expect(courierCell('south', 'idle', 0)).toEqual({ column: 0, row: 0 })
    for (const [facing, pose, frame] of [['south', 'idle', 1], ['south', 'walk', 0], ['north', 'idle', 0], ['east', 'idle', 0], ['west', 'idle', 0]] as const) {
      expect(courierCell(facing, pose, frame), `${facing} ${pose} ${frame}`).toBeNull()
    }
  })

  it('the courier code imports nothing from the engine, and from storage only the appearance types', () => {
    expect(Object.keys(SOURCES).sort()).toEqual(['./CourierSprite.tsx', './courierManifest.ts'])
    for (const [file, source] of Object.entries(SOURCES)) {
      const imports = [...source.matchAll(/^import (type )?.*from\s+'([^']+)'/gm)].map((m) => ({ type: Boolean(m[1]), path: m[2] ?? '' }))
      expect(imports.filter((i) => /engine/.test(i.path)), file).toEqual([])
      for (const i of imports.filter((i) => /storage/.test(i.path))) expect(i.type, `${file} imports ${i.path}`).toBe(true)
    }
  })
})
