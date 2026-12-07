# ADR-0055 — Factory folder in a project: `.factory/`

- Status: Accepted
- Date: 2026-12-07
- Amends: ADR-0018

## Decision
The factory's artifacts in a project repository live in `.factory/` at the repository root (layout in `docs/bootstrap/02-spec-format.md`). The factory repository uses it for its own requests.

## Consequences
- Same convention as other tool folders; no clash with application code named "factory".
- Removal is deleting one folder. Project paths may be remapped in `project.yaml` (the factory repository keeps its ADRs in `docs/decisions`).
