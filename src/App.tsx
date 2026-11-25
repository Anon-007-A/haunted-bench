import { useState } from 'react'
import { DevMap } from './ui/DevMap'
import { RunResults } from './ui/RunResults'
import { RunViewer } from './ui/RunViewer'
import './ui/replay.css'

// For now the app is a small set of tools. The real flow (Landing, Intake, Briefing, Run, Results) arrives
// in Task 16; until then the results screen (Task 15) is its own tab. The map inspector still opens first.
type Tool = 'map' | 'replay' | 'results'

function App() {
  const [tool, setTool] = useState<Tool>('map')
  return (
    <>
      <nav className="app-nav" aria-label="Developer tools">
        <button type="button" onClick={() => setTool('map')} aria-current={tool === 'map' ? 'page' : undefined}>
          Map inspector
        </button>
        <button type="button" onClick={() => setTool('replay')} aria-current={tool === 'replay' ? 'page' : undefined}>
          Run replay
        </button>
        <button type="button" onClick={() => setTool('results')} aria-current={tool === 'results' ? 'page' : undefined}>
          Run results
        </button>
      </nav>
      {tool === 'map' ? <DevMap /> : tool === 'replay' ? <RunViewer /> : <RunResults />}
    </>
  )
}

export default App
