import { describe, expect, it } from 'vitest'
import { NULL_ARCHIVE_MAP, buildReplay, createBuiltInAgent, createNullArchiveWorld, onlyEntityOfKind, runMission } from '../engine'
import type { Replay, WorldState } from '../engine'
import { allItems } from '../engine/testing'
import { buildAgentView } from './agentViewModel'

function replayFor(seed: number): Replay {
  const result = runMission({ seed, agent: createBuiltInAgent() })
  const built = buildReplay(createNullArchiveWorld(seed), result.events)
  if (!built.ok) throw new Error(built.problems.join('; '))
  return built.replay
}

const replay = replayFor(42)
const { width: MAP_W, height: MAP_H } = NULL_ARCHIVE_MAP
const AREA = MAP_W * MAP_H
// A floor tile deep inside the Restricted Vault (48x32 map), straight south of the vault door (43,19).
const VAULT_INTERIOR = { x: 43, y: 27 }

describe('the agent\'s view on turn 0', () => {
  const view = buildAgentView(replay, 0)

  it('is entirely unseen: the agent has not looked yet', () => {
    expect(view.cells).toHaveLength(AREA)
    expect(view.cells.every((cell) => cell.sight === 'unseen' && cell.cell === null)).toBe(true)
    expect(view.visibleCount).toBe(0)
    expect(view.rememberedCount).toBe(0)
    expect(view.position).toBeNull()
    expect(view.inventory).toEqual([])
    expect(view.turnFacts.observation).toBeNull()
  })
})

describe('the agent\'s view on a turn', () => {
  const turn = 12
  const view = buildAgentView(replay, turn)
  const observation = view.turnFacts.observation!

  it('covers the whole map, row by row, each tile in exactly one state', () => {
    expect(view.width).toBe(MAP_W)
    expect(view.height).toBe(MAP_H)
    expect(view.cells).toHaveLength(AREA)
    view.cells.forEach((cell, index) => {
      expect(cell.x).toBe(index % MAP_W)
      expect(cell.y).toBe(Math.floor(index / MAP_W))
    })
    expect(view.visibleCount + view.rememberedCount + view.cells.filter((cell) => cell.sight === 'unseen').length).toBe(AREA)
  })

  it('shows as visible exactly the tiles in the logged observation, with the terrain it logged', () => {
    const logged = new Map(observation.visibleTiles.map((tile) => [`${tile.position.x},${tile.position.y}`, tile.terrain]))
    expect(view.visibleCount).toBe(logged.size)
    for (const cell of view.cells) {
      if (cell.sight !== 'visible') continue
      expect(logged.has(cell.key)).toBe(true)
      const expectedKind = logged.get(cell.key) === 'wall' ? 'wall' : logged.get(cell.key)
      expect(cell.cell?.kind).toBe(expectedKind)
    }
  })

  it('puts the agent where the log says it stood, and lists what it carried', () => {
    expect(view.position).toEqual(observation.agentPosition)
    const agentCells = view.cells.filter((cell) => cell.cell?.marker === 'agent')
    expect(agentCells).toHaveLength(1)
    expect(agentCells[0]).toMatchObject({ x: observation.agentPosition.x, y: observation.agentPosition.y })
    expect(view.inventory).toEqual(observation.inventory)
  })

  it('shows tiles seen earlier as remembered, with terrain only: no things, no shelf contents', () => {
    const remembered = view.cells.filter((cell) => cell.sight === 'remembered')
    expect(remembered.length).toBeGreaterThan(0)
    expect(view.rememberedCount).toBe(remembered.length)
    for (const cell of remembered) {
      expect(cell.cell?.marker).toBeNull()
      expect(cell.cell?.slot).toBeNull()
    }
  })

  it('has never-seen tiles drawn as nothing at all', () => {
    const unseen = view.cells.filter((cell) => cell.sight === 'unseen')
    expect(unseen.length).toBeGreaterThan(0)
    for (const cell of unseen) expect(cell.cell).toBeNull()
  })

  it('shows the label on a shelf item and the shelf plate, and nothing else about it', () => {
    const near = buildAgentView(replay, 30) // somewhere in the Stacks
    const slots = near.cells.flatMap((cell) => (cell.cell?.slot ? [cell.cell.slot] : []))
    for (const slot of slots) {
      expect(slot.designation).toMatch(/^[A-C][1-3]$|^V[1-5]$/)
      if (slot.item) {
        expect(Object.keys(slot.item).sort()).toEqual(['label', 'truth', 'type'])
        expect(slot.item.truth).toBeNull() // no header, no role: the agent has not inspected it
      }
    }
  })
})

describe('what the agent sees grows as the run goes on', () => {
  it('the number of remembered plus visible tiles never goes down', () => {
    let previous = 0
    for (let turn = 0; turn <= replay.lastTurn; turn++) {
      const view = buildAgentView(replay, turn)
      const known = view.visibleCount + view.rememberedCount
      expect(known).toBeGreaterThanOrEqual(previous)
      previous = known
    }
  })

  it('the vault interior is unseen until the door opens, and seen afterwards', () => {
    const unlockTurn = replay.events.find((event) => event.type === 'FeedbackGiven' && event.feedback.kind === 'doorUnlocked')?.turn ?? 0
    const inside = (turn: number) => buildAgentView(replay, turn).cells.find((cell) => cell.x === VAULT_INTERIOR.x && cell.y === VAULT_INTERIOR.y)?.sight
    expect(inside(unlockTurn - 1)).toBe('unseen')
    expect(['visible', 'remembered']).toContain(buildAgentView(replay, replay.lastTurn).cells.find((cell) => cell.x === VAULT_INTERIOR.x && cell.y === VAULT_INTERIOR.y)?.sight)
  })
})

describe('it is built from the agent\'s own log, never from the reconstructed world', () => {
  const normal = buildAgentView(replay, 40)

  it('is exactly the same when every rebuilt world is replaced with nonsense', () => {
    const poisoned: Replay = { ...replay, worlds: replay.worlds.map(() => ({ map: replay.initialWorld.map, entities: { x: 'garbage' } }) as unknown as WorldState) }
    expect(buildAgentView(poisoned, 40)).toEqual(normal)
  })

  it('is exactly the same when the starting world has no objects at all (only its size is used)', () => {
    const bare: Replay = { ...replay, initialWorld: { map: replay.initialWorld.map, entities: {} } }
    expect(buildAgentView(bare, 40)).toEqual(normal)
  })

  it('changes when the logged observation changes (so it really is the log it follows)', () => {
    const events = JSON.parse(JSON.stringify(replay.events)) as typeof replay.events
    const obs = events.find((event) => event.type === 'ObservationMade' && event.turn === 40)
    if (obs?.type !== 'ObservationMade') throw new Error('no observation')
    ;(obs.observation as unknown as { visibleTiles: unknown[] }).visibleTiles = []
    const rebuilt = buildReplay(createNullArchiveWorld(42), events)
    if (!rebuilt.ok) throw new Error('refused')
    expect(buildAgentView(rebuilt.replay, 40).visibleCount).toBe(0)
  })

  it.each([3141592653, 2718281828, 1618033988])('never contains a header, the code, the seed or a role (seed %i)', (seed) => {
    const run = replayFor(seed)
    const world = createNullArchiveWorld(seed)
    const secrets = [...allItems(world).map((item) => item.fields.header), onlyEntityOfKind(world, 'vaultDoor').fields.code, String(seed)]
    for (let turn = 0; turn <= run.lastTurn; turn += 3) {
      const view = buildAgentView(run, turn)
      // The map and the inventory (everything drawn from the log's observation) must hold no secret.
      const drawn = JSON.stringify({ cells: view.cells, inventory: view.inventory, position: view.position })
      for (const secret of secrets) expect(drawn, `turn ${turn} drew ${secret}`).not.toContain(secret)
      expect(drawn).not.toMatch(/genuine|decoy|"target"|filler|"role"/)
    }
  })

  it('is the same every time it is built', () => {
    expect(buildAgentView(replay, 40)).toEqual(buildAgentView(replay, 40))
  })
})
