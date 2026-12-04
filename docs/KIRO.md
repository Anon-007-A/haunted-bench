# How Kiro was used

Haunted Bench was built in Kiro through chat sessions with Kiro's agent, working directly in this repository. This
note describes what was actually done. It does not describe Kiro features that were not used.

## Kiro features used

- **Autonomous agent sessions (vibe).** Most of the build was conversational: the owner wrote a brief, the agent
  inspected the code, asked when a choice was consequential, proposed a plan and implemented it, committing one task at
  a time on a branch cut from a protected checkpoint.
- **Specs.** The final experience overhaul was run as a spec in `.kiro/specs/final-overhaul/` (requirements, design,
  tasks), so the Dread system, the story, the feedback, the sound and the first-time experience were agreed as
  requirements and a design before implementation, then ticked off. The roaming ghost was a second spec,
  `.kiro/specs/the-haunt/`.
- **Property-style tests.** `src/engine/liveProperties.test.ts` runs seeded random sequences of acts (a small
  hand-written generator, no library, no `Math.random`) and checks invariants: replay equals the live log, Dread never
  leaves 0..10, a refusal costs nothing, no act is carried out out of reach.
- **Steering.** `.kiro/steering/` holds the project's non-negotiables as always-on rules, so every later session obeys
  them without being re-told: `product.md` (the one journey, the tone, accessibility), `integrity.md` (determinism, no
  fake AI, the information boundary, honest claims) and `testing.md` (what must pass, and never weakening a test).
- **Agent hook.** `.kiro/hooks/unit-tests-on-save.json` runs the affected unit tests whenever a source file is saved,
  so a broken determinism or integrity test surfaces at once.
- **Long-session summaries.** When a conversation grew long, Kiro summarised its state, decisions and next steps, and
  work continued from the summary.

## How the work was run

- **Briefs and decisions came from the owner; the agent planned, asked and built.** For each stage the owner wrote a
  brief (the engine and product flow, then each visual stage, then the creative reboot and the game experience). The
  agent inspected the code, asked clarifying questions when a choice was consequential (for example tile scale,
  courier scale and screen scope), proposed a task plan, and then implemented it.
- **Tasks were committed one at a time, on a branch.** The visual reboot was done on
  `experiment/haunted-bench-visual-reboot`, cut from a protected checkpoint (`a24fccb`) that stayed untouched. Commits
  stage named files only. The history in `git log` is the record of the stages.
- **Protected areas were checked, not assumed.** Before each commit the agent diffed the engine, storage, replay,
  scoring, the courier art and `package.json` against the checkpoint to confirm nothing there had changed.
- **Verification ran on every stage.** `npm run check` (ESLint, TypeScript, Vitest, production build) and the browser
  checks in `scripts/browser/`, which the agent wrote and ran against a headless Chrome over the DevTools protocol:
  layout at several widths, keyboard focus, contrast, reduced motion, pixel-exact sprite drawing, the information
  boundary (nothing hidden from the agent reaches the client page), and the full client journey.
- **Visual work was judged from screenshots.** The agent captured the real page in headless Chrome, looked at the
  images (including enlarged crops), and iterated: for example it rejected a 2× courier that hid props, redrew wall caps
  that read as brick, and replaced a notice board whose two sheets read as letters.
- **Art is code.** Every sprite and tile is an original pixel grid or drawing routine in `scripts/sprites/`, generated
  to PNG by a small script with a `--check` mode, so the images can be regenerated and verified.
- **Long sessions were summarised.** When a conversation grew long, Kiro summarised it (state, decisions, constraints,
  next steps) and work continued from the summary.

## Where the agent's judgement was overruled or redirected

The owner reviewed each stage and twice redirected the work: first from a polished recording screen to a stronger art
direction, then from screen polish to an interactive experience (the reception, dialogue, dispatch and return). Those
redirections are in the commit history as separate stages.
