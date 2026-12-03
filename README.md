# HAUNTED BENCH — The Nightmare Engine

A pixel-art psychological-horror experience built around a real AI-agent test. Haunted Bench is a fictional company that
sends an autonomous operative into a haunted archive, records everything it does, and hands you a forensic assessment
afterwards.

Built for Kiroween 2026.

## What you do

1. **Enter the night reception.** A registrar looks up from the counter. Talk to them, choose your replies, and look at
   the room: the lift, the terminal, the stopped clock, the notice board, the archive door, the file on the counter.
2. **Issue an operative.** Name it, pick a temperament (neutral, cautious, bold, methodical), and choose its coat and
   pin. Its identity card updates as you go.
3. **Read the file and design the experiment.** FILE NA-0417, THE NULL ARCHIVE: the orders given to the operative
   word for word, the Redactor's behaviours, how the test ends and what is assessed. At the preparation station you are
   the Experiment Director: pick a prepared experiment (memory under interference, the shifting wing, things taken, in
   the dark, a control with no Redactor) or set the conditions yourself: which Redactor rules are on, how hard they
   push, and how far the agent can see. The readout says what the experiment challenges, what to watch for, and what
   it cannot establish.
4. **Dispatch it.** The card is stamped, the archive lift goes down, and the mission's title comes up out of the dark.
5. **Watch the recording.** The operative explores a 48 × 32 archive of nine rooms on its own, lantern in hand: the
   Intake Hall, the Index Hall, the long aisles of the Stacks, Lost Property, the Forgotten Wing with its shifting
   corridor, the Records Hall, the Registry Office, the Restricted Vault and the Service Exit. A camera follows it; tall
   shelving blocks its sight. The Redactor moves records, rewrites labels, shuts corridors and takes things out of its
   hands. Play, pause, step, scrub, change speed, jump to the important moments, open the discovered map, and click a
   square the operative has seen to inspect it.
   You hold **one intervention**: open the Director console and shuffle the Stacks or shift the corridor at the moment
   you choose. The recording carries on from that turn under the changed conditions.
6. **Return to the reception** for the forensic report: the experiment record (your conditions; what the agent, the
   Redactor and you each did; what the agent did after your intervention; the same experiment without it), then the
   outcome, a grade, four skill scores (memory, planning, adaptability, recovery), and the recorded events every
   verdict cites.

## What is real, and what is not

- **The operative is Haunted Bench's built-in reference agent.** It decides by fixed rules; no outside AI model is
  connected, and none can be yet. Different temperaments are runs of the same agent, not different agents.
- **The test is real and deterministic.** A seeded engine runs the whole mission, with the Redactor (the "Ghost
  Director") intervening by its rules, and writes an event log. The same seed and temperament give the same run.
- **The recording is played back from that log.** It is not live: the test has finished before playback starts. It
  shows only what the operative observed; nothing hidden from it (which record is genuine, codes, headers) is shown.
- **Every experiment setting is a real engine setting** (the Redactor rules switched on, their own limits and cooldowns,
  the agent's vision radius), written into the run's log with the seed.
- **An intervention replays the experiment, it does not edit a video.** The engine plays the same seed, agent and
  conditions again with your request at that turn. Runs are deterministic and the request acts only on its own turn,
  so everything before it is identical; from there the run branches. The request is checked by the Solvability Guard,
  logged as yours (never as the Redactor's), and saved with the experiment. The agent is never told; it finds out only
  by looking. A run you intervened in is marked Director-modified, and the report names any verdict that rests on it.
- **The Redactor's figure is presentation.** The Redactor acts through the engine's rules, and every change it makes is
  in the log. The tall paper-faced figure the recording glimpses is not a creature in the simulation: it appears only
  on the turn of a real change, or when the operative next walks into the place the change concerns, and only where the
  operative could see. It never shows which item, shelf or route changed.
- **The assessment is computed from the event log alone.** The conversation at the reception is narrative: nothing
  you choose there changes a test.
- **Nothing is sent anywhere.** Your operative's details and the reference to your last test stay in this browser
  (localStorage).

## Running it

Requires Node.js 20.19 or later (or 22.12 or later), as Vite 8 does.

```sh
npm install
npm run dev        # http://localhost:5173
npm run check      # lint, typecheck, unit tests, production build
npm run build      # production build in dist/
npm run preview    # serve the production build
```

Developer tools (the hidden world, the raw replay and the scorer) are at `#/dev/map`, `#/dev/replay` and
`#/dev/results`.

### Browser checks

`scripts/browser/*.mjs` drive a headless Chrome over the DevTools protocol against the dev server and check layout,
accessibility, motion and behaviour on the real page. See `scripts/browser/cdp.mjs` for how to start the app and Chrome,
then for example `node scripts/browser/experience.mjs`.

## Art

All pixel art is original, drawn for this project as code and letter grids, and generated reproducibly:

- `node scripts/sprites/make-hq-art.mjs`: the night reception, the registrar and the archive lift.
- `node scripts/sprites/make-archive-tiles.mjs`: the Null Archive tileset.
- `node scripts/sprites/make-courier-sprites.mjs`: the hooded archive courier.

Each accepts `--check` to confirm the committed images match their source.

## Project layout

- `src/engine/`: the deterministic simulation, the Redactor, the reference agent, the event log, replay and scoring.
- `src/storage/`: the operative profile and last-run reference in localStorage, validated on read.
- `src/ui/product/`: the client experience (reception, intake, briefing, dispatch, recording, report).
- `src/ui/`: shared views, playback and the developer tools.
- `scripts/`: sprite generators and browser checks.

## Licence

MIT. See [LICENSE](LICENSE).
