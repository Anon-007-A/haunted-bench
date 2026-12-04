---
inclusion: always
---

# Testing

- `npm run check` (ESLint, TypeScript, Vitest, production build) must pass before every commit.
- Browser suites in `scripts/browser/` run against the dev server (`npx vite --strictPort --port 5179`) and headless
  Chrome on CDP port 9333: `node scripts/browser/<suite>.mjs`. Maintained suites: mission, journey, pendingAct, dread,
  redactor, verdict, results, experience, hq, missions, typography, recording, finalPolish, archiveCourier, courier,
  sprites, liveSpike.
- Tests check meaning, not labels: numbers on screen are compared with the engine computed independently in the page.
- Never delete or weaken a test to get a green run. Update a test only when the behaviour it describes was deliberately
  changed, and say so in the test.
- Distinguish infrastructure failures (leaked Chrome tabs, a stale Vite cache) from product failures; fix the cause.
- Stage named files only; keep the working tree clean; never touch `main` or `checkpoint/*` tags.
