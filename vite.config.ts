import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  test: {
    // The engine is plain TypeScript, so tests run in a plain Node environment.
    // (UI component tests can opt in to a browser-like environment later.)
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
  },
})
