# ADR-0028 — Alert thresholds relative to history

- Status: Accepted
- Date: 2026-12-07
- Amended by: ADR-0068 (security alerts are immediate, outside the digest and minimum sample)

## Decision
- Threshold = **deviation from the recent median** of the same agent, same stage and same request type (price-weighted tokens, time, iterations, re-reads).
- **Minimum sample** of about 10 comparable runs before any alert.
- **One alert per cause**, deduplicated.
- **Immediate** only for a loop or a strong anomaly; everything else in a **daily digest**.
- Every alert carries: finding, figures, stage or agent concerned, one or more **proposed solutions** with their expected effect. It enters the factory's improvement backlog.
- Computed **by script** from logs, never by an LLM.

## Consequences
- No hand-tuned thresholds; thresholds follow the factory's evolution.
- An alert never stops work (no blocking budget).

## Amendments

- Amendment 2026-12-26 (REQ-072): the improvement backlog is deferred. `core alerts` names each cause with its finding, its figures and its proposals, but no alert enters a backlog yet; a later request builds it. Re-reads are not measured either: runs do not record them.
