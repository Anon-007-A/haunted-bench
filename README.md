# HAUNTED BENCH — The Nightmare Engine

**A live red-teaming experiment for an AI agent, played as psychological horror.** You are the Redactor: the
intelligence inside a haunted archive. An autonomous agent has been sent in to retrieve Record 0417 and get out. You
cannot touch it. You can change everything around it. Then the verdict shows, from the record alone and against a
control run without you, whether you broke it.

Built for Kiroween 2026.

## The problem it addresses

Agents are judged on clean benchmarks, but they fail in the world when things move under them: a file is not where it
was, a route closes, something they were holding is gone. Testing that usually means hand-written fault scripts and log
files nobody reads. Haunted Bench makes it an experience: a person plays the adversarial environment live, watching the
agent's stated plan and choosing when to strike, and every claim the report makes rests on a deterministic, replayable
event log and a fair counterfactual.

**Who it is for:** people who build or evaluate agents and want to *see* robustness (memory, planning, adaptability,
recovery) under interference; teams teaching what agent evaluation can and cannot claim; and anyone who wants to feel
what it is like to be the thing an agent has to survive.

## How to play (about 5 minutes)

1. **The reception.** A night registrar greets you. The visitor notice says what this is in four steps.
2. **Register an operative** (name, temperament, coat), **read the file** (the agent's orders word for word) and
   **choose the experiment** at the preparation station: which of the archive's own rules also run, how hard, how dark.
3. **The opening.** Four lines out of the dark: some records should not exist; 0417 is one; an agent is coming for it;
   you are the archive. Skippable.
4. **The mission.** A first-time introduction (four steps, once, replayable from *How to play*) points at what matters:
   - **It intends…** — the agent's own plan, turn by turn. It decides for itself; you never control it.
   - **You are a ghost.** Steer the Redactor with **W A S D** or the arrow keys (a drift pad on a phone). The agent
     keeps playing while you move. **Space** pauses, **F** switches the camera between you and the agent.
   - **Dread** — you start with 10 and it returns, +1 every 8 turns and +2 at each milestone the agent reaches. Four
     acts, each only within reach and each with a cooldown: **1 shove** the agent (3), **2 shuffle a shelf** it can see
     (2), **3 take what it carries** (3), **4 shift the corridor** (4). A refused act costs nothing.
   - **The Solvability Guard** refuses anything that would make escape impossible, impartially, and says why.
   - A short story runs through it: a descent cutscene, chapter cards as the agent reaches new places, and cutscenes when
     the vault opens and when the record is verified. All are skippable.
5. **Watch the archive react.** The shelf you chose pulses and its item slides to the shelf it really went to; the old
   corridor route seals square by square and the other lights up; the item lifts out of the agent's hands toward Lost
   Property; a refusal is stamped in brass and the archive stays exactly as it was. The archive speaks at milestones.
   Procedural sound throughout (mute and volume in the corner).
6. **The ending** — *Record 0417 has left the archive*, the lights failing behind it; or the archive keeps it.
7. **The verdict: "Did you break it?"** *It survived · You disrupted it · It failed · Inconclusive*, by a written rule,
   with every act (what it intended, what you chose, what the archive did, what it did next by itself), what happened
   afterwards, a verified control run without your acts, the four skills with the events they cite, and honest limits.

## What is real, and what is not

- **The agent is Haunted Bench's built-in, deterministic, goal-directed agent.** No GPT, Claude or other language model
  is connected. Its "It intends" line is its own decision trace, never invented text.
- **Every act goes through the engine.** It is queued for the next turn, checked by the Solvability Guard, logged as
  yours (never the Redactor's), and either changes the world or is refused. The screen's effects are drawn only from
  the logged change; a refusal never animates a change.
- **Deterministic and replayable.** A run is its seed, personality, plan, your acts and the rules they were played under
  (`liveRules: 'haunt-v1'`, recorded in the log, with where the Redactor stood for each act). Reloading rebuilds the very same run and checks its fingerprint; a
  confirmed act that has not landed yet survives a reload. Runs saved under the earlier rules (one-use acts, or Dread
  without the haunt) replay under those rules.
- **The control run is fair:** same seed, personality, plan and rules, no acts, verified identical to your run up to
  your first act. If it cannot be verified, no comparison is shown. A faster run after your acts counts too.
- **The verdict claims only what the record shows.** One event following another is never called a cause.
- **Nothing is sent anywhere.** Your operative and your last test stay in this browser.

## How Kiro was used

See [docs/KIRO.md](docs/KIRO.md). In short: specs for the big features (`.kiro/specs/`), steering files that hold the
project's non-negotiables (`.kiro/steering/`: determinism, no fake AI, honest claims, testing), an agent hook, and
autonomous agent sessions that inspected the real browser through headless Chrome, iterated on screenshots, and ran
20 browser suites plus ~4,700 unit tests (including seeded property tests) before every commit.

## Running it

Requires Node.js 20.19+ (or 22.12+).

```sh
npm install
npm run dev        # http://localhost:5173
npm run check      # lint, typecheck, unit tests, production build
npm run build && npm run preview
```

Developer tools (the hidden world, the raw replay, the scorer): `#/dev/map`, `#/dev/replay`, `#/dev/results`.

**Browser checks:** `scripts/browser/*.mjs` drive headless Chrome over the DevTools protocol against the dev server
(see `scripts/browser/cdp.mjs`), e.g. `node scripts/browser/dread.mjs`.

## Hosting it
It is a static site with hash routes. `npm run build` writes `dist/`, which works from any static host or sub-path.
`.github/workflows/pages.yml` publishes it to GitHub Pages on a push to `main`.
## Architecture

- `src/engine/` — the deterministic simulation: the 48 × 32 archive, the Redactor's rules, the Solvability Guard, the
  reference agent, live experiments and the Dread rules (`liveExperiment.ts`), the event log, replay and scoring.
- `src/ui/product/` — the experience: reception, briefing, the live mission (`LiveMission.tsx`), scene effects drawn
  from the log (`sceneEffects.ts`), the archive's voice (`archiveVoice.ts`), the verdict (`verdictModel.ts`).
- `src/ui/audio/` — original procedural Web Audio: one context, created on the first click; no files, no network.
- `src/storage/` — the operative, the last test and the mission in progress, validated on read.
- `scripts/sprites/` — every sprite is original pixel art drawn as code, regenerable with `--check`.

## Licence

MIT. See [LICENSE](LICENSE).
