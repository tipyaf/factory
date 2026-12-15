# Bootstrap: how the factory is built

The factory is built by waves, with autonomy earned step by step, and it obeys its own rules from the first line of code (design principle 8). This folder is the bootstrap SDD.

| File | Content |
|---|---|
| [01-autonomy-ladder.md](01-autonomy-ladder.md) | Levels L0–L4, promotion and demotion (ADR-0052), engine switch (ADR-0057) |
| [02-spec-format.md](02-spec-format.md) | `.factory/` layout, request and story files, AC, checklists, rules, state records, playbooks, agent output files (ADR-0054, ADR-0055, ADR-0062, ADR-0064) |
| [03-waves.md](03-waves.md) | Waves W0–W6, their lots and exit criteria (ADR-0053, ADR-0056) |
| [04-user-needs.md](04-user-needs.md) | User needs and orchestrator proposals, input for future specs |
| [context-handoff.md](context-handoff.md) | Handoff file checklist and template, for a session that clears its context (ADR-0069) |
| [reviews/](reviews/) | Wave reviews: [W0](reviews/W0.md), [W1](reviews/W1.md), [W2 (draft)](reviews/W2-review-draft.md) |

The specs of the current wave live in [`/.factory/requests`](../../.factory/requests).

## Rules that apply from L0
- Specs before tests, tests before code. Every AC has at least one test that names its ID.
- The code author never edits a test; a wrong test is disputed and fixed by the test author (ADR-0011).
- Scripts decide when a step is done; an agent's claim is never enough (ADR-0001).
- Every run is measured from the first one (ADR-0005).
- Spec files hold content only. Progress (step, status, gate results, runs) lives in state records, so changing a status never changes a fingerprint.
