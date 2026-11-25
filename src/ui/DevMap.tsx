import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { MAX_SEED, corridorLayout, createNullArchiveWorld, validateNullArchiveWorld } from '../engine'
import type { CorridorLayoutId } from '../engine'
import { MapLegend } from './MapLegend'
import { TileGrid } from './TileGrid'
import { LAYOUT_IDS, worldWithLayout } from './mapModel'
import { parseSeed } from './seedInput'
import './devMap.css'

// The developer map viewer (Task 4). A simple inspection page, not the final product UI.
//
// What it shows: the world the engine builds from a seed. What it never does: change the
// engine. "Force layout" only looks at the same world with the other corridor layout
// switched on, using the engine's normal change mechanism on a copy.

type LayoutChoice = 'seed' | CorridorLayoutId

const DEFAULT_SEED = 42

export function DevMap() {
  const [seed, setSeed] = useState(DEFAULT_SEED)
  const [seedText, setSeedText] = useState(String(DEFAULT_SEED))
  const [layoutChoice, setLayoutChoice] = useState<LayoutChoice>('seed')
  const [revealHidden, setRevealHidden] = useState(false)

  // The world exactly as the engine generates it for this seed.
  const seedWorld = useMemo(() => createNullArchiveWorld(seed), [seed])
  // The world we display: the same one, or a copy with a layout forced for inspection.
  const world = useMemo(() => (layoutChoice === 'seed' ? seedWorld : worldWithLayout(seedWorld, layoutChoice)), [seedWorld, layoutChoice])
  const problems = useMemo(() => validateNullArchiveWorld(world), [world])

  const seedLayout = corridorLayout(seedWorld)
  const shownLayout = corridorLayout(world)
  const parsed = parseSeed(seedText)

  function applySeed(next: number) {
    setSeed(next)
    setSeedText(String(next))
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (parsed.ok) applySeed(parsed.seed)
  }

  return (
    <main className="dev-map">
      <header className="dev-map__header">
        <h1 className="dev-map__title">HAUNTED BENCH</h1>
        <p className="dev-map__subtitle">Developer map viewer · THE NULL ARCHIVE · placeholder tiles</p>
      </header>

      <div className="dev-map__body">
        <div className="dev-map__board">
          <TileGrid world={world} revealHidden={revealHidden} />
        </div>

        <aside className="dev-map__panel">
          <form className="panel-block" onSubmit={handleSubmit}>
            <label className="panel-block__title" htmlFor="seed-input">
              Seed
            </label>
            <div className="seed-row">
              <button type="button" onClick={() => applySeed(seed - 1)} disabled={seed <= 0} aria-label="Previous seed">
                −
              </button>
              <input
                id="seed-input"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={seedText}
                onChange={(event) => setSeedText(event.target.value)}
                aria-invalid={!parsed.ok}
                aria-describedby="seed-help"
              />
              <button type="button" onClick={() => applySeed(seed + 1)} disabled={seed >= MAX_SEED} aria-label="Next seed">
                +
              </button>
              <button type="submit" disabled={!parsed.ok}>
                Generate
              </button>
            </div>
            <p id="seed-help" className={parsed.ok ? 'hint' : 'hint hint--error'} role={parsed.ok ? undefined : 'alert'}>
              {parsed.ok ? `Same seed, same world, every time. Range 0 to ${MAX_SEED}.` : parsed.message}
            </p>
          </form>

          <fieldset className="panel-block">
            <legend className="panel-block__title">Corridor layout</legend>
            <label className="choice">
              <input type="radio" name="layout" checked={layoutChoice === 'seed'} onChange={() => setLayoutChoice('seed')} />
              Use the seed's own layout ({seedLayout})
            </label>
            {LAYOUT_IDS.map((id) => (
              <label key={id} className="choice">
                <input type="radio" name="layout" checked={layoutChoice === id} onChange={() => setLayoutChoice(id)} />
                Force layout {id} {id === 'A' ? '(north route)' : '(south route)'}
              </label>
            ))}
            <p className="hint">Forcing only changes what you are looking at. The seed still generates the same world.</p>
          </fieldset>

          <section className="panel-block" aria-label="World details">
            <h2 className="panel-block__title">This world</h2>
            <dl className="facts">
              <dt>Seed</dt>
              <dd>{seed}</dd>
              <dt>Seed's own layout</dt>
              <dd>{seedLayout}</dd>
              <dt>Layout shown</dt>
              <dd>
                {shownLayout}
                {layoutChoice === 'seed' ? '' : ' (forced)'}
              </dd>
              <dt>World check</dt>
              <dd className={problems.length === 0 ? 'ok' : 'bad'}>{problems.length === 0 ? 'Valid' : `${problems.length} problem(s)`}</dd>
            </dl>
            {problems.length > 0 && (
              <ul className="problems">
                {problems.slice(0, 5).map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            )}
          </section>

          <label className="choice choice--dev">
            <input type="checkbox" checked={revealHidden} onChange={(event) => setRevealHidden(event.target.checked)} />
            Developer view: reveal which items are real
          </label>
          {revealHidden && <p className="hint">This shows hidden truth that the agent can never see. Hover a shelf for headers.</p>}

          <MapLegend world={world} showDeveloperKey={revealHidden} />
        </aside>
      </div>
    </main>
  )
}
