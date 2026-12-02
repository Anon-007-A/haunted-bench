import type { AgentLook } from '../../storage/agentProfile'
import type { CellKind, CellModel, MarkerKind } from '../mapModel'
import { TileView } from '../TileView'
import { CourierSprite } from '../sprites/CourierSprite'

// The key to the recording's map: what each square on it means. Every swatch is drawn by the map's own tile code
// (TileView), so it looks exactly like the map. It lists only what the client's map can show: the kinds of terrain and
// objects the agent's own view draws, how tiles look when seen now, seen earlier or never seen, and the agent itself.
// It is fixed: it says nothing about this run, so it cannot give anything away.

const cell = (kind: CellKind, marker: MarkerKind | null = null, item: 'record' | 'clearanceTag' | null = null): CellModel => ({
  key: 'legend',
  x: 0,
  y: 0,
  kind,
  zone: null,
  marker,
  slot: item ? { id: 'legend', designation: 'A1', item: { type: item, label: '', truth: null } } : null,
  description: '',
})

const TERRAIN: readonly { readonly label: string; readonly cell: CellModel }[] = [
  { label: 'Floor', cell: cell('floor') },
  { label: 'Wall', cell: cell('wall') },
  { label: 'Shelf', cell: cell('shelf') },
  { label: 'Desk or cabinet', cell: cell('furniture') },
  { label: 'Doorway', cell: cell('door') },
  { label: 'Exit (E)', cell: cell('exit', 'exit') },
]

const OBJECTS: readonly { readonly label: string; readonly cell: CellModel }[] = [
  { label: 'Index Terminal (T)', cell: cell('floor', 'terminal') },
  { label: 'Card Catalogue (C)', cell: cell('floor', 'catalogue') },
  { label: 'Registry Ledger (L)', cell: cell('floor', 'ledger') },
  { label: 'Lost Property (P)', cell: cell('floor', 'lostProperty') },
  { label: 'Vault door, locked (D) / open (d)', cell: cell('floor', 'vaultDoorLocked') },
  { label: 'A record on a shelf', cell: cell('shelf', null, 'record') },
  { label: 'A clearance tag on a shelf', cell: cell('shelf', null, 'clearanceTag') },
]

function Swatch({ model, sight = 'visible' }: { readonly model: CellModel; readonly sight?: 'visible' | 'remembered' }) {
  return (
    <span className="recording-legend__swatch" aria-hidden="true">
      <span className={`agent-cell agent-cell--${sight}`}>
        <TileView cell={model} />
      </span>
    </span>
  )
}

export function RecordingLegend({ look }: { readonly look: AgentLook | null }) {
  return (
    <details className="recording-legend" open data-testid="recording-legend">
      <summary className="recording-legend__title">Map key</summary>
      <ul className="recording-legend__list">
        <li className="recording-legend__entry recording-legend__entry--agent">
          <span className="recording-legend__courier" aria-hidden="true">
            <CourierSprite look={look} scale={1} />
          </span>
          <span className="recording-legend__circle">
            <Swatch model={cell('floor', 'agent')} />
          </span>
          The agent, as the hooded courier (a light circle on small screens)
        </li>
        {[...TERRAIN, ...OBJECTS].map((entry) => (
          <li key={entry.label} className="recording-legend__entry">
            <Swatch model={entry.cell} />
            {entry.label}
          </li>
        ))}
        <li className="recording-legend__entry">
          <Swatch model={cell('floor')} sight="remembered" />
          Seen earlier, not now (dimmed; things on it may have moved)
        </li>
        <li className="recording-legend__entry">
          <span className="recording-legend__swatch" aria-hidden="true">
            <span className="tile tile--unseen" />
          </span>
          Never seen by the agent
        </li>
      </ul>
    </details>
  )
}
