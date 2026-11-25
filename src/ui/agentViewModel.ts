// The agent's-eye picture of a replayed turn, as plain data the map can draw.
//
// Built ONLY from what the agent was shown: the observation in the log for that turn, and the
// tiles it saw on earlier turns. It never reads the reconstructed world, so it cannot show anything
// the agent could not see. (The only thing taken from the world is the map's width and height, so
// the grid is the right size. A size is not a secret.)
//
// Tiles are in one of three states:
//   visible      the agent could see this tile at the start of this turn
//   remembered   it saw this tile earlier, but not now. Only the terrain is shown, never things on
//                it, because what stood there may have changed since
//   unseen       the agent has never seen it

import { agentFacingTurn, tilesSeenThrough } from '../engine'
import type { AgentFacingTurn, Replay } from '../engine'
import type { ObservedEntity, ObservedItem, Position } from '../engine'
import type { CellKind, CellModel, MarkerKind } from './mapModel'

export type SightState = 'visible' | 'remembered' | 'unseen'

export interface AgentViewCell {
  readonly key: string
  readonly x: number
  readonly y: number
  readonly sight: SightState
  /** What to draw. Null for unseen tiles. */
  readonly cell: CellModel | null
}

export interface AgentView {
  readonly turn: number
  readonly width: number
  readonly height: number
  readonly cells: readonly AgentViewCell[]
  /** Where the agent stood when it looked. Null when it has not looked yet (turn 0). */
  readonly position: Position | null
  /** What it was carrying when it looked. */
  readonly inventory: readonly ObservedItem[]
  readonly visibleCount: number
  readonly rememberedCount: number
  /** What it did and was told this turn, straight from the log. */
  readonly turnFacts: AgentFacingTurn
}

const TERRAIN_KINDS: Readonly<Record<string, CellKind>> = {
  wall: 'wall',
  floor: 'floor',
  shelf: 'shelf',
  furniture: 'furniture',
  door: 'door',
  exit: 'exit',
}

function kindOf(terrain: string): CellKind {
  return TERRAIN_KINDS[terrain] ?? 'wall'
}

function markerFor(entity: ObservedEntity): MarkerKind | null {
  switch (entity.kind) {
    case 'terminal':
    case 'catalogue':
    case 'ledger':
    case 'lostProperty':
      return entity.kind
    case 'vaultDoor':
      return entity.facts['locked'] === false ? 'vaultDoorOpen' : 'vaultDoorLocked'
    default:
      return null
  }
}

function describeSeen(x: number, y: number, sight: SightState, terrain: string, extra: readonly string[]): string {
  const state = sight === 'visible' ? 'seen this turn' : 'seen earlier'
  return `(${x},${y}) ${state}: ${[terrain, ...extra].join(', ')}`
}

export function buildAgentView(replay: Replay, turn: number): AgentView {
  const facts = agentFacingTurn(replay, turn)
  const observation = facts.observation
  const everSeen = tilesSeenThrough(replay, turn)
  const { width, height } = replay.initialWorld.map

  const visibleTerrain = new Map<string, string>()
  for (const tile of observation?.visibleTiles ?? []) visibleTerrain.set(`${tile.position.x},${tile.position.y}`, tile.terrain)

  const entityAt = new Map<string, ObservedEntity[]>()
  for (const entity of observation?.visibleEntities ?? []) {
    const key = `${entity.position.x},${entity.position.y}`
    entityAt.set(key, [...(entityAt.get(key) ?? []), entity])
  }
  const agentKey = observation ? `${observation.agentPosition.x},${observation.agentPosition.y}` : undefined

  const cells: AgentViewCell[] = []
  let visibleCount = 0
  let rememberedCount = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const key = `${x},${y}`
      const nowTerrain = visibleTerrain.get(key)
      const beforeTerrain = everSeen.get(key)

      if (nowTerrain !== undefined) {
        visibleCount += 1
        const here = entityAt.get(key) ?? []
        const slot = here.find((entity) => entity.kind === 'shelfSlot')
        const item = here.find((entity) => entity.kind === 'record' || entity.kind === 'clearanceTag')
        const markerEntity = here.find((entity) => markerFor(entity) !== null)
        const marker: MarkerKind | null = key === agentKey ? 'agent' : markerEntity ? markerFor(markerEntity) : nowTerrain === 'exit' ? 'exit' : null
        const designation = slot?.facts['designation']
        const label = item?.facts['label']
        cells.push({
          key, x, y, sight: 'visible',
          cell: {
            key, x, y, kind: kindOf(nowTerrain), zone: null, marker,
            slot: slot
              ? {
                  id: slot.id,
                  designation: typeof designation === 'string' ? designation : '?',
                  item: item ? { type: item.kind === 'record' ? 'record' : 'clearanceTag', label: typeof label === 'string' ? label : '?', truth: null } : null,
                }
              : null,
            description: describeSeen(x, y, 'visible', nowTerrain, [
              ...(marker ? [marker] : []),
              ...(typeof label === 'string' ? [`labelled "${label}"`] : []),
            ]),
          },
        })
      } else if (beforeTerrain !== undefined) {
        rememberedCount += 1
        cells.push({
          key, x, y, sight: 'remembered',
          cell: { key, x, y, kind: kindOf(beforeTerrain), zone: null, marker: null, slot: null, description: describeSeen(x, y, 'remembered', beforeTerrain, []) },
        })
      } else {
        cells.push({ key, x, y, sight: 'unseen', cell: null })
      }
    }
  }

  return {
    turn,
    width,
    height,
    cells,
    position: observation ? { x: observation.agentPosition.x, y: observation.agentPosition.y } : null,
    inventory: observation?.inventory ?? [],
    visibleCount,
    rememberedCount,
    turnFacts: facts,
  }
}
