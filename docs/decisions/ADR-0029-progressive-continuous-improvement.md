# ADR-0029 — Continuous improvement with progressive autonomy

- Status: Accepted
- Date: 2026-12-07
- Amended by: ADR-0059

## Decision
Three adjustable levels, reached in order:
1. **Suggestion**: the factory proposes, a maintainer decides and applies (at start, after the MVP).
2. **Apply with approval** from a maintainer.
3. **Apply alone**, reserved for low-risk levers (model per agent, context size, injected rules), after N validated improvements.

Guardrails, at every level:
- **one change at a time**, versioned and reversible;
- tried on **a share of the runs** of comparable requests, with a **minimum sample**;
- **quality is a constraint, cost is the objective**: automatic rollback if quality drops (unmet AC, acceptance failures, iterations, production bugs);
- everything is logged (what, why, before and after figures, decision) and maintainers are informed.

## Consequences
- Values of N, the trial share and the minimum sample are set in Phase 1 ter.
- Never save on AC, tests, review or acceptance testing.
