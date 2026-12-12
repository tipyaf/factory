# ADR-0052 — Autonomy ladder for building the factory

- Status: Accepted
- Date: 2026-12-07
- Amends: ADR-0005
- Amended by: ADR-0067

## Context
The factory is built by a tool that becomes the factory. Autonomy must be earned with evidence, not granted by date.

## Decision
Five levels. The current level is recorded in `.factory/project.yaml` of the factory repository and shown on every run record.

| Level | Who builds | Human role |
|---|---|---|
| L0 | Claude Code, interactive, writing the bootstrap kernel | Validates every story |
| L1 | Pre-factory: kernel scripts + headless Claude Code, one story at a time | Validates every gate result |
| L2 | Pre-factory chains every stage of a request | Design, then reviews the PR |
| L3 | The factory builds itself with its own core, Runner and UI | Design, then reviews the PR |
| L4 | Same as L3, with automatic merge on green CI | Design only; may contest |

Promotion (all criteria measured from run and gate records, checked by script, confirmed at the wave review):
- **L0 → L1**: kernel suite green; mutation score ≥ 80 % on gate and spec-validation code.
- **L1 → L2**: 10 consecutive stories with no human correction of a gate result.
- **L2 → L3**: 2 requests end to end with no human action outside design and PR review; Runner spike passed (ADR-0046).
- **L3 → L4**: 20 merged PRs with no change requested by the reviewer.

Demotion, one level, automatic: a bug found after merge that a gate should have caught, or a gate bypassed by hand. Promotion counters restart.
The recorded exception of ADR-0067 (rule 9: a hand kernel fix when the loop cannot build the hotfix itself, owned the same day by a one-story request through the loop) is not a bypass and does not demote.

## Consequences
- Run and gate records carry the level they ran at, so the criteria are computable.
- "Human correction of a gate result" is recorded explicitly (override with reason), never inferred.
