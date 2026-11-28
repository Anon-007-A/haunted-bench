import { browserHashLocation, fixedHashLocation, useHashRoute } from './ui/routing/hashLocation'
import type { HashLocation } from './ui/routing/hashLocation'
import { DevTools } from './ui/shell/DevTools'
import { EntrancePlaceholder, ProductShell } from './ui/shell/ProductShell'

// The app picks a screen from the URL hash (see ui/routing). "#/" (or no hash) is the client-facing product; the
// developer tools live at #/dev/map, #/dev/replay and #/dev/results. Anything else falls back to the entrance.

/** The browser's location, made once so its subscription stays the same between renders. Null outside a browser. */
const BROWSER_LOCATION = browserHashLocation()

export interface AppProps {
  /** Where to read the route from. Defaults to the browser's address bar; tests pass a fixed or fake one. */
  readonly location?: HashLocation
}

function App({ location = BROWSER_LOCATION ?? fixedHashLocation('') }: AppProps) {
  const route = useHashRoute(location)
  if (route.kind === 'dev') return <DevTools tool={route.tool} />
  return (
    <ProductShell>
      <EntrancePlaceholder />
    </ProductShell>
  )
}

export default App
