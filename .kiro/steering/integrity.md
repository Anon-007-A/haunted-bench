---
inclusion: always
---

# Integrity rules (non-negotiable)

Haunted Bench is an honest experiment dressed as horror. Presentation may be dramatic; claims may not.

- **Deterministic.** A run is its seed, personality, plan, the human's timed commands and the live rules
  (`liveRules`, recorded in `RunStarted`). `resimulate` must reproduce the log event for event; saved runs are
  verified by fingerprint (`hashLog`). Never use `Math.random` in the engine or for anything that affects a run.
- **Old saves keep their meaning.** New stored fields are optional; absent means the old behaviour (a log without
  `liveRules` replays under `once-v1`). Never reinterpret an old record.
- **No fake AI.** The agent is the built-in deterministic agent. Never claim an LLM. "It intends" comes only from the
  agent's own decision trace.
- **The information boundary holds.** Nothing hidden from the agent (which record is genuine, codes, headers, ids) is
  shown on client pages or given to the agent.
- **Attribution.** The human's acts are D-rules (D1–D3), never the Redactor's. A Guard refusal is a refusal: it costs no
  Dread, is never animated as a world change, and is counted apart in the verdict.
- **No false causation.** The verdict and the story claim cause only where the verified control run shows it. A
  sequence of events is reported as a sequence.
- **Never tune the agent or the Guard to make the human look effective.**
