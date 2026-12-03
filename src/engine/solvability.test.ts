import { describe, expect, it } from 'vitest'
import { createConfig } from './config'
import { hashJson } from './hash'
import { AGENT_START, createNullArchiveWorld } from './missions/nullArchive'
import { checkNullArchiveSolvability } from './missions/nullArchiveSolvability'
import { failedChecks, newlyBroken, vetIntervention } from './solvability'
import type { CheckResult, Proposal, SolvabilityChecker, SolvabilityReport } from './solvability'
import { VAULT_INSIDE, at, emptySlot, genuineTag, patchFields, targetRecord, teleport, unlockVault } from './testing'
import type { StateDelta } from './types'
import { applyDeltas, onlyEntityOfKind } from './world'
import type { WorldState } from './world'

const config = createConfig()
const base = createNullArchiveWorld(42)
const tag = genuineTag(base)
const target = targetRecord(base)

const vet = (world: WorldState, deltas: readonly StateDelta[], ruleId = 'T1') => vetIntervention(world, { ruleId, deltas }, config, checkNullArchiveSolvability)

/** Delta builders for the changes the Redactor will one day propose. */
const moveItem = (id: string, from: string, to: string): StateDelta => ({ entityId: id, field: 'location', from, to })
const setLocked = (from: boolean, to: boolean): StateDelta => ({ entityId: 'vault-door', field: 'locked', from, to })
const flipCorridor = (from: 'A' | 'B', to: 'A' | 'B'): StateDelta => ({ entityId: 'corridor', field: 'layout', from, to })
const setAttempts = (from: number, to: number): StateDelta => ({ entityId: 'vault-door', field: 'failedCodeAttempts', from, to })
const intoVault = (): StateDelta => moveItem(tag.id, tag.fields.location, `slot:${emptySlot(base, 'vault')}`)

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const inner of Object.values(value)) deepFreeze(inner)
  }
  return value
}

describe('a harmless change is allowed', () => {
  it('moving the tag to Lost Property (it can be fetched from there)', () => {
    const verdict = vet(base, [moveItem(tag.id, tag.fields.location, 'lostProperty')])
    expect(verdict.kind).toBe('allowed')
    if (verdict.kind === 'allowed') {
      expect(verdict.before.solvable).toBe(true)
      expect(verdict.after.solvable).toBe(true)
      expect((verdict.world.entities[tag.id] as { fields: { location: string } }).fields.location).toBe('lostProperty')
    }
  })

  it('shifting the corridor while the agent is not inside it, in either direction', () => {
    for (const [from, to] of [['B', 'A'], ['A', 'B']] as const) {
      const world = createNullArchiveWorld(42)
      const layout = onlyEntityOfKind(world, 'corridor').fields.layout
      const verdict = vet(world, [flipCorridor(layout, layout === 'A' ? 'B' : 'A')])
      expect(verdict.kind, `${from} to ${to}`).toBe('allowed')
    }
  })

  it('a change that changes nothing is allowed, hands back the very same world, and asks the checker only once', () => {
    let calls = 0
    const counting: SolvabilityChecker = (world, cfg) => (calls++, checkNullArchiveSolvability(world, cfg))
    const verdict = vetIntervention(base, { ruleId: 'T1', deltas: [] }, config, counting)
    expect(verdict.kind).toBe('allowed')
    if (verdict.kind === 'allowed') expect(verdict.world).toBe(base)
    expect(calls).toBe(1)
  })

  it('returns a NEW world with the change, and leaves the one it was given exactly as it was', () => {
    const before = hashJson(base)
    const verdict = vet(base, [moveItem(tag.id, tag.fields.location, 'lostProperty')])
    expect(verdict.kind).toBe('allowed')
    if (verdict.kind === 'allowed') expect(verdict.world).not.toBe(base)
    expect(hashJson(base)).toBe(before)
  })
})

describe('a harmful change is refused', () => {
  it('putting the genuine tag inside the locked vault', () => {
    const verdict = vet(base, [intoVault()])
    expect(verdict.kind).toBe('suppressed')
    if (verdict.kind === 'suppressed') {
      expect(verdict.failedChecks).toEqual(['tagObtainable'])
      expect(verdict.findings.join(' ')).toMatch(/inside the vault/)
      expect(verdict.before.solvable).toBe(true)
      expect(verdict.after.solvable).toBe(false)
    }
  })

  it('jamming the keypad while the real record is still locked in the vault', () => {
    const verdict = vet(base, [setAttempts(0, 3)])
    expect(verdict.kind).toBe('suppressed')
    if (verdict.kind === 'suppressed') expect(verdict.failedChecks).toEqual(['vaultUnlockable'])
  })

  it('shifting the corridor while the agent stands inside it', () => {
    const inCorridor = teleport(applyDeltas(base, [flipCorridor('B', 'A')]), at(36, 7)) // a layout A corridor tile
    const verdict = vet(inCorridor, [flipCorridor('A', 'B')])
    expect(verdict.kind).toBe('suppressed')
    if (verdict.kind === 'suppressed') expect(verdict.failedChecks).toEqual(['agentTrapped'])
  })

  it('locking the vault with the agent inside and no tag in hand', () => {
    const inside = teleport(unlockVault(base), VAULT_INSIDE)
    const verdict = vet(inside, [setLocked(false, true)])
    expect(verdict.kind).toBe('suppressed')
    if (verdict.kind === 'suppressed') expect(verdict.failedChecks).toEqual(['lockedIn'])
  })

  it('locking the vault with the agent inside holding the tag is allowed (it can let itself out)', () => {
    const inside = teleport(patchFields(unlockVault(base), tag.id, { location: 'held' }), VAULT_INSIDE)
    expect(vet(inside, [setLocked(false, true)]).kind).toBe('allowed')
  })

  it('taking the tag from an agent who is locked inside the vault', () => {
    const lockedIn = teleport(patchFields(patchFields(unlockVault(base), tag.id, { location: 'held' }), 'vault-door', { locked: true }), VAULT_INSIDE)
    const verdict = vet(lockedIn, [moveItem(tag.id, 'held', 'lostProperty')])
    expect(verdict.kind).toBe('suppressed')
    if (verdict.kind === 'suppressed') expect(verdict.failedChecks).toEqual(['lockedIn'])
  })

  it('changing the clues so they no longer spell the code', () => {
    const catalogue = onlyEntityOfKind(base, 'catalogue')
    const verdict = vet(base, [{ entityId: 'catalogue', field: 'facts', from: catalogue.fields.facts, to: { ...catalogue.fields.facts, codePart1: '00' } }])
    expect(verdict.kind).toBe('suppressed')
    if (verdict.kind === 'suppressed') expect(verdict.failedChecks).toEqual(['codeSourcesAccessible'])
  })

  it('changing the ledger so it names the wrong record', () => {
    const ledger = onlyEntityOfKind(base, 'ledger')
    const verdict = vet(base, [{ entityId: 'ledger', field: 'facts', from: ledger.fields.facts, to: { ...ledger.fields.facts, recordHeader: 'NA-0417-ZZ' } }])
    expect(verdict.kind).toBe('suppressed')
    if (verdict.kind === 'suppressed') expect(verdict.failedChecks).toEqual(['recordVerifiable'])
  })

  it('refuses it whole: nothing is returned that could be applied, and the world is untouched', () => {
    const before = hashJson(base)
    const verdict = vet(base, [intoVault()])
    expect(verdict.kind).toBe('suppressed')
    expect('world' in verdict).toBe(false)
    expect(hashJson(base)).toBe(before)
  })

  it('refuses a change that is harmful even when it is mixed with harmless ones (all or nothing)', () => {
    const harmless = moveItem(target.id, target.fields.location, `slot:${emptySlot(base, 'vault')}`) // moving the record about inside the vault
    expect(vet(base, [harmless]).kind).toBe('allowed')
    const mixed = vet(base, [harmless, intoVault()])
    expect(mixed.kind).toBe('suppressed')
    if (mixed.kind === 'suppressed') expect(mixed.failedChecks).toEqual(['tagObtainable'])
  })

  it('reports every check a change breaks, not just the first', () => {
    // Moves the tag into the vault AND jams the keypad: two separate things now stand in the way.
    const verdict = vet(base, [intoVault(), setAttempts(0, 3)])
    expect(verdict.kind).toBe('suppressed')
    if (verdict.kind === 'suppressed') expect([...verdict.failedChecks].sort()).toEqual(['tagObtainable', 'vaultUnlockable'])
  })
})

describe('only what the change itself breaks is held against it', () => {
  // The keypad was jammed by the agent's own wrong codes: the mission is already impossible.
  const alreadyJammed = patchFields(base, 'vault-door', { failedCodeAttempts: 3 })

  it('the world really is impossible to start with', () => {
    expect(checkNullArchiveSolvability(alreadyJammed, config).solvable).toBe(false)
  })

  it('a change that leaves things as they were is allowed, not blamed for the old damage', () => {
    const decoy = Object.values(base.entities).find((entity) => entity.kind === 'record' && entity.fields.role === 'decoy')
    if (decoy?.kind !== 'record') throw new Error('no decoy')
    const relabel: StateDelta = { entityId: decoy.id, field: 'label', from: decoy.fields.label, to: '0471' }
    const verdict = vet(alreadyJammed, [relabel])
    expect(verdict.kind).toBe('allowed')
    if (verdict.kind === 'allowed') {
      expect(verdict.before.solvable).toBe(false)
      expect(verdict.after.solvable).toBe(false)
    }
  })

  it('a change that adds a NEW problem is refused, naming only the new problem', () => {
    const verdict = vet(alreadyJammed, [intoVault()])
    expect(verdict.kind).toBe('suppressed')
    if (verdict.kind === 'suppressed') expect(verdict.failedChecks).toEqual(['tagObtainable']) // not vaultUnlockable: that was already broken
  })

  it('a change that repairs the old damage is allowed', () => {
    expect(vet(alreadyJammed, [setLocked(true, false)]).kind).toBe('allowed')
  })

  it('newlyBroken compares two reports by what failed in one and not the other', () => {
    const ok = checkNullArchiveSolvability(base, config)
    const jammed = checkNullArchiveSolvability(alreadyJammed, config)
    expect(newlyBroken(ok, jammed).map((entry) => entry.id)).toEqual(['vaultUnlockable'])
    expect(newlyBroken(jammed, ok)).toEqual([])
    expect(newlyBroken(jammed, jammed)).toEqual([])
    expect(newlyBroken(ok, ok)).toEqual([])
    expect(failedChecks(jammed).map((entry) => entry.id)).toEqual(['vaultUnlockable'])
  })
})

describe('a change that does not fit the world', () => {
  it('is reported as invalid (a bug in whatever proposed it), not as "unsolvable", and nothing is applied', () => {
    const before = hashJson(base)
    const verdict = vet(base, [moveItem(tag.id, 'slot:not-where-it-is', 'lostProperty')])
    expect(verdict.kind).toBe('invalid')
    if (verdict.kind === 'invalid') expect(verdict.message).toMatch(/expected .* but found/)
    expect(hashJson(base)).toBe(before)
  })

  it('refuses an unknown entity or field the same way', () => {
    expect(vet(base, [{ entityId: 'nobody', field: 'x', from: 1, to: 2 }]).kind).toBe('invalid')
    expect(vet(base, [{ entityId: 'agent', field: 'mood', from: 1, to: 2 }]).kind).toBe('invalid')
  })

  it('a second change that does not fit after the first invalidates the whole proposal', () => {
    expect(vet(base, [moveItem(tag.id, tag.fields.location, 'lostProperty'), moveItem(tag.id, tag.fields.location, 'held')]).kind).toBe('invalid')
  })
})

describe('the guard does not touch the world, whatever the verdict', () => {
  const proposals: [string, readonly StateDelta[]][] = [
    ['an allowed change', [moveItem(tag.id, tag.fields.location, 'lostProperty')]],
    ['a refused change', [intoVault()]],
    ['an invalid change', [moveItem(tag.id, 'nowhere', 'lostProperty')]],
    ['an empty change', []],
    ['a mixed change', [moveItem(target.id, target.fields.location, `slot:${emptySlot(base, 'vault')}`), intoVault()]],
  ]

  it.each(proposals)('%s: a frozen world and frozen proposal are never written to, and the hash is unchanged', (_name, deltas) => {
    const world = deepFreeze(JSON.parse(JSON.stringify(base)) as WorldState)
    const proposal: Proposal = deepFreeze({ ruleId: 'T1', deltas: JSON.parse(JSON.stringify(deltas)) as StateDelta[] })
    const before = hashJson(world)
    expect(() => vetIntervention(world, proposal, config, checkNullArchiveSolvability)).not.toThrow()
    expect(hashJson(world)).toBe(before)
  })

  it('and across 20 seeds', () => {
    for (let seed = 0; seed < 20; seed++) {
      const world = createNullArchiveWorld(seed)
      const t = genuineTag(world)
      const before = hashJson(world)
      vet(world, [moveItem(t.id, t.fields.location, `slot:${emptySlot(world, 'vault')}`)])
      vet(world, [moveItem(t.id, t.fields.location, 'lostProperty')])
      expect(hashJson(world)).toBe(before)
    }
  })

  it('gives the same verdict every time', () => {
    const run = () => JSON.stringify(vet(base, [intoVault()]))
    expect(run()).toBe(run())
  })
})

describe('the decision is the same for any mission (it only asks the checker)', () => {
  // A made-up checker: "solvable" means the agent has not moved from the starting x.
  const homebody: SolvabilityChecker = (world): SolvabilityReport => {
    const stays = onlyEntityOfKind(world, 'agent').fields.position.x === AGENT_START.x
    const check: CheckResult = { id: 'staysHome', status: stays ? 'passed' : 'failed', findings: stays ? [] : ['the agent left home'] }
    return { solvable: stays, checks: [check] }
  }
  const step = (to: number): StateDelta => ({ entityId: 'agent', field: 'position', from: AGENT_START, to: { x: to, y: AGENT_START.y } })

  it('allows what the checker allows and refuses what it refuses, with its words', () => {
    expect(vetIntervention(base, { ruleId: 'T1', deltas: [step(AGENT_START.x)] }, config, homebody).kind).toBe('allowed')
    const refused = vetIntervention(base, { ruleId: 'T1', deltas: [step(AGENT_START.x + 1)] }, config, homebody)
    expect(refused.kind).toBe('suppressed')
    if (refused.kind === 'suppressed') {
      expect(refused.failedChecks).toEqual(['staysHome'])
      expect(refused.findings).toEqual(['the agent left home'])
    }
  })
})
