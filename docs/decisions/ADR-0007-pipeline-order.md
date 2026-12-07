# ADR-0007 — Pipeline order: architect before specs, acceptance testing before the PR

- Status: Accepted
- Date: 2026-12-06

## Decision
Order: **Design → Breakdown → Architecture → Specs + AC → Code (loop) → Acceptance testing → PR/CI → Deployment**.
- **Architect** after the functional breakdown, before specs: sets modules, contracts and technical dependencies; specs include their plan.
- **New application**: structural choices (stack, hosting, recurring costs) are proposed by the architect **during design** and validated by the human.
- **Acceptance testing** in the sandbox before the PR: the dev loop fixes issues without CI round trips. CI replays the tests as a gate.
- **Deployment** followed by a smoke test; failure → rollback (ADR-0032).

## Consequences
- The breakdown stays driven by business value; the architect may refine it (dependencies, parallelism) without rewriting it.
- The specs input contract includes the architecture plan validated by the gate (ADR-0001).
