# ADR-0021 — Continuous flow, optional sprints

- Status: Accepted
- Date: 2026-12-06

## Decision
- **Continuous flow by default** (Kanban): every ready request is picked according to the human-set priority and dependencies.
- **Optional sprints**: a grouping with a goal, a scope and an optional duration. The factory **proposes** the composition from the ready backlog; the human validates or reorders; the factory then chains them without intervention.
- **Automatic report** at the end of each sprint: delivered, failed, blocked, costs, decisions made without the human.

## Consequences
- A request that is not ready does not block a sprint: it is skipped and flagged.
- Prioritization: ADR-0023. Parallelism: ADR-0024.
