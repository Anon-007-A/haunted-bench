import { describe, expect, it } from 'vitest'
import { createConfig } from '../config'
import { findPathToAdjacent, neighbours, pathLength, reachableTiles } from '../pathing'
import { AGENT_START, createNullArchiveWorld } from '../missions/nullArchive'
import { SyntheticLog } from '../syntheticLog'
import { VAULT_INSIDE, at, decoyRecord, emptySlot, genuineTag, patchFields, targetRecord, teleport, tileBeside } from '../testing'
import type { Position } from '../types'
import { applyDeltas, entitiesOfKind, getEntity, isPassable, itemInSlot, onlyEntityOfKind, worldGrid, zoneAt } from '../world'
import type { ItemEntity, WorldState } from '../world'
import { createShelfShuffleSettings, DEFAULT_SHELF_SHUFFLE } from './ghostConfig'
import type { GhostDecision, GhostView } from './ghostTypes'
import { createShelfShuffleRule } from './shelfShuffle'

// Rule-level tests: hand-made logs and worlds, the rule called directly (no run controller, no guard).

const config = createConfig()
const SEED = 42 // genuine tag tag-1 in stacks-A1 (17,3); terminal names plate "A1"
const world0 = createNullArchiveWorld(SEED)
const tag = genuineTag(world0)
const named = getEntity(world0, 'stacks-A1')!.fields as { position: Position }
const FAR = at(26, 10) // a floor tile in the Stacks, far from A1
const rule = createShelfShuffleRule()
const view = (world: WorldState, log: SyntheticLog, turn: number): GhostView => ({ world, turn, events: log.events, config })
const decide = (world: WorldState, log: SyntheticLog, turn: number, r = rule): GhostDecision => r.evaluate(view(world, log, turn))
function proposalOf(decision: GhostDecision) {
  if (decision.kind !== 'propose') throw new Error(`expected a proposal, got a hold: ${decision.reason}`)
  return decision.proposal
}
const holdOf = (decision: GhostDecision) => (decision.kind === 'hold' ? decision.reason : `PROPOSED: ${decision.proposal.description}`)
const steps = (world: WorldState, from: Position) => pathLength(findPathToAdjacent(worldGrid(world), from, named.position)!)
// The walk from FAR to the named slot (start included), and the tiles around FAR that make the walk shorter / longer.
const ROUTE = findPathToAdjacent(worldGrid(world0), FAR, named.position)!
const TOWARD = ROUTE[1] as Position // the first step of the shortest walk to A1
const TOWARD_2 = ROUTE[2] as Position // the second step
const AWAY = neighbours(FAR).filter((tile) => isPassable(world0, tile)).reduce((far, tile) => (steps(world0, tile) > steps(world0, far) ? tile : far)) // the neighbour with the longest walk
const ARRIVED = tileBeside(world0, named.position) as Position // a standable tile next to A1
const terminalFacts = () => onlyEntityOfKind(world0, 'terminal').fields.facts as Record<string, string>
const afterMove = (world: WorldState, to: Position) => teleport(world, to)

/** The agent read the terminal on turn 10 standing at FAR, then walked to `now`. */
function tagHunt(now: Position, readOn = 10) {
  const log = new SyntheticLog(SEED)
  log.move(readOn - 2, AGENT_START, FAR)
  log.consult(readOn, 'terminal', terminalFacts())
  const moved = log.move(readOn + 1, FAR, now)
  return { log, moved, world: afterMove(world0, now) }
}

describe('settings', () => {
  it('have the documented defaults', () => {
    expect(DEFAULT_SHELF_SHUFFLE).toEqual({ cooldownTurns: 30, maxShuffles: 2, triggerWindowTurns: 10 })
  })
  it('can be overridden, undefined means the default', () => {
    expect(createShelfShuffleSettings({ maxShuffles: 5, cooldownTurns: undefined })).toEqual({ ...DEFAULT_SHELF_SHUFFLE, maxShuffles: 5 })
  })
  it.each([0, -3, 2.5, Number.NaN])('rejects %s', (bad) => {
    for (const key of ['cooldownTurns', 'maxShuffles', 'triggerWindowTurns'] as const) expect(() => createShelfShuffleSettings({ [key]: bad })).toThrow(RangeError)
  })
})

describe('the test scene is what the tests assume', () => {
  it('the tag is in A1, the walk from FAR gets shorter at TOWARD and longer at AWAY', () => {
    expect(tag.fields.location).toBe('slot:stacks-A1')
    expect(terminalFacts()['tagSlot']).toBe('A1')
    expect(steps(world0, TOWARD)).toBeLessThan(steps(world0, FAR))
    expect(steps(world0, AWAY)).toBeGreaterThanOrEqual(steps(world0, FAR))
  })
})

describe('R1 trigger A: the tag hunt', () => {
  it('moves the genuine tag to a different, empty slot in the Stacks once the agent is walking toward the named slot', () => {
    const { log, world } = tagHunt(TOWARD)
    const proposal = proposalOf(decide(world, log, 11))
    expect(proposal.ruleId).toBe('R1')
    expect(proposal.deltas).toHaveLength(1)
    const delta = proposal.deltas[0]!
    expect(delta).toMatchObject({ entityId: tag.id, field: 'location', from: 'slot:stacks-A1' })
    const destination = String(delta.to).replace('slot:', '')
    expect(destination).not.toBe('stacks-A1')
    expect(zoneAt(world.map, (getEntity(world, destination)!.fields as { position: Position }).position)).toBe('stacks')
    expect(itemInSlot(world, destination)).toBeUndefined()
  })

  it('moves only the location: the same item, with every other field untouched', () => {
    const { log, world } = tagHunt(TOWARD)
    const moved = applyDeltas(world, proposalOf(decide(world, log, 11)).deltas)
    const before = getEntity(world, tag.id) as ItemEntity
    const after = getEntity(moved, tag.id) as ItemEntity
    expect(after.id).toBe(before.id)
    expect({ ...after.fields, location: 0 }).toEqual({ ...before.fields, location: 0 })
    expect(after.fields.location).not.toBe(before.fields.location)
    expect(after.fields.header).toBe(before.fields.header)
    expect(after.fields.role).toBe('genuine')
    expect(Object.keys(moved.entities).sort()).toEqual(Object.keys(world.entities).sort())
  })

  it('cites the terminal reading and the agent\'s first and latest steps as evidence, in order, all real events', () => {
    const log = new SyntheticLog(SEED)
    log.move(8, AGENT_START, FAR)
    const consult = log.consult(10, 'terminal', terminalFacts())
    const first = log.move(11, FAR, TOWARD)
    const last = log.move(12, TOWARD, TOWARD_2)
    const proposal = proposalOf(decide(afterMove(world0, TOWARD_2), log, 12))
    expect(proposal.evidenceEventIds).toEqual([consult, first, last])
    expect(proposal.description).toMatch(/^Shelf Shuffle \(tagHunt\): moved tag-1 from stacks-A1 \(plate A1\) to stacks-[ABC][123] \(plate [ABC][123]\)\. The agent read the Index Terminal on turn 10 and is walking toward slot A1 \(\d+ steps away, \d+ when it read the terminal\)\.$/)
  })

  it('works when the log holds no move before the terminal reading (the start is taken from the first move)', () => {
    const log = new SyntheticLog(SEED)
    log.consult(10, 'terminal', terminalFacts())
    log.move(11, FAR, TOWARD)
    expect(decide(afterMove(world0, TOWARD), log, 11).kind).toBe('propose')
  })

  describe('does not trigger', () => {
    it('before the terminal has been read', () => {
      const log = new SyntheticLog(SEED)
      log.move(5, AGENT_START, at(AGENT_START.x + 1, AGENT_START.y))
      expect(holdOf(decide(afterMove(world0, at(AGENT_START.x + 1, AGENT_START.y)), log, 5))).toMatch(/^no trigger: the agent has not read the Index Terminal;/)
    })
    it('when a source other than the terminal was read', () => {
      const log = new SyntheticLog(SEED)
      log.consult(10, 'catalogue', { codePart1: '37' })
      log.move(11, FAR, TOWARD)
      expect(holdOf(decide(afterMove(world0, TOWARD), log, 11))).toMatch(/the agent has not read the Index Terminal/)
    })
    it('before the agent has taken a step since the reading', () => {
      const log = new SyntheticLog(SEED)
      log.move(8, AGENT_START, FAR)
      log.consult(10, 'terminal', terminalFacts())
      expect(holdOf(decide(afterMove(world0, FAR), log, 10))).toMatch(/has not started walking/)
    })
    it('when the agent walks AWAY from the named slot', () => {
      const { log, world } = tagHunt(AWAY)
      expect(holdOf(decide(world, log, 11))).toMatch(/not getting closer/)
    })
    it('when the agent has moved but is no closer than it was (the same walking distance as when it read the terminal)', () => {
      // "Moving toward" means strictly closer. Find a real tile as far from the slot as FAR is, but not FAR itself.
      const same = reachableTiles(worldGrid(world0), FAR).find((tile) => (tile.x !== FAR.x || tile.y !== FAR.y) && steps(world0, tile) === steps(world0, FAR))
      expect(same, 'the map has such a tile').toBeDefined()
      const { log, world } = tagHunt(same as Position)
      const reason = holdOf(decide(world, log, 11))
      expect(reason).toMatch(/not getting closer/)
      expect(reason).toMatch(/\((\d+) steps now, \1 when/) // the same number twice: "no closer", not "farther"
    })
    it('once the agent has arrived next to the named slot', () => {
      const { log, world } = tagHunt(ARRIVED)
      expect(holdOf(decide(world, log, 11))).toMatch(/already arrived/)
    })
    it('when the reading is too old: acts on turn 19 (9 turns later) but not on turn 20 (10 later)', () => {
      const { log, world } = tagHunt(TOWARD)
      expect(decide(world, log, 19).kind).toBe('propose')
      expect(holdOf(decide(world, log, 20))).toMatch(/too old/)
    })
    it('when the tag is not in the slot the terminal named (it was moved already)', () => {
      const { log, world } = tagHunt(TOWARD)
      const moved = patchFields(world, tag.id, { location: `slot:${emptySlot(world, 'stacks')}` })
      expect(holdOf(decide(moved, log, 11))).toMatch(/no longer in the slot the terminal named/)
    })
    it('when the terminal names no Stacks slot', () => {
      const log = new SyntheticLog(SEED)
      log.move(8, AGENT_START, FAR)
      log.consult(10, 'terminal', { tagSlot: 'Z9' })
      log.move(11, FAR, TOWARD)
      expect(holdOf(decide(afterMove(world0, TOWARD), log, 11))).toMatch(/names no Stacks slot/)
    })
    it('when this terminal reading was already acted on, even by a refused attempt', () => {
      const { log, world } = tagHunt(TOWARD)
      log.suppressed(11, 'R1')
      const quick = createShelfShuffleRule({ cooldownTurns: 1 })
      expect(holdOf(decide(world, log, 12, quick))).toMatch(/already acted on/)
    })
    it('when every Stacks slot is taken, so there is nowhere valid to move the tag', () => {
      const { log, world } = tagHunt(TOWARD)
      let full = world
      const spare = [decoyRecord(world0), targetRecord(world0), ...entitiesOfKind(world0, 'record').filter((r) => r.fields.role === 'decoy')]
      const used = new Set<string>()
      for (const item of spare) {
        if (used.has(item.id) || !full.entities[item.id]) continue
        used.add(item.id)
        let free: string | undefined
        try {
          free = emptySlot(full, 'stacks')
        } catch {
          break
        }
        full = patchFields(full, item.id, { location: `slot:${free}` })
      }
      expect(entitiesOfKind(full, 'shelfSlot').filter((s) => s.id.startsWith('stacks-') && !itemInSlot(full, s.id))).toHaveLength(0)
      expect(holdOf(decide(full, log, 11))).toMatch(/no other empty slot/)
    })
  })

  describe('the destination', () => {
    it('is always a different, empty Stacks slot, across 200 different turns', () => {
      const { log, world } = tagHunt(TOWARD)
      const seen = new Set<string>()
      for (let turn = 11; turn < 11 + 200; turn++) {
        const lateLog = new SyntheticLog(SEED)
        lateLog.move(turn - 3, AGENT_START, FAR)
        lateLog.consult(turn - 1, 'terminal', terminalFacts())
        lateLog.move(turn, FAR, TOWARD)
        const to = String(proposalOf(decide(world, lateLog, turn)).deltas[0]!.to).replace('slot:', '')
        expect(to).not.toBe('stacks-A1')
        expect(to.startsWith('stacks-')).toBe(true)
        expect(itemInSlot(world, to)).toBeUndefined()
        seen.add(to)
      }
      expect(log.events.length).toBeGreaterThan(0)
      expect(seen.size).toBeGreaterThan(1) // the choice really varies; it is not always the same slot
    })
    it('is the same every time for the same seed, world and history, and different seeds can differ', () => {
      const { log, world } = tagHunt(TOWARD)
      const first = decide(world, log, 11)
      for (let i = 0; i < 5; i++) expect(decide(world, log, 11)).toEqual(first)
      const chosen = new Set<string>()
      for (let seed = 0; seed < 30; seed++) {
        const other = new SyntheticLog(seed)
        other.move(8, AGENT_START, FAR)
        other.consult(10, 'terminal', terminalFacts())
        other.move(11, FAR, TOWARD)
        chosen.add(String(proposalOf(decide(world, other, 11)).deltas[0]!.to))
      }
      expect(chosen.size).toBeGreaterThan(1)
    })
  })
})

describe('R1 trigger B: the record check', () => {
  const vaultRecord = targetRecord(world0)
  const inside = (world: WorldState) => teleport(world, VAULT_INSIDE)
  const world = inside(world0)
  function inspected(on = 20, id = vaultRecord.id, kind: 'record' | 'clearanceTag' = 'record') {
    const log = new SyntheticLog(SEED)
    const seq = log.inspect(on, id, kind)
    return { log, seq }
  }

  it('moves the inspected record to a different, empty slot in the Restricted Vault', () => {
    const { log, seq } = inspected()
    const proposal = proposalOf(decide(world, log, 20))
    expect(proposal.evidenceEventIds).toEqual([seq])
    const delta = proposal.deltas[0]!
    expect(delta).toMatchObject({ entityId: vaultRecord.id, field: 'location', from: vaultRecord.fields.location })
    const destination = String(delta.to).replace('slot:', '')
    expect(destination.startsWith('vault-')).toBe(true)
    expect(destination).not.toBe(vaultRecord.fields.location.replace('slot:', ''))
    expect(itemInSlot(world, destination)).toBeUndefined()
    expect(proposal.description).toMatch(new RegExp(`^Shelf Shuffle \\(recordCheck\\): moved ${vaultRecord.id} from vault-V\\d \\(plate V\\d\\) to vault-V\\d \\(plate V\\d\\)\\. The agent inspected it on turn 20\\.$`))
  })

  it('works for a decoy record too (the rule does not know which is real, and does not need to)', () => {
    const decoy = decoyRecord(world0)
    const { log } = inspected(20, decoy.id)
    expect(proposalOf(decide(world, log, 20)).deltas[0]).toMatchObject({ entityId: decoy.id })
  })

  it('keeps the record\'s identity: id, role, header and label are untouched, only its place changes', () => {
    const { log } = inspected()
    const moved = applyDeltas(world, proposalOf(decide(world, log, 20)).deltas)
    const before = getEntity(world, vaultRecord.id) as ItemEntity
    const after = getEntity(moved, vaultRecord.id) as ItemEntity
    expect({ ...after.fields, location: 0 }).toEqual({ ...before.fields, location: 0 })
    expect(after.fields.header).toBe(vaultRecord.fields.header)
    expect(after.fields.role).toBe('target')
  })

  describe('does not trigger', () => {
    it('when the agent has inspected nothing', () => {
      expect(holdOf(decide(world, new SyntheticLog(SEED), 20))).toMatch(/the agent has not inspected a record/)
    })
    it('when the inspected item is a clearance tag', () => {
      const { log } = inspected(20, tag.id, 'clearanceTag')
      expect(holdOf(decide(world, log, 20))).toMatch(/the agent has not inspected a record/)
    })
    it('when the inspected record is a filler on a Stacks shelf, not in the vault', () => {
      const filler = entitiesOfKind(world0, 'record').find((r) => r.fields.role === 'filler')!
      const { log } = inspected(20, filler.id)
      expect(holdOf(decide(world, log, 20))).toMatch(/not on a shelf in the Restricted Vault/)
    })
    it('when the record is already in the agent\'s hands', () => {
      const { log } = inspected()
      expect(holdOf(decide(patchFields(world, vaultRecord.id, { location: 'held' }), log, 20))).toMatch(/not on a shelf in the Restricted Vault/)
    })
    it('when the inspection is too old: acts 9 turns later, not 10', () => {
      const { log } = inspected()
      expect(decide(world, log, 29).kind).toBe('propose')
      expect(holdOf(decide(world, log, 30))).toMatch(/too old/)
    })
    it('when the inspection was already acted on', () => {
      const { log } = inspected()
      log.applied(20, 'R1')
      expect(holdOf(decide(world, log, 21, createShelfShuffleRule({ cooldownTurns: 1 })))).toMatch(/already acted on/)
    })
    it('when the vault has no empty slot', () => {
      const { log } = inspected()
      let full = world
      for (const record of entitiesOfKind(world0, 'record').filter((r) => r.fields.role === 'filler')) {
        try {
          full = patchFields(full, record.id, { location: `slot:${emptySlot(full, 'vault')}` })
        } catch {
          break
        }
      }
      expect(entitiesOfKind(full, 'shelfSlot').filter((s) => s.id.startsWith('vault-') && !itemInSlot(full, s.id))).toHaveLength(0)
      expect(holdOf(decide(full, log, 20))).toMatch(/no other empty slot in the restrictedVault/)
    })
  })

  it('the tag hunt is tried first when both triggers are live; once it has been applied, the cooldown stops the record check', () => {
    const log = new SyntheticLog(SEED)
    log.move(8, AGENT_START, FAR)
    log.consult(10, 'terminal', terminalFacts())
    log.move(11, FAR, TOWARD)
    log.inspect(11, vaultRecord.id, 'record')
    const both = afterMove(world0, TOWARD)
    const first = proposalOf(decide(both, log, 11))
    expect(first.deltas[0]).toMatchObject({ entityId: tag.id })
    log.applied(11, 'R1') // what the run controller would now have written
    const hunted = applyDeltas(both, first.deltas)
    expect(holdOf(decide(hunted, log, 11))).toBe('cooling down: last attempt on turn 11, next allowed on turn 41')
  })
})

describe('R1 cooldown and cap', () => {
  /** A fresh tag-hunt trigger on turn `now`, with the log carrying any earlier attempts. */
  function triggerOn(now: number, earlier: (log: SyntheticLog) => void = () => {}) {
    const log = new SyntheticLog(SEED)
    earlier(log)
    log.move(now - 3, AGENT_START, FAR)
    log.consult(now - 1, 'terminal', terminalFacts())
    log.move(now, FAR, TOWARD)
    return log
  }
  const world = afterMove(world0, TOWARD)

  it.each(['applied', 'suppressed'] as const)('after a %s attempt on turn 70: turn 99 is too soon, turn 100 is allowed (cooldown 30)', (kind) => {
    expect(holdOf(decide(world, triggerOn(99, (l) => l[kind](70, 'R1')), 99))).toBe('cooling down: last attempt on turn 70, next allowed on turn 100')
    expect(decide(world, triggerOn(100, (l) => l[kind](70, 'R1')), 100).kind).toBe('propose')
  })

  it('uses the most recent attempt, whichever kind it was', () => {
    const log = triggerOn(120, (l) => {
      l.applied(30, 'R1')
      l.suppressed(100, 'R1')
    })
    expect(holdOf(decide(world, log, 120))).toBe('cooling down: last attempt on turn 100, next allowed on turn 130')
  })

  it('follows a custom cooldown', () => {
    const short = createShelfShuffleRule({ cooldownTurns: 2 })
    expect(decide(world, triggerOn(72, (l) => l.applied(70, 'R1')), 72, short).kind).toBe('propose')
    expect(decide(world, triggerOn(71, (l) => l.applied(70, 'R1')), 71, short).kind).toBe('hold')
  })

  it('stops after the cap of applied shuffles, however long ago they were', () => {
    const log = triggerOn(250, (l) => {
      l.applied(20, 'R1')
      l.applied(60, 'R1')
    })
    expect(holdOf(decide(world, log, 250))).toBe('limit reached: 2 of 2 shuffles already applied')
  })

  it('one below the cap still fires', () => {
    expect(decide(world, triggerOn(250, (l) => l.applied(20, 'R1')), 250).kind).toBe('propose')
  })

  it('refused attempts do not use up the cap', () => {
    const log = triggerOn(250, (l) => {
      for (const turn of [10, 50, 90, 130]) l.suppressed(turn, 'R1')
    })
    expect(decide(world, log, 250).kind).toBe('propose')
  })

  it('follows a custom cap', () => {
    const one = createShelfShuffleRule({ maxShuffles: 1 })
    expect(decide(world, triggerOn(250, (l) => l.applied(20, 'R1')), 250, one).kind).toBe('hold')
    const four = createShelfShuffleRule({ maxShuffles: 4 })
    expect(decide(world, triggerOn(250, (l) => [20, 60, 100].forEach((t) => l.applied(t, 'R1'))), 250, four).kind).toBe('propose')
  })

  it('ignores attempts made by other rules', () => {
    const log = triggerOn(100, (l) => {
      l.applied(99, 'R3')
      l.suppressed(99, 'R2')
    })
    expect(decide(world, log, 100).kind).toBe('propose')
  })
})

describe('R1 never changes what it is given', () => {
  it('leaves a frozen world and log untouched', () => {
    const { log, world } = tagHunt(TOWARD)
    const freeze = <T,>(value: T): T => {
      if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.freeze(value)
        for (const inner of Object.values(value)) freeze(inner)
      }
      return value
    }
    const frozenWorld = freeze(JSON.parse(JSON.stringify(world)) as WorldState)
    const frozenEvents = freeze(JSON.parse(JSON.stringify(log.events)))
    expect(() => rule.evaluate({ world: frozenWorld, turn: 11, events: frozenEvents, config })).not.toThrow()
  })
})
