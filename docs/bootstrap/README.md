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

## Build process rules (trial, 2026-12-16)
Decided by the user on 2026-12-16, after the W2 spec audit found decisions missing from the flow and lots left half done. They apply while the factory is built; whether the factory product enforces them is decided after the W2 and W3 close-outs (P-36).
- **The spec is the source of truth.** The repository holds what defines what we build and how we build it: specs, rules, ADRs, waves, user needs and these process rules. A decision that changes one of them goes into the repository, not only into a chat or a session's memory.
- **Handoffs stay out of the repository.** A handoff file only frees a session's context (ADR-0069); its content is never committed. What a handoff must contain is a rule, and lives in [context-handoff.md](context-handoff.md).
- **Parallel lots, always tracked.** Lots may run in parallel. For every lot in flight the orchestrator knows what is expected, what is done and what remains: the session that runs the lot reports it, and the orchestrator's handoff carries it.
- **Every wave ends with a close-out lot.** It checks that nothing is forgotten, everything works as planned, no debt is untracked and the next wave is ready: an exit-check script, an independent audit by a session that built nothing in the wave, and a review in [reviews/](reviews/) with a GO or NO-GO signed by the user. The next wave starts only on GO (UN-23).
