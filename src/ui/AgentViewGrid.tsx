import type { CSSProperties } from 'react'
import type { AgentView } from './agentViewModel'
import { TileView } from './TileView'
import './tiles.css'
import './replay.css'

/**
 * What the agent could see at the start of a turn, drawn with the same tile look as the map
 * inspector. Tiles it has never seen are blank. Tiles it saw earlier are dimmed and show only
 * terrain. Nothing here comes from the reconstructed world, only from the agent's own logged view.
 */
export function AgentViewGrid({ view }: { readonly view: AgentView }) {
  const style = { '--cols': view.width, '--rows': view.height } as CSSProperties
  return (
    <div
      className="tile-grid agent-grid"
      style={style}
      role="group"
      aria-label={`The agent's view at the start of turn ${view.turn}: ${view.visibleCount} tiles in sight, ${view.rememberedCount} seen earlier`}
      data-visible={view.visibleCount}
      data-remembered={view.rememberedCount}
    >
      {view.cells.map((entry) =>
        entry.cell === null ? (
          <div key={entry.key} className="tile tile--unseen" data-sight="unseen" data-x={entry.x} data-y={entry.y} title={`(${entry.x},${entry.y}) never seen`} />
        ) : (
          <div key={entry.key} className={`agent-cell agent-cell--${entry.sight}`} data-sight={entry.sight}>
            <TileView cell={entry.cell} />
          </div>
        ),
      )}
    </div>
  )
}
