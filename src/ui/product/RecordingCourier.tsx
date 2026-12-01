import type { CSSProperties } from 'react'
import type { AgentLook } from '../../storage/agentProfile'
import type { AgentView } from '../agentViewModel'
import { CourierSprite } from '../sprites/CourierSprite'

// The Hooded Archive Courier on the client's recording: the agent, standing on the tile it observed itself on.
//
// What it may use, and nothing else: the agent's own observed position (from buildAgentView, which reads only the
// agent's logged observations), the client's own saved appearance (null for a restored run: the neutral courier), and
// the grid's width in tiles (a size, not a secret). It never reads the world, hidden entities or the agent's memory.
//
// It draws no position of its own: recording.css places it from these three numbers with the same whole-pixel tile
// measurement the grid's tracks use, so it always stands on the grid. South, idle: the only frame drawn so far.

interface RecordingCourierProps {
  /** Where the agent observed itself at the start of this turn; null before its first observation (turn 0). */
  readonly position: AgentView['position']
  /** The grid's width in tiles, so the courier is kept inside the board. */
  readonly columns: number
  /** The client's saved appearance; null when unknown (a restored run). */
  readonly look: AgentLook | null
}

export function RecordingCourier({ position, columns, look }: RecordingCourierProps) {
  if (position === null) return null
  const style = { '--agent-x': position.x, '--agent-y': position.y, '--grid-columns': columns } as CSSProperties
  return (
    <span className="recording-courier" style={style} aria-hidden="true" data-testid="recording-courier" data-x={position.x} data-y={position.y}>
      <CourierSprite look={look} scale={1} />
    </span>
  )
}
