# Design — Final experience overhaul

```mermaid
flowchart LR
  Log[Event log] --> Budget[dreadFromLog: spent, refunds]
  Budget --> Check[liveExperiment.check: uses and cost, then the Guard]
  Log --> FX[sceneEffects.effectOf: from StateChanged / InterventionSuppressed]
  Log --> Voice[archiveVoice.voiceLines: milestones only]
  FX --> Scene[ArchiveScene effect layer + Guard stamp + corridor diagram]
  Log --> Sound[cuesFor → soundEngine]
  Log --> Verdict[verdictModel: acts per event, Dread spent/regained, verified control]
```

## Engine
- `LiveRules = 'once-v1' | 'dread-v1'`; `DREAD_RULES` constants; `dreadFromLog(events)`; `standing()` per act
  (cost, usesLeft, reason) and Dread after reserving queued acts. `RunStarted.parameters.liveRules` only for dread-v1,
  so once-v1 logs are byte-identical to before.
- The Guard is untouched: budget checks come first, then the existing world checks; the INTERVENE step is unchanged.

## Persistence
- Optional `liveRules` on the last-run reference and the mission in progress; absent = once-v1. Pending acts persist as
  before; acts may repeat across turns, still one of each kind per turn.

## Presentation
- `LiveMission` holds the scene still for 1.6 s when an act lands so its effect is seen. Effects, captions, the Guard
  stamp, the corridor diagram and sound all come from the act's own event (by `seq`).
- Layout: the Dread gauge leads the side column above the acts (the scene stays dominant); at 390 px everything stacks.

## Decisions
- Refunds at milestones rather than over time: deterministic, legible ("the archive grows desperate"), and they reward
  saving Dread for the endgame.
- Two uses per act: repetition without letting one act dominate.
- Takes (D3) never count toward the seizure limit (only the Redactor's R5 does), so repeated takes cannot end a run.
