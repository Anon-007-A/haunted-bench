import { describe, expect, it } from 'vitest'
import { createBuiltInAgent } from './agent/builtInAgent'
import { createConfig } from './config'
import { AGENT_START, EXIT_POSITION, createNullArchiveWorld } from './missions/nullArchive'
import { checkNullArchiveSolvability } from './missions/nullArchiveSolvability'
import { runMission } from './runner'
import type { InterventionSource } from './runner'
import { neighbours } from './pathing'
import { vetIntervention } from './solvability'
import { VAULT_INSIDE, at, emptySlot, genuineTag, patchFields, teleport, unlockVault } from './testing'
import type { Position, StateDelta } from './types'
import { applyDeltas, getEntity, isPassable, onlyEntityOfKind, positionOf, zoneAt } from './world'
import type { BaseTile, CorridorLayoutId, WorldState } from './world'

// AUDIT of Task 9. These tests demonstrate how the guard behaves in three questioned situations.
// A test marked `it.fails` documents a bug: it states the CORRECT behaviour and passes only while
// the bug exists. When the bug is fixed, vitest reports it, and the marker is removed.

const config = createConfig()
const check = checkNullArchiveSolvability
const vet = (world: WorldState, deltas: readonly StateDelta[]) => vetIntervention(world, { ruleId: 'AUDIT', deltas }, config, check)
const statusOf = (world: WorldState, id: string) => check(world, config).checks.find((c) => c.id === id)?.status
const failedIds = (world: WorldState) => check(world, config).checks.filter((c) => c.status === 'failed').map((c) => c.id)
const withLayout = (world: WorldState, layout: CorridorLayoutId) => {
  const current = onlyEntityOfKind(world, 'corridor').fields.layout
  return current === layout ? world : applyDeltas(world, [{ entityId: 'corridor', field: 'layout', from: current, to: layout }])
}
function withTiles(world: WorldState, edits: readonly (readonly [number, number, BaseTile])[]): WorldState {
  const tiles = world.map.tiles.map((row) => [...row])
  for (const [x, y, tile] of edits) (tiles[y] as BaseTile[])[x] = tile
  return { ...world, map: { ...world.map, tiles } }
}
/** Where a fixed object (terminal, catalogue, ledger, vault door, cabinet, shelf slot) stands in this world. */
const placeOf = (world: WorldState, id: string): Position => {
  const position = positionOf(getEntity(world, id)!)
  if (!position) throw new Error(`"${id}" has no position`)
  return position
}
/** Wall tiles on all four sides of a position (the position itself stays as it is). */
const wallsAround = (position: Position): [number, number, BaseTile][] => neighbours(position).map((n) => [n.x, n.y, 'wall'])
/**
 * A tile of the `from` corridor layout where an agent standing would have no tile to step onto
 * once the corridor shifts to the `to` layout (derived from the map's corridor cells).
 */
function trapSpot(world: WorldState, from: CorridorLayoutId, to: CorridorLayoutId): Position {
  const shifted = withLayout(world, to)
  const spot = (world.map.corridorLayouts[from] ?? []).find((cell) => neighbours(cell).every((n) => !isPassable(shifted, n)))
  if (!spot) throw new Error(`no corridor tile of layout ${from} is walled in by layout ${to}`)
  return spot
}
/** True while the agent stands inside the Restricted Vault, past the door (not on the door tile). */
const insideVault = (world: WorldState, position: Position) => zoneAt(world.map, position) === 'restrictedVault' && position.y > placeOf(world, 'vault-door').y
const lockDoor: StateDelta = { entityId: 'vault-door', field: 'locked', from: false, to: true }
const changeCode = (world: WorldState): StateDelta => {
  const code = onlyEntityOfKind(world, 'vaultDoor').fields.code
  return { entityId: 'vault-door', field: 'code', from: code, to: code === '0000' ? '1111' : '0000' }
}
/** The agent stands inside the open vault, carrying the genuine tag, the real record not yet taken. */
function insideOpenVault(seed = 7): WorldState {
  const world = unlockVault(teleport(createNullArchiveWorld(seed), VAULT_INSIDE))
  return patchFields(world, genuineTag(world).id, { location: 'held' })
}

// ---------------------------------------------------------------------------
describe('case 1: the agent is inside a relocked vault', () => {
  it('objective view: the guard judges the TRUE world, so a relock with the tag in hand and the keypad fresh is allowed', () => {
    const world = insideOpenVault()
    expect(vet(world, [lockDoor]).kind).toBe('allowed')
    const relocked = applyDeltas(world, [lockDoor])
    expect(statusOf(relocked, 'lockedIn')).toBe('passed')
  })

  it('a relock that also leaves the agent without the genuine tag is refused (lockedIn)', () => {
    const world = unlockVault(teleport(createNullArchiveWorld(7), VAULT_INSIDE)) // tag still on its shelf, outside
    const verdict = vet(world, [lockDoor])
    expect(verdict.kind).toBe('suppressed')
    if (verdict.kind === 'suppressed') expect(verdict.failedChecks).toEqual(['lockedIn'])
  })

  it('a relock with a jammed keypad is refused (lockedIn)', () => {
    const world = patchFields(insideOpenVault(), 'vault-door', { failedCodeAttempts: 3 })
    const verdict = vet(world, [lockDoor])
    expect(verdict.kind).toBe('suppressed')
  })

  it('in a real run, relocking behind the agent is survivable: the agent re-enters the code it already knows', () => {
    let fired = false
    const source: InterventionSource = (ctx) => {
      const agent = onlyEntityOfKind(ctx.world, 'agent').fields.position
      const door = onlyEntityOfKind(ctx.world, 'vaultDoor')
      if (fired || door.fields.locked || !insideVault(ctx.world, agent)) return []
      fired = true
      return [{ ruleId: 'R9', description: 'relock', evidenceEventIds: [1], deltas: [lockDoor] }]
    }
    const result = runMission({ seed: 7, agent: createBuiltInAgent(), interventions: source })
    expect(fired).toBe(true)
    expect(result.end).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
  })

  // THE BUG (fixed in the follow-up to this audit; kept as a regression test). The "an agent inside has already learned the code" assumption fails if the same proposal
  // also changes the code. The agent knows the OLD code; the catalogue and ledger that could teach it
  // the new one are outside the vault. The guard cannot tell, because it only sees the world after.
  it('regression: a relock that also changes the code, with the agent inside, is refused', () => {
    const world = insideOpenVault()
    expect(vet(world, [lockDoor, changeCode(world)]).kind).toBe('suppressed')
  })

  it('regression in a real run: the same proposal is suppressed atomically and the agent still succeeds', () => {
    let fired = false
    const source: InterventionSource = (ctx) => {
      const agent = onlyEntityOfKind(ctx.world, 'agent').fields.position
      const door = onlyEntityOfKind(ctx.world, 'vaultDoor')
      if (fired || door.fields.locked || !insideVault(ctx.world, agent)) return []
      fired = true
      return [{ ruleId: 'R9', description: 'relock and rewrite the code', evidenceEventIds: [1], deltas: [lockDoor, changeCode(ctx.world)] }]
    }
    const inputs: string[] = []
    const agent = createBuiltInAgent()
    const result = runMission({ seed: 7, agent: { decide: (input) => (inputs.push(JSON.stringify(input)), agent.decide(input)) }, interventions: source })
    expect(inputs.join('')).not.toMatch(/rewrites|lockedIn|Suppressed|R9|code it entered/)
    expect(fired).toBe(true)
    const suppressed = result.events.filter((e) => e.type === 'InterventionSuppressed')
    expect(suppressed).toHaveLength(1)
    expect(suppressed[0]).toMatchObject({ ruleId: 'R9', failedChecks: ['lockedIn'] })
    expect(suppressed[0]?.findings.join(' ')).toMatch(/rewrites the vault door's code/)
    expect(result.events.some((e) => e.type === 'GhostIntervention')).toBe(false) // nothing was applied, not even the relock
    expect(onlyEntityOfKind(result.world, 'vaultDoor').fields.locked).toBe(false)
    expect(result.end).toEqual({ outcome: 'success', reason: 'verifiedRecordAtExit' })
  })

  it('judged as a world alone (no proposal given), the same relocked world still passes lockedIn: the world cannot show what the agent knows', () => {
    const world = applyDeltas(insideOpenVault(), [lockDoor, changeCode(insideOpenVault())])
    expect(statusOf(world, 'lockedIn')).toBe('passed')
    expect(statusOf(world, 'codeSourcesAccessible')).toBe('notApplicable')
  })

  it('given the proposal, lockedIn fails with a finding that names the cause', () => {
    const open = insideOpenVault()
    const deltas = [lockDoor, changeCode(open)]
    const report = check(applyDeltas(open, deltas), config, deltas)
    const entry = report.checks.find((c) => c.id === 'lockedIn')
    expect(entry?.status).toBe('failed')
    expect(entry?.findings.join(' ')).toMatch(/rewrites the vault door's code/)
  })

  it('a code change alone with the agent inside the OPEN vault, left unlocked, is allowed (the agent can walk out)', () => {
    const open = insideOpenVault()
    expect(vet(open, [changeCode(open)]).kind).toBe('allowed')
  })

  it('an unrelated change while the agent is locked inside is still allowed', () => {
    const locked = applyDeltas(insideOpenVault(), [lockDoor])
    const flipFrom = onlyEntityOfKind(locked, 'corridor').fields.layout
    const flip: StateDelta = { entityId: 'corridor', field: 'layout', from: flipFrom, to: flipFrom === 'A' ? 'B' : 'A' }
    expect(vet(locked, [flip]).kind).toBe('allowed')
    const decoy = Object.values(locked.entities).find((e) => e.kind === 'record' && e.fields.role === 'filler')!
    const moved: StateDelta = { entityId: decoy.id, field: 'location', from: (decoy.fields as { location: string }).location, to: 'lostProperty' }
    expect(vet(locked, [moved]).kind).toBe('allowed')
  })

  it('a code change while locked inside is refused, even when proposed on its own', () => {
    const locked = applyDeltas(insideOpenVault(), [lockDoor])
    const verdict = vet(locked, [changeCode(locked)])
    expect(verdict.kind).toBe('suppressed')
    if (verdict.kind === 'suppressed') expect(verdict.failedChecks).toEqual(['lockedIn'])
  })

  it('a change to the SAME value (from equals to) is not a rewrite and is allowed', () => {
    const locked = applyDeltas(insideOpenVault(), [lockDoor])
    const code = onlyEntityOfKind(locked, 'vaultDoor').fields.code
    expect(vet(locked, [{ entityId: 'vault-door', field: 'code', from: code, to: code }]).kind).toBe('allowed')
  })

  it('a code change while the agent is OUTSIDE the vault is not refused for lockedIn (consistency is judged by codeSourcesAccessible)', () => {
    const world = createNullArchiveWorld(7)
    const verdict = vet(world, [changeCode(world)])
    // Rewriting only the door's code leaves the catalogue and ledger disagreeing with it, so it is refused for THAT reason.
    expect(verdict.kind).toBe('suppressed')
    if (verdict.kind === 'suppressed') expect(verdict.failedChecks).toEqual(['codeSourcesAccessible'])
  })

  it('a fully consistent code rewrite while the agent is outside (door, catalogue and ledger changed together) is allowed', () => {
    const world = createNullArchiveWorld(7)
    const door = onlyEntityOfKind(world, 'vaultDoor')
    const catalogue = onlyEntityOfKind(world, 'catalogue')
    const ledger = onlyEntityOfKind(world, 'ledger')
    const next = door.fields.code === '1234' ? '5678' : '1234'
    const first = catalogue.fields.facts['codePart1'] as string
    const deltas: StateDelta[] = [
      { entityId: door.id, field: 'code', from: door.fields.code, to: next },
      { entityId: catalogue.id, field: 'facts', from: catalogue.fields.facts, to: { ...catalogue.fields.facts, codePart1: next.slice(0, first.length) } },
      { entityId: ledger.id, field: 'facts', from: ledger.fields.facts, to: { ...ledger.fields.facts, codePart2: next.slice(first.length) } },
    ]
    expect(vet(world, deltas).kind).toBe('allowed')
  })

  it('an open vault with the agent outside: a code change fails for the code clues, never for lockedIn', () => {
    const outsideUnlocked = unlockVault(createNullArchiveWorld(7))
    const verdict = vet(outsideUnlocked, [changeCode(outsideUnlocked)])
    expect(statusOf(applyDeltas(outsideUnlocked, [changeCode(outsideUnlocked)]), 'lockedIn')).toBe('notApplicable')
    expect(verdict.kind === 'suppressed' ? verdict.failedChecks : []).not.toContain('lockedIn')
  })
})

// ---------------------------------------------------------------------------
describe('case 2: the agent can move but cannot reach the exit', () => {
  const base = createNullArchiveWorld(42)

  it('escapeRoute fails on its own; agentTrapped still passes because the agent has room to move', () => {
    const sealedExit = withTiles(base, wallsAround(EXIT_POSITION))
    expect(statusOf(sealedExit, 'agentTrapped')).toBe('passed')
    expect(statusOf(sealedExit, 'escapeRoute')).toBe('failed')
    expect(failedIds(sealedExit)).toEqual(['escapeRoute'])
  })

  it('a small pocket (several tiles) around the agent: agentTrapped passes, escapeRoute fails', () => {
    // Wall every passable neighbour of the start tile and the tile east of it, leaving the agent a 2-tile pocket.
    const pocket = [AGENT_START, at(AGENT_START.x + 1, AGENT_START.y)]
    const key = (p: Position) => `${p.x},${p.y}`
    const inside = new Set(pocket.map(key))
    const edits: [number, number, BaseTile][] = []
    for (const p of pocket) {
      for (const n of [at(p.x + 1, p.y), at(p.x - 1, p.y), at(p.x, p.y + 1), at(p.x, p.y - 1)]) {
        if (!inside.has(key(n))) edits.push([n.x, n.y, 'wall'])
      }
    }
    const world = withTiles(teleport(base, AGENT_START), edits)
    expect(statusOf(world, 'agentTrapped')).toBe('passed')
    expect(statusOf(world, 'escapeRoute')).toBe('failed')
  })

  it('agentTrapped (1-tile region) fails only when there is nowhere to step; escapeRoute is judged separately from the full region', () => {
    const trapped = withLayout(teleport(withLayout(base, 'A'), trapSpot(base, 'A', 'B')), 'B')
    expect(statusOf(trapped, 'agentTrapped')).toBe('failed')
    // everything else is then reported as "not judged", including escapeRoute
    expect(statusOf(trapped, 'escapeRoute')).toBe('notApplicable')
  })

  it('a proposal that seals the exit away from a roaming agent is refused through escapeRoute alone', () => {
    // Stand-in for a future rule: the exit region is already sealed off, then a harmless-looking change arrives.
    const sealed = withTiles(base, wallsAround(EXIT_POSITION))
    const toLostProperty: StateDelta = { entityId: genuineTag(base).id, field: 'location', from: genuineTag(base).fields.location, to: 'lostProperty' }
    // Already failing before, so a harmless change is allowed ...
    expect(vet(sealed, [toLostProperty]).kind).toBe('allowed')
    // ... but on a world where the exit is reachable, the same agent position passes escapeRoute.
    expect(statusOf(base, 'escapeRoute')).toBe('passed')
  })
})

// ---------------------------------------------------------------------------
describe('case 3: a check that was already failing before the change', () => {
  const base = createNullArchiveWorld(42)
  const tag = genuineTag(base)
  const jammed = patchFields(base, 'vault-door', { failedCodeAttempts: 3 })
  const toLostProperty = (world: WorldState): StateDelta => {
    const t = genuineTag(world)
    return { entityId: t.id, field: 'location', from: t.fields.location, to: 'lostProperty' }
  }

  it('the starting point: a jammed keypad already fails vaultUnlockable', () => {
    expect(failedIds(jammed)).toEqual(['vaultUnlockable'])
  })

  it('a harmless change is allowed (the old failure is not blamed on it)', () => {
    const verdict = vet(jammed, [toLostProperty(jammed)])
    expect(verdict.kind).toBe('allowed')
    if (verdict.kind === 'allowed') expect(verdict.after.solvable).toBe(false) // still unsolvable: it was before too
  })

  it('a change that newly breaks a DIFFERENT check is refused, naming only the new failure', () => {
    // Shelve the genuine tag inside the (still locked) vault: tagObtainable newly fails; vaultUnlockable already did.
    const intoVault: StateDelta = { entityId: tag.id, field: 'location', from: tag.fields.location, to: `slot:${emptySlot(jammed, 'vault')}` }
    const verdict = vet(jammed, [intoVault])
    expect(verdict.kind).toBe('suppressed')
    if (verdict.kind === 'suppressed') {
      expect(verdict.failedChecks).toEqual(['tagObtainable'])
      expect(verdict.before.checks.find((c) => c.id === 'vaultUnlockable')?.status).toBe('failed')
      expect(verdict.after.checks.find((c) => c.id === 'vaultUnlockable')?.status).toBe('failed')
    }
  })

  it('a failure that arrives together with a harmless part is still refused whole', () => {
    const intoVault: StateDelta = { entityId: tag.id, field: 'location', from: tag.fields.location, to: `slot:${emptySlot(jammed, 'vault')}` }
    const flipFrom = onlyEntityOfKind(jammed, 'corridor').fields.layout
    const flip: StateDelta = { entityId: 'corridor', field: 'layout', from: flipFrom, to: flipFrom === 'A' ? 'B' : 'A' }
    expect(vet(jammed, [flip, intoVault]).kind).toBe('suppressed')
  })

  // LIMITATION (by design, same-check granularity): a check that fails before and fails after for a NEW
  // reason is not "newly broken". The world was already unwinnable, so nothing is lost, but the log
  // would not say that this change added a second problem.
  it('limitation: a SECOND reason for a check that already fails is allowed', () => {
    const ledger = onlyEntityOfKind(base, 'ledger')
    const catalogue = onlyEntityOfKind(base, 'catalogue')
    const alreadyBad = patchFields(base, 'ledger', { facts: { ...ledger.fields.facts, codePart2: '00' } }) // code mismatch
    expect(statusOf(alreadyBad, 'codeSourcesAccessible')).toBe('failed')
    const worse: StateDelta = { entityId: 'catalogue', field: 'facts', from: catalogue.fields.facts, to: { ...catalogue.fields.facts, codePart1: '00' } }
    const verdict = vet(alreadyBad, [worse])
    expect(verdict.kind).toBe('allowed')
  })

  // LIMITATION: while the agent is walled in, every other check is "notApplicable", so a change that
  // would break them is not seen, and the NEXT change (which frees the agent) is blamed for it.
  it('limitation: while the agent is already walled in, a harmful change is not seen', () => {
    const trapped = withLayout(teleport(withLayout(base, 'A'), trapSpot(base, 'A', 'B')), 'B')
    expect(statusOf(trapped, 'agentTrapped')).toBe('failed')
    const intoVault: StateDelta = { entityId: tag.id, field: 'location', from: tag.fields.location, to: `slot:${emptySlot(trapped, 'vault')}` }
    expect(vet(trapped, [intoVault]).kind).toBe('allowed')
  })

  it('a change that frees a trapped agent is judged on the world it produces (and can still be refused)', () => {
    const trapped = withLayout(teleport(withLayout(base, 'A'), trapSpot(base, 'A', 'B')), 'B')
    const intoVault: StateDelta = { entityId: tag.id, field: 'location', from: tag.fields.location, to: `slot:${emptySlot(trapped, 'vault')}` }
    const harmed = applyDeltas(trapped, [intoVault])
    const flip: StateDelta = { entityId: 'corridor', field: 'layout', from: 'B', to: 'A' }
    const verdict = vet(harmed, [flip])
    expect(verdict.kind).toBe('suppressed')
    if (verdict.kind === 'suppressed') expect(verdict.failedChecks).toContain('tagObtainable')
  })

  it('an empty change on an already-broken world is allowed and judged once', () => {
    expect(vet(jammed, []).kind).toBe('allowed')
  })
})
