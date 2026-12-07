# ADR-0026 — Provider fallback: declared and compliant

- Status: Accepted
- Date: 2026-12-07
- Amends: ADR-0004

## Decision
- Each agent declares an ordered **fallback chain** (model A, then B, then C), overridable per project.
- On outage or exceeded quota, fallback is **automatic**, only to a model that meets the agent's **required capabilities** and the project's **confidentiality policy** (ADR-0027).
- Every fallback is **traced** in the run and **reported** to maintainers.
- With no compliant fallback, the story **waits** for the provider to recover; the others continue.

## Consequences
- Measurement flags runs executed on a fallback model, so comparisons are not skewed.
- The scheduler accounts for remaining quotas when starting or deferring stories.
