# ADR-0042 — Failure and retry policy

- Status: Accepted
- Date: 2026-12-07

## Decision
| Failure | Policy |
|---|---|
| Infrastructure (container, network, provider outage) | Up to 3 retries with backoff, then fallback model (ADR-0026) or wait |
| Agent output refused by a gate | 1 retry in a fresh context with the refusal; then verifier diagnosis; then a named defect |
| Story tests failing during build | Dev loop continues; stuck detection applies (design section 02) |
| Full suite failure | Attributed to stories; one fix round each (ADR-0016) |
| Smoke test failure | Rollback + bug request (ADR-0032) |

A failed request never stops a sprint: its dependents are marked blocked, the rest continues.
