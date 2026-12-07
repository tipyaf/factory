# ADR-0014 — Mutation testing once per request, non-blocking

- Status: Accepted
- Date: 2026-12-06
- Supersedes: ADR-0013

## Context
Per-story mutation testing was tried, then removed from the gates, by the reference framework. Rule: do not reuse a mechanism it abandoned (ADR-0017).

## Decision
- **Tool per stack**, declared in the project's stack profile: Stryker for JS/TS and .NET, an equivalent for other languages.
- **When**: once per request, run by script when all its stories have landed on the integration branch (ADR-0016), together with the full suite.
- **Scope**: business logic changed by the request (folders or patterns defined in the project configuration), incremental mode.
- **Threshold**: 80 %, configurable per project. **Non-blocking**: the request ships.
- **Surviving mutants**: automatically become stories for the test author (the dev never touches them, ADR-0011), queued and prioritized by the scheduler. Equivalent mutants are marked with a justification.
- **Full pass** per sprint, non-blocking.

## Consequences
- No added wait on the delivery path; test debt is paid down without a human.
- Mutation score and time are measured per request; drift alerts the maintainers.
