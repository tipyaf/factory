# ADR-0002 — A new SDD, not based on the previous framework

- Status: Accepted
- Date: 2026-12-06
- Amended by: ADR-0054

## Context
The existing `ai-spec-driven-generator` framework was offered as a starting point for the factory's SDD.

## Decision
It is considered outdated. The factory's SDD is designed from scratch, built for autonomy, multiple model providers, company rules and inception by waves. The previous framework is neither reused nor used as a reference.

## Consequences
- Spec format, acceptance criteria, stage contracts and guardrails are defined in Phase 1 ter.
- Guardrails (TDD, test-weakening detection, etc.) are redefined and rewritten.
