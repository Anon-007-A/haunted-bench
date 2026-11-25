import type { CellModel, MarkerKind } from './mapModel'

// One square of the map. It only translates a CellModel into HTML and CSS class names.
// All colours and shapes are in tiles.css, so changing the look never touches this file
// or the engine.

/** Short text shown on a marker. The agent is drawn as a circle, so it has no text. */
const MARKER_GLYPH: Readonly<Record<MarkerKind, string>> = {
  agent: '',
  terminal: 'T',
  catalogue: 'C',
  ledger: 'L',
  lostProperty: 'P',
  vaultDoorLocked: 'D',
  vaultDoorOpen: 'd',
  exit: 'E',
}

export function TileView({ cell }: { cell: CellModel }) {
  const classes = ['tile', `tile--${cell.kind}`]
  const item = cell.slot?.item ?? null

  return (
    <div
      className={classes.join(' ')}
      title={cell.description}
      data-x={cell.x}
      data-y={cell.y}
      data-kind={cell.kind}
      data-zone={cell.zone ?? undefined}
      data-marker={cell.marker ?? undefined}
    >
      {cell.slot && <span className="tile__slot">{cell.slot.designation}</span>}
      {item && (
        <span
          className={[
            'tile__item',
            `tile__item--${item.type}`,
            item.truth && (item.truth.role === 'target' || item.truth.role === 'genuine') ? 'tile__item--real' : '',
            item.truth && item.truth.role === 'decoy' ? 'tile__item--decoy' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          data-item-type={item.type}
        />
      )}
      {cell.marker && (
        <span className={`tile__marker tile__marker--${cell.marker}`} data-marker-kind={cell.marker}>
          {MARKER_GLYPH[cell.marker]}
        </span>
      )}
    </div>
  )
}
