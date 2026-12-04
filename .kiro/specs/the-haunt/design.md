# Design: The Haunt

- **Engine (`src/engine/liveExperiment.ts`).** `HAUNT_RULES` holds every number. `LiveCommand` carries `at`. `standing()` reports each act as available, pending, cooldown, unaffordable, far or unavailable. `dreadFromLog` derives Dread, regeneration, refunds and cooldowns from the log alone, so a reload reproduces them.
- **Reach and speed.** Checked at queue time from what the player sees (the agent's last observed square), and again at execution with 2 squares of slack, because the agent moves in between. Failure at execution is a refusal (`tooFar`, `noRoom`).
- **Compatibility.** `once-v1` and `dread-v1` are untouched. A log with no `liveRules` replays as `once-v1`. New stored fields are optional.
- **Screen (`LiveMission.tsx`).** The session lives in state; held keys drift the ghost on each tick. The scene draws the ghost, a reach ring and the effects from the logged change only.
- **Story (`story.ts`, `Cutscene.tsx`).** Chapters and cutscene triggers are pure functions of the log. Nothing in them changes a result.
- **Verification.** Seeded property tests (`liveProperties.test.ts`), `liveHaunt.test.ts`, `story.test.ts`, and the browser suites `haunt.mjs`, `story.mjs`, `perf.mjs`.
