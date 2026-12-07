# ADR-0017 — Autonomy, without reusing mechanisms the reference abandoned

- Status: Accepted
- Date: 2026-12-06

## Context
The reference framework has scripts decide when a stage is done, but a human triggers each stage. It also abandoned several mechanisms after trying them. We keep autonomy without reusing them.

## Decision
**Autonomy**: every human trigger in the reference becomes a script trigger.

| In the reference | In the factory |
|---|---|
| The human starts each stage | The scheduler chains stages as soon as the gate passes |
| The human runs the full suite | Script, once per request (ADR-0016) |
| The human accepts spec updates | Automatic update after delivery, visible and contestable |
| The human merges | Automatic merge after green CI |
| Manual tests after delivery | E2E + post-deployment smoke test; optional manual checklist |
| The human approves screens | Unchanged: during design, the only interactive stage |

**Abandoned mechanisms the factory does not reuse**:
- a stage asking a question mid-run: it stops its story with a named defect, the others continue, and the question goes to the user's inbox;
- a contradiction settled silently by an agent;
- unlimited bug hunting after each green, and a full rebuild after a review rejection: one review, one fix round;
- an agent re-checking AC after the code: AC are proven by tests and gates;
- blocking paperwork checks (assertion counts, mock density…);
- the full suite run by an agent or on every story;
- per-story mutation testing (ADR-0014);
- screenshot-based visual checks (ADR-0015).

## Consequences
- Every future proposal is checked against this list before being accepted.
- The question framework (ADR-0020) starts from the "stop the story with a named defect" rule.
