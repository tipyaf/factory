# ADR-0023 — Prioritization by human rank and dependencies

- Status: Accepted
- Date: 2026-12-07

## Decision
- The human **orders the backlog** (explicit rank, drag and drop).
- The scheduler follows that rank, except for an undelivered **dependency** or a **file conflict** (ADR-0024).
- The factory **suggests** moving items up (risk, unblocking other requests); the human accepts or declines.

## Consequences
- Business priority stays human and readable; the scheduler only handles the technical side.
- Every deviation from the rank is shown with its reason.
