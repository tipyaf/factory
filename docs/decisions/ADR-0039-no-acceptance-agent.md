# ADR-0039 — No dedicated acceptance agent

- Status: Accepted
- Date: 2026-12-07
- Amends: ADR-0003

## Decision
The "acceptance testing" agent is removed. E2E journeys are written by the test author, executed and attributed to stories by scripts, fixed by the developer (disputes per ADR-0011). UI acceptance is deterministic (ADR-0015).

## Consequences
Fourteen LLM agents in total, test author included (design section 02). Nothing judges in place of the tests (ADR-0017).
