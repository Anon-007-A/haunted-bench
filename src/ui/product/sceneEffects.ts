import { NULL_ARCHIVE_MAP, isDirectorRule, slotIdOf } from '../../engine'
import type { CorridorLayoutId, GameEvent, ItemLocation, Position, Replay } from '../../engine'
import { ROOM_TITLES, zoneOf } from './archiveRooms'
import { feedForTurn } from './missionFeed'

// What the archive shows when one of the human's acts takes effect: drawn ONLY from the act's own logged events. A
// carried-out act (GhostIntervention) is drawn from the change it caused (its StateChanged): the item that really
// moved, from the shelf it was really on to the shelf it really went to; the corridor layout that really closed and
// the one that opened; the item that really left the agent's hands. A refused act (InterventionSuppressed) changed
// nothing, so its effect draws no change to the world at all: only the refusal, and why.

export type ItemKind = 'record' | 'clearanceTag' | 'item'

export type SceneEffect =
  | { readonly kind: 'shuffle'; readonly seq: number; readonly turn: number; readonly from: Position; readonly to: Position; readonly fromShelf: string; readonly toShelf: string; readonly item: ItemKind; readonly room: string | null }
  | { readonly kind: 'corridor'; readonly seq: number; readonly turn: number; readonly from: CorridorLayoutId; readonly to: CorridorLayoutId; readonly closing: readonly Position[]; readonly opening: readonly Position[] }
  | { readonly kind: 'take'; readonly seq: number; readonly turn: number; readonly at: Position | null; readonly item: ItemKind; readonly toward: Position }
  | { readonly kind: 'shove'; readonly seq: number; readonly turn: number; readonly from: Position; readonly to: Position }
  | { readonly kind: 'refused'; readonly seq: number; readonly turn: number; readonly act: string; readonly guard: boolean; readonly reason: string }

/** Where the Lost Property cabinet stands, from the fixed map. */
export const LOST_PROPERTY: Position = { x: 19, y: 25 }

const isPoint = (v: unknown): v is Position => typeof v === 'object' && v !== null && 'x' in v && 'y' in v
const kindOf = (replay: Replay, id: string): ItemKind => {
  const k = replay.initialWorld.entities[id]?.kind
  return k === 'record' ? 'record' : k === 'clearanceTag' ? 'clearanceTag' : 'item'
}
const shelf = (replay: Replay, location: unknown) => {
  const id = typeof location === 'string' ? slotIdOf(location as ItemLocation) : undefined
  const e = id ? replay.initialWorld.entities[id] : undefined
  return e?.kind === 'shelfSlot' ? e : undefined
}
export const NOTHING_TO_ACT_ON = new Set(['targetGone', 'nothingHeld', 'noDestination', 'noRoom', 'tooFar'])

/** The effect of the human's act logged as event `seq`, or null if that event is not one of the human's acts. */
export function effectOf(replay: Replay, seq: number): SceneEffect | null {
  const e: GameEvent | undefined = replay.events[seq]
  if (!e || e.seq !== seq || (e.type !== 'GhostIntervention' && e.type !== 'InterventionSuppressed') || !isDirectorRule(e.ruleId)) return null
  const act = e.directorCommand?.act ?? (e.ruleId === 'D1' ? 'shuffleShelf' : e.ruleId === 'D2' ? 'shiftCorridor' : 'takeCarried')
  if (e.type === 'InterventionSuppressed') {
    const line = feedForTurn(replay, e.turn).lines.find((l) => l.seq === e.seq)?.text ?? ''
    const reason = line.replace(/^Your act was refused: /, '').replace(/ Nothing changed\.$/, '')
    const guard = !(e.failedChecks.length > 0 && e.failedChecks.every((c) => NOTHING_TO_ACT_ON.has(c)))
    return { kind: 'refused', seq, turn: e.turn, act, guard, reason: reason ? reason.charAt(0).toUpperCase() + reason.slice(1) : 'The act was refused.' }
  }
  const change = (replay.turnEvents[e.turn] ?? []).find((c) => c.type === 'StateChanged' && c.causeEventId === e.seq)
  if (change?.type !== 'StateChanged') return null
  for (const c of change.changes) {
    if (c.field === 'layout' && (c.from === 'A' || c.from === 'B') && (c.to === 'A' || c.to === 'B')) {
      return { kind: 'corridor', seq, turn: e.turn, from: c.from, to: c.to, closing: NULL_ARCHIVE_MAP.corridorLayouts[c.from], opening: NULL_ARCHIVE_MAP.corridorLayouts[c.to] }
    }
    if (c.field === 'position' && isPoint(c.from) && isPoint(c.to)) return { kind: 'shove', seq, turn: e.turn, from: c.from, to: c.to }
    if (c.field === 'location' && c.from === 'held' && c.to === 'lostProperty') {
      const seen = (replay.turnEvents[e.turn] ?? []).find((o) => o.type === 'ObservationMade')
      return { kind: 'take', seq, turn: e.turn, at: seen?.type === 'ObservationMade' ? seen.observation.agentPosition : null, item: kindOf(replay, c.entityId), toward: LOST_PROPERTY }
    }
    if (c.field === 'location') {
      const from = shelf(replay, c.from)
      const to = shelf(replay, c.to)
      if (from && to) {
        const zone = zoneOf(from.fields.position.x, from.fields.position.y)
        return { kind: 'shuffle', seq, turn: e.turn, from: from.fields.position, to: to.fields.position, fromShelf: from.fields.designation, toShelf: to.fields.designation, item: kindOf(replay, c.entityId), room: zone ? ROOM_TITLES[zone].title : null }
      }
    }
  }
  return null
}

const ITEM_WORDS: Readonly<Record<ItemKind, string>> = { record: 'record', clearanceTag: 'clearance tag', item: 'item' }

/** One short line for the effect, naming what really changed (or that nothing did). */
export function effectLine(effect: SceneEffect, dread = true): { readonly title: string; readonly line: string } {
  switch (effect.kind) {
    case 'shuffle':
      return { title: 'The shelf moved', line: `The ${ITEM_WORDS[effect.item]} on shelf ${effect.fromShelf} is now on shelf ${effect.toShelf}${effect.room ? `, in ${effect.room}` : ''}.` }
    case 'corridor':
      return { title: 'The corridor shifted', line: `The ${effect.from === 'A' ? 'north' : 'south'} route through the Forgotten Wing sealed; the ${effect.to === 'A' ? 'north' : 'south'} route opened.` }
    case 'shove': {
      const n = Math.max(Math.abs(effect.to.x - effect.from.x), Math.abs(effect.to.y - effect.from.y))
      return { title: 'Thrown across the room', line: `The archive threw it ${n} square${n === 1 ? '' : 's'} from where it stood.` }
    }
    case 'take':
      return { title: 'Taken from its hands', line: `The ${ITEM_WORDS[effect.item]} it carried is in Lost Property now.` }
    case 'refused':
      return { title: effect.guard ? 'Refused · Solvability Guard' : 'Not carried out', line: `${effect.reason} The archive is unchanged.${dread ? ' Your Dread is returned.' : ' You still hold the act.'}` }
  }
}
