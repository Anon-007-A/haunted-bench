import { useState } from 'react'
import { browserStore } from './storage/storage'
import type { KeyValueStore } from './storage/storage'
import { Entrance } from './ui/product/Entrance'
import { Briefing } from './ui/product/Briefing'
import { MissionSelect } from './ui/product/MissionSelect'
import { Registration } from './ui/product/Registration'
import type { SessionAgent } from './ui/product/registrationModel'
import { browserHashLocation, fixedHashLocation, useHashRoute } from './ui/routing/hashLocation'
import type { HashLocation } from './ui/routing/hashLocation'
import { MISSIONS } from './ui/routing/route'
import { DevTools } from './ui/shell/DevTools'
import { ProductShell } from './ui/shell/ProductShell'

// The app picks a screen from the URL hash (see ui/routing). "#/" (or no hash) is the entrance, "#/register" the
// agent registration, "#/missions" mission selection and "#/missions/null-archive" the briefing; the developer tools
// live at #/dev/map, #/dev/replay and #/dev/results. Anything else falls back to the entrance.

/** The browser's location and storage, found once. Both are null outside a browser (for example in tests). */
const BROWSER_LOCATION = browserHashLocation()
const BROWSER_STORE = typeof window === 'undefined' ? null : browserStore()

export interface AppProps {
  /** Where to read the route from. Defaults to the browser's address bar; tests pass a fixed or fake one. */
  readonly location?: HashLocation
  /** Where the agent profile is kept. Defaults to the browser's storage; null means none is available. */
  readonly store?: KeyValueStore | null
  /** For tests: an agent already registered during this visit. */
  readonly initialSession?: SessionAgent | null
}

function App({ location = BROWSER_LOCATION ?? fixedHashLocation(''), store = BROWSER_STORE, initialSession = null }: AppProps) {
  const route = useHashRoute(location)
  // The agent registered during this visit. Kept here (not only in storage) so a client whose browser refuses to save
  // can still carry on for this visit, having been told so.
  const [session, setSession] = useState<SessionAgent | null>(initialSession)

  if (route.kind === 'dev') return <DevTools tool={route.tool} />
  return (
    <ProductShell>
      {route.kind === 'register' ? (
        <Registration
          store={store}
          session={session}
          onRegistered={(registered) => {
            setSession(registered)
            location.push(MISSIONS)
          }}
        />
      ) : route.kind === 'missions' ? (
        <MissionSelect store={store} session={session} />
      ) : route.kind === 'briefing' ? (
        <Briefing store={store} session={session} />
      ) : (
        <Entrance />
      )}
    </ProductShell>
  )
}

export default App
