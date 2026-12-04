import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  // Relative asset paths and hash routes: the build works from any static host or sub-path (GitHub Pages included).
  base: './',
  plugins: [react()],
  test: {
    // The engine is plain TypeScript, so tests run in a plain Node environment.
    // (UI component tests can opt in to a browser-like environment later.)
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
    // Whole-mission runs on the 48 x 32 archive take several hundred turns; many tests play
    // dozens of them, which can pass 5 s when the whole suite runs in parallel.
    testTimeout: 60_000,
  },
})
