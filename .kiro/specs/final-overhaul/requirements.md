# Requirements — Final experience overhaul

## Introduction
The live Redactor mission worked and was honest, but three one-use buttons felt like a demo, acts changed the world
with little visible feedback, and a newcomer had to work out the mechanics alone.

## Requirements

### 1. Dread, a shared intervention budget
**User story:** As the Redactor, I want a limited budget I can spend on any act, more than once, so that choosing
*when* and *how* to interfere is a real decision.
- WHEN a mission starts THEN the player SHALL have 10 Dread.
- Acts SHALL cost: shuffle a shelf 2, take what it carries 3, shift the corridor 4; each SHALL be usable at most twice.
- A refused or not-carried-out act SHALL cost nothing; a queued act SHALL reserve its cost.
- WHEN the agent opens the vault or verifies the record THEN the archive SHALL regain 2 Dread (capped at 10).
- The budget SHALL be computed from the event log only; runs SHALL record `liveRules: 'dread-v1'`; runs without it SHALL
  replay under the original one-use rules with identical fingerprints.
- An unavailable act SHALL say why ("Not enough Dread (needs 4, you have 3).", "You have used that act twice.").

### 2. Acts the player can see and hear
- Each carried-out act SHALL be drawn in the archive from its logged change (shelf from/to, corridor sealed/opened,
  item leaving the agent's hands); a refusal SHALL draw no world change, only an impartial Guard stamp with the reason.
- Each SHALL have a distinct original sound; the Guard a dry two-tone denial.

### 3. Story
- A skippable opening under 30 seconds; the archive's voice only at logged milestones, never claiming causation;
  endings worded from the recorded outcome only.

### 4. First-time experience
- A four-step introduction shown once (remembered), replayable, keyboard operable and focus-trapped.

### 5. Sound
- Procedural Web Audio, one context created on a user gesture, mute and volume saved, fully usable muted, ambience
  stopped when the mission screen is left.

### 6. Integrity (see steering/integrity.md)
- Guard, control run, verdict rules, scoring, pending-act recovery, fingerprints and old saves unchanged in meaning.
