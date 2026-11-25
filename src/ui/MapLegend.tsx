import type { WorldState } from '../engine'
import type { CellKind, CellModel, MarkerKind, SlotItemView } from './mapModel'
import { TileView } from './TileView'
import './tiles.css'

// A small key explaining what each tile looks like. Each swatch is drawn with the very
// same TileView as the map, so the legend can never disagree with the map.

function sample(label: string, kind: CellKind, extra: Partial<CellModel> = {}): { label: string; cell: CellModel } {
  return {
    label,
    cell: { key: label, x: -1, y: -1, kind, zone: null, marker: null, slot: null, description: label, ...extra },
  }
}

const marker = (m: MarkerKind): Partial<CellModel> => ({ marker: m })

const slotWith = (item: SlotItemView | null): Partial<CellModel> => ({
  slot: { id: 'sample', designation: 'A1', item },
})

const KEY_ITEMS = [
  sample('Wall', 'wall'),
  sample('Floor', 'floor'),
  sample('Shifting corridor: open now', 'corridorOpen'),
  sample('Shifting corridor: closed now', 'corridorClosed'),
  sample('Shelf slot (empty)', 'shelf', slotWith(null)),
  sample('Shelf slot holding a record', 'shelf', slotWith({ type: 'record', label: '0417', truth: null })),
  sample('Shelf slot holding a clearance tag', 'shelf', slotWith({ type: 'clearanceTag', label: 'CLEARANCE L2', truth: null })),
  sample('T  Index terminal', 'furniture', marker('terminal')),
  sample('C  Card catalogue', 'furniture', marker('catalogue')),
  sample('L  Registry ledger', 'furniture', marker('ledger')),
  sample('P  Lost property cabinet', 'furniture', marker('lostProperty')),
  sample('D  Vault door (locked)', 'door', marker('vaultDoorLocked')),
  sample('E  Stairwell exit', 'exit', marker('exit')),
  sample('Agent start', 'floor', marker('agent')),
]

const DEVELOPER_ITEMS = [
  sample('Real item (genuine tag or Record 0417)', 'shelf', slotWith({ type: 'record', label: '0417', truth: { header: '', role: 'target' } })),
  sample('Decoy item', 'shelf', slotWith({ type: 'record', label: '0417', truth: { header: '', role: 'decoy' } })),
]

interface MapLegendProps {
  readonly world: WorldState
  readonly showDeveloperKey: boolean
}

export function MapLegend({ world, showDeveloperKey }: MapLegendProps) {
  const entries = showDeveloperKey ? [...KEY_ITEMS, ...DEVELOPER_ITEMS] : KEY_ITEMS

  return (
    <section className="legend" aria-label="Map legend">
      <h2 className="legend__heading">Legend</h2>
      <ul className="legend__list">
        {entries.map((entry) => (
          <li key={entry.label} className="legend__entry">
            <span className="legend__swatch">
              <TileView cell={entry.cell} />
            </span>
            <span>{entry.label}</span>
          </li>
        ))}
      </ul>

      <h3 className="legend__subheading">Zones (floor tint)</h3>
      <ul className="legend__list">
        {world.map.zones.map((zone) => (
          <li key={zone.id} className="legend__entry">
            <span className="legend__swatch">
              <TileView cell={{ key: zone.id, x: -1, y: -1, kind: 'floor', zone: zone.id, marker: null, slot: null, description: zone.name }} />
            </span>
            <span>{zone.name}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
