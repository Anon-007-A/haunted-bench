// Entry of the sprite pipeline spike page (sprite-spike.html). Development only: never part of the app's build.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../styles/palette.css'
import '../styles/typography.css'
import '../styles/base.css'
import { SpriteSpike } from './SpriteSpike'

const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Root element #root was not found in sprite-spike.html')

// StrictMode mounts every component twice in development, which also checks that a double subscribe never starts a
// second preload.
createRoot(rootElement).render(
  <StrictMode>
    <SpriteSpike />
  </StrictMode>,
)
