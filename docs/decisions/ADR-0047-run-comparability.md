# ADR-0047 — Run comparability groups

- Status: Accepted
- Date: 2026-12-07

## Decision
Runs are compared (alerts, ADR-0028; improvement trials, ADR-0029) only within the same **request type, stage, component stack and size bucket** (predicted files, AC count).

## Consequences
More runs are needed to reach each group's minimum sample; groups with too few runs produce no alert.
