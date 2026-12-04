# Kiroween 2026 submission notes
**Category:** Costume Contest (a haunted-archive horror UI with original pixel art and procedural sound). Frankenstein
and Resurrection are weaker fits.
## Project description (paste into Devpost)
Haunted Bench is a live red-teaming experiment for an AI agent, played as restrained psychological horror. You are the
Redactor, a ghost in a haunted archive. A deterministic agent has been sent in to retrieve Record 0417. Steer the ghost
with WASD, get close, and shove it, take what it carries, shuffle a shelf it can see or shift its corridor, paying with
Dread. A Solvability Guard refuses changes that would make escape impossible. Afterwards the verdict replays the same
seed without you and says, from the record alone, whether you broke it. The agent is the built-in deterministic one; no
language model is claimed.
## How Kiro was used (honest list)
Specs (`.kiro/specs/final-overhaul`, `.kiro/specs/the-haunt`), steering (`.kiro/steering`), one agent hook
(`.kiro/hooks`), long vibe sessions, and seeded property-style tests. MCP servers, powers and custom agents were not
used. Details: [KIRO.md](KIRO.md).
## For judges
`npm install && npm run dev`, open the printed URL, follow the reception. Play takes about 5 minutes. WASD to move,
1-4 for acts, Space to pause.
## Owner checklist (I cannot do these for you)
- [ ] Push to a **public** GitHub repo with the MIT licence visible and `.kiro/` committed (it is not gitignored).
- [ ] Hosted URL: enable GitHub Pages (Settings > Pages > GitHub Actions) and push to `main`, or upload `dist/` to any static host.
- [ ] Record the video from [demo-script.md](demo-script.md), under 3 minutes, upload to YouTube.
- [ ] Complete the "New Projects Only" disclosure truthfully (this repo's history starts on the dates in `git log`).
- [ ] Playtest once with sound on: feel and audio cannot be judged from automated checks.
