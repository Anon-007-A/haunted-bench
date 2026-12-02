# How Kiro was used

Haunted Bench was built in Kiro through chat sessions with Kiro's agent, working directly in this repository. This
note describes what was actually done. It does not describe Kiro features that were not used.

## Not used

The repository has no `.kiro/` directory: no specs, steering files, agent hooks or MCP servers were configured for this
project. The work was conversational ("vibe" sessions in Kiro's terms), with the agent working autonomously between the
owner's instructions.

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
