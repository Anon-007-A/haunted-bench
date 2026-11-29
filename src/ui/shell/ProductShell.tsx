import type { ReactNode } from 'react'
import { DEV_TOOLS, DEV_TOOL_LABELS, hashFor } from '../routing/route'
import './shell.css'

// The client-facing frame: the company name, the page's content, and a quiet footer with the way into the developer
// tools. Kept plain on purpose: each screen brings its own look.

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
