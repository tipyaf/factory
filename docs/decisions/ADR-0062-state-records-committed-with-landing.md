# ADR-0062 — State records are committed with the landing

- Status: Accepted
- Date: 2026-12-07
- Amends: ADR-0009 (until W3), ADR-0016

## Context
At L0–L2 the run, gate, override and step records live as JSON Lines under `.factory/state/` of the main checkout (`docs/bootstrap/02-spec-format.md`). The W0 review (finding 7) found them left untracked or modified after every run, with no commit policy. Promotion criteria (ADR-0052) are computed from these records, so they must reach `main` with the work they describe.

## Decision
Taken by the user at the W0 review (decision 2):
- When a story lands, the kernel commits the state records on the request's **integration branch**, right after the landing merge, so they reach `main` through the lot's PR (ADR-0016): `.factory/state/steps.jsonl`, `gates.jsonl`, `runs.jsonl`, `overrides.jsonl` (all that exist) and the story's `checklists/build-S-<n>.yaml`. The commit is made without checking the integration branch out.
- `.factory/state/raw/` (full engine outputs) is git-ignored. Run records keep their `raw_ref`; the raw file stays on the machine that ran it.
- The main checkout stays the only writer of state records. Records are append-only, so its files are always a superset of any committed copy. After a lot's PR is merged, `fx state sync` brings `main` into the main checkout while keeping the local records (REQ-006/S-7).
- Records written before the first landing of a lot (specs gate records) are committed with the specs, by hand at L1.

## Consequences
- Every PR carries the evidence of how its stories were built; `fx level check` (W1 lot 1.4) reads committed history.
- Two lots open at the same time both change the state files: the PR merged second conflicts on them, and the resolution is always the longer file (the later superset). Accepted at L1, where lots run one at a time except the spike.
- From W3 the records move to the database (ADR-0009) and this policy ends.
