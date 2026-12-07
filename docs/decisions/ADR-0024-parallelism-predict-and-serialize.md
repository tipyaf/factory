# ADR-0024 — Parallelism: predict overlaps and serialize

- Status: Accepted
- Date: 2026-12-07

## Decision
- **Impact analysis** predicts the modules and files each request touches.
- Two requests that **overlap are chained**; the others run in parallel, up to an **adjustable ceiling** (machine capacity, provider quotas).
- Stories of the same request are parallelized according to the breakdown and architecture dependencies.
- **Merge queue**: after each merge, in-flight integration branches rebase and their full suite runs again before their own merge (ADR-0016).
- An unpredicted overlap (conflict on rebase) stops the most recent request, which restarts after the other.

## Consequences
- Conflicts are avoided rather than resolved; no conflict-resolution agent.
- Prediction accuracy is measured; misses feed continuous improvement.
