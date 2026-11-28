import type { ReactNode } from 'react'
import { DEV_TOOLS, DEV_TOOL_LABELS, hashFor } from '../routing/route'
import './shell.css'

// The client-facing frame: the company name, the page's content, and a quiet footer with the way into the developer
// tools. Deliberately plain for now; the look and the client screens arrive in later steps.

export function ProductShell({ children }: { readonly children: ReactNode }) {
  return (
    <div className="shell">
      <header className="shell__header">
        <a className="shell__brand" href={hashFor({ kind: 'entrance' })}>
          HAUNTED BENCH
        </a>
      </header>
      <main className="shell__main">{children}</main>
      <footer className="shell__footer">
        <nav aria-label="Developer tools">
          <span className="shell__footer-label">Developer tools:</span>{' '}
          {DEV_TOOLS.map((tool, index) => (
            <span key={tool}>
              {index > 0 && ' · '}
              <a href={hashFor({ kind: 'dev', tool })}>{DEV_TOOL_LABELS[tool]}</a>
            </span>
          ))}
        </nav>
      </footer>
    </div>
  )
}

/** Stands in for the client screens until they are built. Says so plainly. */
export function EntrancePlaceholder() {
  return (
    <section className="shell__placeholder" aria-label="Entrance" data-testid="entrance-placeholder">
      <p className="shell__placeholder-title">The entrance is not built yet.</p>
      <p className="hint">This is where the client journey will begin. Until then, the developer tools below are the working parts of the app.</p>
    </section>
  )
}
