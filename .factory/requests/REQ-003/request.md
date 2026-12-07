---
format: 1
id: REQ-003
type: feature
title: Gate script, layers 1 and 2
wave: W0
components: [kernel]
rules: [CODE-002, CODE-003, TST-001]
---
## Need
A stage is done when a script says so (ADR-0001). The gate script reads the checklist the producing agent wrote, proves every anchor points at something real, detects upstream artifacts changed since they were validated, and records its verdict so autonomy can be measured (ADR-0052).

## Scope
- Checklist reading and the required items per stage, for the `specs` and `build` stages.
- Anchor resolution.
- Fingerprints of upstream artifacts and their invalidation.
- The `fx gate` command and gate records.
- Human overrides, recorded with a reason.

## Out of scope
- Independent verifier, gate layer 3 (wave 1).
- Open blocking questions check (wave 1, when questions exist as files).
- Required items for the design, breakdown, architecture and acceptance stages (wave 2).

## Stories
- S-1 — Read a checklist against the required items
- S-2 — Resolve anchors
- S-3 — Fingerprints and invalidation
- S-4 — The fx gate command and gate records
- S-5 — Human override with a reason

## Notes
Depends on REQ-002 (spec checks run inside the gate). File reads go through the file system interface of REQ-002/S-6, so the gate logic is unit-tested in memory; records are written by the command. Required items in W0: `specs` stage: `behaviour-described`, `ac-verifiable`, `rules-listed`, `files-predicted`; `build` stage: `red-gate-passed`, `tests-intact`, `commit-order`, `story-tests-green`, `typecheck-lint-clean`.
