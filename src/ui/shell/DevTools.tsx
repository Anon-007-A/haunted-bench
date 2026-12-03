import { DevMap } from '../DevMap'
import { RunResults } from '../RunResults'
import { RunViewer } from '../RunViewer'
import { LiveSpike } from '../LiveSpike'
import { DEV_TOOLS, DEV_TOOL_LABELS, hashFor } from '../routing/route'
import type { DevTool } from '../routing/route'
import '../replay.css'

// The developer tools, as they were before routing: the same three pages under the same tab bar. Each tab is now a
// link to its own address (#/dev/map, #/dev/replay, #/dev/results), so the tools can be bookmarked and the browser's
// back button moves between them. Switching tabs starts the tool fresh, as switching did before.

export function DevTools({ tool }: { readonly tool: DevTool }) {
  return (
    <>
      <nav className="app-nav" aria-label="Developer tools">
        {DEV_TOOLS.map((id) => (
          <a key={id} href={hashFor({ kind: 'dev', tool: id })} aria-current={tool === id ? 'page' : undefined}>
            {DEV_TOOL_LABELS[id]}
          </a>
        ))}
        <a className="app-nav__exit" href={hashFor({ kind: 'entrance' })}>
          Leave developer tools
        </a>
      </nav>
      {tool === 'map' ? <DevMap /> : tool === 'replay' ? <RunViewer /> : tool === 'live' ? <LiveSpike /> : <RunResults />}
    </>
  )
}
