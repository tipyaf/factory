# ADR-0033 — Requests raised after production: drafts to validate

- Status: Accepted
- Date: 2026-12-07

## Decision
- Sources: users in the factory, and **optional connectors** (monitoring, issue tracking).
- Every entry creates a **draft request**, grouped and pre-sorted by the intake agent (type, duplicates, severity, affected area).
- **Nothing runs without a design validated** by a human: a human moves the draft into design.

## Consequences
- Design remains the only entry point to execution.
- Amendment 2026-12-22 (user decision, REQ-066): a bug that changes no screen skips design and goes to breakdown; the reason is recorded ([design 07](../design/07-request-types.md)).
- High-severity drafts are flagged in the user's inbox.
