# Requirements: The Haunt

The Redactor was three buttons and a wait. The player watched, and felt like a spectator. This spec makes the Redactor
a ghost the player steers through the archive, with attacks, a story, and no change to what the experiment may claim.

## User stories and acceptance criteria

1. **Move.** As a player I steer the Redactor with W A S D, the arrow keys, or a touch pad, while the agent keeps playing.
   - The ghost covers at most 2 squares a turn, through walls, inside the archive. The camera follows it, or the agent (F).
2. **Act where I stand.** As a player my acts depend on where I am.
   - Shuffle needs a shelf the agent can see within 3 squares. Take and shove need the agent within 2 and 3. Shift needs me within 4 of the Forgotten Wing.
   - An act I cannot reach says why, in plain words, and costs nothing.
3. **Shove.** As a player I can throw the agent up to 3 squares directly away from me (rule D4, the human's, never the Redactor's).
   - If there is no open floor behind it, the shove is refused as "no room" and costs nothing.
4. **Dread and cooldowns.** I start with 10 Dread (max 10), +1 every 8 turns, +2 when the agent opens the vault and +2 when it verifies the record.
   - Costs: shove 3, shuffle 2, take 3, shift 4. Cooldowns 25, 10, 20, 30 turns after an act that was carried out. A refusal starts none.
5. **Story.** A descent cutscene before the mission, chapter cards as the agent reaches places, cutscenes at the logged vault and stairs objectives. Every one is skippable and shorter with reduced motion. None says who caused what.
6. **Honesty is unchanged.**
   - A run is its seed, personality, plan, my timed commands (with where I stood) and the rules, recorded in `RunStarted` as `haunt-v1`.
   - Runs saved under `once-v1` and `dread-v1` keep their meaning and their screens.
   - The Solvability Guard refuses unsolvable changes, and the agent and the Guard are never tuned to flatter the player.
   - The verdict still compares with a verified control run.
7. **Accessible.** Keyboard reachable, visible focus, usable muted, no horizontal overflow at 390 px.
