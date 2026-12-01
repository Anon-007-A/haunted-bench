/// <reference types="vite/client" />
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { RecordingCourier } from './RecordingCourier'

const SOURCE = Object.values(import.meta.glob<string>('./RecordingCourier.tsx', { query: '?raw', import: 'default', eager: true }))[0] ?? ''
const markup = (element: React.ReactElement) => renderToStaticMarkup(element).replace(/<link rel="preload"[^>]*\/>/g, '')

describe('the courier on the recording', () => {
  it('before the agent has looked around (no position), there is no courier', () => {
    expect(markup(<RecordingCourier position={null} columns={20} look={{ colour: 'rust', symbol: 'square' }} />)).toBe('')
  })

  it('stands on the observed tile: the position and the grid width go to the stylesheet, which places it', () => {
    const html = markup(<RecordingCourier position={{ x: 7, y: 3 }} columns={20} look={{ colour: 'rust', symbol: 'square' }} />)
    expect(html).toMatch(/^<span class="recording-courier" style="--agent-x:7;--agent-y:3;--grid-columns:20" aria-hidden="true" data-testid="recording-courier" data-x="7" data-y="3">/)
    expect(html).toContain('data-colour="rust" data-symbol="square" data-facing="south" data-pose="idle" data-frame="0"')
    expect(html).toContain('style="width:32px;height:48px;--courier-width:32px"') // scale 1
  })

  it('an unknown appearance (a restored run) is the neutral courier: no colour, no symbol', () => {
    const html = markup(<RecordingCourier position={{ x: 1, y: 1 }} columns={20} look={null} />)
    expect(html).toContain('data-testid="recording-courier"')
    expect(html).not.toMatch(/data-colour=|data-symbol=|agent-mark/)
  })

  it('reads nothing but the observed position, the grid width and the client’s appearance: no engine, no world, no memory', () => {
    const imports = [...SOURCE.matchAll(/^import (type )?.*from\s+'([^']+)'/gm)].map((m) => `${m[1] ?? ''}${m[2] ?? ''}`)
    expect(imports.sort()).toEqual(['../sprites/CourierSprite', 'type ../../storage/agentProfile', 'type ../agentViewModel', 'type react'])
    const code = SOURCE.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(code).not.toMatch(/\b(initialWorld|replay|world|memory|entities|observation)\b/i)
  })
})
