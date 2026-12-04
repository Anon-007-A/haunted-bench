import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createBuiltInAgent, createConfig, runMission } from '../../engine'
import { scriptedAgent } from '../../engine/testing'
import { FakeStore } from '../../storage/fakeStore'
import { BRIEFING, REGISTER, hashFor } from '../routing/route'
import { playRun, prepareRun } from '../runs'
import { Briefing } from './Briefing'
import { Entrance } from './Entrance'
import { LOBBY_HOTSPOTS, LOBBY_SCRIPT } from './lobbyScript'
import { returnLine } from './ReturnToHq'
import type { ShownTest } from './testRun'

// The game experience pass: the reception's conversation, the things in the room, the return to the reception and the
// dispatch. Behaviour in the browser (typing, choosing, the three shots, skipping, reduced motion) is checked in
// scripts/browser/experience.mjs.

const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const allText = Object.values(LOBBY_SCRIPT).flatMap((node) => [...node.lines, ...node.choices.map((c) => c.label)])

describe('the reception’s conversation', () => {
  it('every reply goes somewhere: another part of the conversation, registration, the briefing, or the end', () => {
    for (const [id, node] of Object.entries(LOBBY_SCRIPT)) {
      expect(node.lines.length, id).toBeGreaterThan(0)
      expect(node.choices.length, id).toBeGreaterThan(0)
      for (const choice of node.choices) {
        const ways = [choice.next !== undefined, choice.href !== undefined, choice.end === true].filter(Boolean)
        expect(ways, `${id}: ${choice.label}`).toHaveLength(1)
        if (choice.next) expect(LOBBY_SCRIPT[choice.next], `${id} → ${choice.next}`).toBeDefined()
        if (choice.href) expect([hashFor(REGISTER), hashFor(BRIEFING)], `${id}: ${choice.label}`).toContain(choice.href)
      }
    }
  })
  it('every thing in the room opens a part of the conversation', () => {
    expect(LOBBY_HOTSPOTS.map((h) => h.id)).toEqual(['registrar', 'file', 'terminal', 'lift', 'clock', 'notice', 'door'])
    for (const spot of LOBBY_HOTSPOTS) expect(LOBBY_SCRIPT[spot.node], spot.id).toBeDefined()
  })
  it('says truthfully who is tested and what happens: the built-in agent, no outside AI, you play the Redactor live, a recording afterwards, nothing sent', () => {
    const operative = LOBBY_SCRIPT['operative']?.lines.join(' ') ?? ''
    expect(operative).toMatch(/built-in reference agent/)
    expect(operative).toMatch(/No outside AI model is connected/)
    expect(operative).toMatch(/you play the Redactor against it, live/)
    expect(operative).toMatch(/watch the recording/)
    expect(LOBBY_SCRIPT['terminal']?.lines.join(' ')).toMatch(/stay in this browser/)
    expect(LOBBY_SCRIPT['place']?.lines.join(' ')).toMatch(/memory, planning, adaptability and recovery/)
    // The Redactor's behaviours as the engine has them, and nothing it does not do.
    expect(LOBBY_SCRIPT['previous']?.lines.join(' ')).toMatch(/moves records, rewrites labels, shuts corridors, and takes things out of an operative’s hands/)
  })
  // The mission is played live (you are the Redactor), so the reception may say so; it still claims no more than that.
  it('never claims real time, never claims a reply in the conversation changes a test, and never names an outside model', () => {
    for (const text of allText) {
      expect(text).not.toMatch(/real[- ]time|happening now/i)
      expect(text).not.toMatch(/GPT|Claude|Gemini|LLM/)
      expect(text).not.toMatch(/(changes?|affects?) (the|your) (test|mission|outcome)/i)
    }
  })
})

describe('the reception', () => {
  const html = decode(renderToStaticMarkup(<Entrance />))
  it('opens with the registrar greeting the client, the whole line shown when there is no browser to type it', () => {
    expect(html).toContain('data-testid="lobby"')
    expect(html).toMatch(/data-testid="dialogue" data-node="greet"/)
    expect(html).toMatch(/data-testid="dialogue-text"[^>]*>You’re late\.</)
  })
  it('the things in the room are buttons, each with its name', () => {
    for (const spot of LOBBY_HOTSPOTS) expect(html).toMatch(new RegExp(`<button type="button" class="lobby__hotspot lobby__hotspot--${spot.id}"[^>]*><span class="lobby__hotspot-label">${spot.label}</span></button>`))
  })
})

describe('back at the reception', () => {
  const test = (events: ReturnType<typeof playRun>): ShownTest =>
    ({ origin: 'restored', run: prepareRun(events), reference: { seed: 0, personality: 'neutral', ghost: true, fingerprint: '', agentName: 'Night Clerk' }, agent: { name: 'Night Clerk', personality: 'neutral', look: null } }) as ShownTest
  it('the registrar’s words follow the recorded ending only', () => {
    expect(returnLine(test(playRun(3, 'neutral', true)))).toMatch(/^Night Clerk came back, carrying the right record/)
    const failed = runMission({ seed: 2, agent: createBuiltInAgent(), config: createConfig({ maxTurns: 25 }) }).events
    expect(returnLine(test(failed))).toMatch(/^Night Clerk came back\. Not with what we sent it for/)
    const cut = runMission({ seed: 1, agent: scriptedAgent([]) }).events
    expect(returnLine(test(cut.slice(0, cut.length - 1)))).toMatch(/recording stops before the end/)
    for (const events of [playRun(3, 'neutral', true), failed]) expect(returnLine(test(events))).toMatch(/every verdict cites the record/)
  })
})

describe('the dispatch', () => {
  it('is not on the briefing until the test has run (it is never in the page as first drawn)', () => {
    const html = decode(renderToStaticMarkup(<Briefing store={new FakeStore()} session={{ profile: { name: 'Night Clerk', personality: 'neutral', look: { colour: 'verdigris', symbol: 'diamond' } }, saved: true }} onBegin={() => ({ open: () => {}, reference: 'EXP-0000000001' })} />))
    expect(html).toContain('data-testid="begin-test"')
    expect(html).not.toContain('data-testid="dispatch"')
  })
})
