import type { CSSProperties } from 'react'
import type { WorldState } from '../engine'
import { buildMapModel } from './mapModel'
import { TileView } from './TileView'
import './tiles.css'

interface TileGridProps {
  readonly world: WorldState
  /** Developer view: show which record and tag are real. Off by default. */
  readonly revealHidden?: boolean
}

/**
 * Draws a world as a grid of CSS squares. It is a pure "picture of the world":
 * it reads the world and never changes it. The tile size comes from the CSS
 * variable --tile-size, so the page decides how big the map is.
 */
export function TileGrid({ world, revealHidden = false }: TileGridProps) {
  const model = buildMapModel(world, { revealHidden })
  const style = { '--cols': model.width, '--rows': model.height } as CSSProperties

  return (
    <div
      className="tile-grid"
      style={style}
      role="group"
      aria-label={`Map of The Null Archive, ${model.width} by ${model.height} tiles, corridor layout ${model.activeLayout}`}
      data-layout={model.activeLayout}
    >
      {model.cells.map((cell) => (
        <TileView key={cell.key} cell={cell} />
      ))}
    </div>
  )
}
