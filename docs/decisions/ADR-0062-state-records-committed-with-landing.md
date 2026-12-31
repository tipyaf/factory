# ADR-0062 — State records are committed with the landing

- Status: Accepted
- Date: 2026-12-07
- Amends: ADR-0009 (until the switch of authority), ADR-0016
- Amended: 2026-12-23 (the files stay the truth in W3; several checkouts; below); 2026-12-30 (the switch goes to W5; audit events exist before it; below)

## Context
At L0–L2 the run, gate, override and step records live as JSON Lines under `.factory/state/` of the main checkout (`docs/bootstrap/02-spec-format.md`). The W0 review (finding 7) found them left untracked or modified after every run, with no commit policy. Promotion criteria (ADR-0052) are computed from these records, so they must reach `main` with the work they describe.

## Decision
Taken by the user at the W0 review (decision 2):
- When a story lands, the kernel commits the state records on the request's **integration branch**, right after the landing merge, so they reach `main` through the lot's PR (ADR-0016): `.factory/state/steps.jsonl`, `gates.jsonl`, `runs.jsonl`, `overrides.jsonl` (all that exist) and the story's `checklists/build-S-<n>.yaml`. The commit is made without checking the integration branch out. From REQ-084 the records are in one folder per request, and which records this commit takes is point 4 of [ADR-0074](ADR-0074-one-state-folder-per-request.md).
- `.factory/state/raw/` (full engine outputs) is git-ignored. Run records keep their `raw_ref`; the raw file stays on the machine that ran it.
- The main checkout stays the only writer of state records. Records are append-only, so its files are always a superset of any committed copy. After a lot's PR is merged, `fx state sync` brings `main` into the main checkout while keeping the local records (REQ-006/S-7).
- Records written before the first landing of a lot (specs gate records) are committed with the specs, by hand at L1.

## Consequences
- Every PR carries the evidence of how its stories were built; `fx level check` (W1 lot 1.4) reads committed history.
- Two lots open at the same time both change the state files: the PR merged second conflicts on them, and the resolution is always the longer file (the later superset). Accepted at L1, where lots run one at a time except the spike.
- From W3 the records move to the database (ADR-0009) and this policy ends.

## Amendment 2026-12-23 — one authority per record type
Orchestrator ruling R-A1-1 (checkpoint A1), under the user's mandate of 2026-12-22. It replaces "From W3 the records move to the database and this policy ends": `fx status check` in CI, `fx status` and `fx state sync` read the state files from git, and the first would pass with nothing to read if the folder went away.

| Record type | W3 and W4 | After the switch (W5) |
|---|---|---|
| Runs, steps, gates, overrides, corrections, amendments, questions | **Files.** The database is a copy; only the importer writes it | Database. A script exports them per request, the export is committed at landing, and CI reads it |
| Checklists, `plan.yaml`, specs, ADRs | Git | Git, always (ADR-0009: knowledge) |
| Scheduler lease (`.fx/scheduler/lease.json`) | Local file | Database |
| Raw engine output | Local file | Local file, 30 days (SEC-135) |
| Live state of a run (container, start, heartbeat, end) | **Database from birth**, disposable: the lasting run record stays in the files | Database |
| Events of the stream | Database, derived at import or written with the live state change | Database, written with the change |
| Audit events | W3: none. W4: **database from birth** (amendment 2026-12-30) | Database |
| Sign-in tables, push subscriptions | W3: none. W4: **database from birth** (amendment 2026-12-30) | Database |

- **The switch** is a named lot ([03-waves.md](../bootstrap/03-waves.md#w5--switch)), recorded by one flag. Before the flag the files win; after it the database wins and the export is regenerated.
- **Several checkouts write state**, not only the main one: each build has its own clone, and `fx state sync` merges their records through git. The core reads a declared list of checkouts and keeps, for each record, where it was seen and whether it is on `main`. It **never imports from a story's worktree**: an agent can write there and could forge records.

## Amendment 2026-12-30 — the interface writes through `fx`, the switch goes to W5
Orchestrator ruling: proposal P-W4-1 of the plan of W4 ([03-waves.md](../bootstrap/03-waves.md#lots-of-w4-proposed-2026-12-30)) is accepted. It amends ruling R-A1-1, which made the first W4 lot that writes from the interface wait for the switch.

- **The interface writes through a closed list of `fx` commands**, run by the core. The kernel stays the only writer of the state files, and the files stay the truth for all of W4.
- **The switch goes to W5**, before Postgres, with row A2-L-2 of the [debt register](../bootstrap/reviews/W2-debt.md#rows-from-checkpoint-a2).
- **Some tables exist only in the database before the switch**: audit events, sign-in, push subscriptions. No file can rebuild them. So `core` never deletes them when it rebuilds the copy, and lot 4.5 puts them in an encrypted backup whose restore is tested.
- **The interface writes in one checkout only**, the one of the service. Question ids are counted per checkout: a question seen in another one is shown there and not answered.
