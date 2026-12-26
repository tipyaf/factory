---
format: 1
request: REQ-072
---
## Modules
**Kernel.** It records more; it never imports `core`, and `src/loop` does not change.
- `src/measure/claude-code-output.ts`, `src/measure/record.ts`: the usage windows of a run (S-2).
- `src/measure/thresholds.ts`: the one alert formula with its two levels, and the rule of one usage window (S-2).
- `src/story/correct.ts`, `src/cli/commands/story.ts`, `src/state/records.ts`: what a correction closes (S-2).

**Core.** Pure rules in `src/rules/` compute from the copy; `src/import/` reads the database and the spec files; `src/cli/` prints.
- `src/rules/copy.ts`: the content of an import with broken checkouts (S-1).
- `src/rules/groups.ts`, `src/rules/usage.ts`, `src/import/facts.ts`, `src/import/usage.ts` (new): groups and limits (S-3).
- `src/rules/alerts.ts`, `src/import/alerts.ts` (new): causes (S-4).
- `src/rules/ledger.ts`, `src/import/errors.ts` (new): the ledger (S-5).
- `src/rules/model-errors.ts` (new): the rates by model (S-6).

## Interfaces
- `keepCheckouts` — `(read: Content, held: Content) => Content`, pure: the content read from the sound checkouts and the content held for the broken ones, each record once with all its sightings.
- `rate_limit` — optional field of a run record: a list of `{ window, utilization, resets_at }`, sorted by window; `utilization` is a number or null, `resets_at` an ISO time or null. `RunOutput` holds it as `rateLimit`.
- `windowState` — `(window, now) => "near" | "below" | "unknown"`, pure.
- `alertThreshold` — `(values: readonly number[], level: "immediate" | "digest") => number | null`, pure, exported with `median` and the sample sizes.
- `closes` — optional field of a correction record: the id of a ledger entry; `fx story correct --closes <entry id>`.
- `groupOf` — `(run, facts) => { project, type, step, agent, stack, size, comparable }`, pure.
- `limitsOf` — `(runs, now) => { project, known, state, windows: { window, utilization, resets_at, at, state }[] }[]`, pure; the `state` of a window and of a project is `near`, `below` or `unknown`.
- `core usage` — `[--data <folder>] [--json]`; prints `{ groups, limits, facts, unread, problems }`; exit 0 when it could compute, else refused like the other commands of `core`.
- `alertsOf` — `({ runs, facts, imports, limits, models, now, digest }) => { causes, not_compared }`, pure. `not_compared` is the number of runs not judged because their group is not comparable. `causes` holds the causes, active and cleared; each has `cause`, `level` (`immediate` or `digest`), `state` (`active` or `cleared`) and the fields of its kind. Cause `runs`: `project, type, step, agent, stack, size, first, last, run, cleared_by, measures, finding, proposals`, a measure being `{ metric, count, run, model, value, median, threshold, sample, mixed_models }`, a proposal `{ code, effect }`, its identity its name, group and level. Cause `secret-found`: `first, last, count, cleared_by`. Cause `usage-near`: `project, window, utilization, resets_at`. Cause `model-errors` (S-6): `agent, model, runs, errors, rate, replacement, proposals`.
- `core alerts` — `[--digest [--since <ISO>]] [--data <folder>] [--json]`; prints `{ causes, not_compared, problems }`, the causes being those of `alertsOf` that the rule of S-4 keeps, with or without `--digest`. It exits 0 whether or not there is a cause; a wrong option exits 2 with `USAGE`.
- `ledgerOf` — `({ runs, gates, overrides, corrections, steps, causes, facts }) => entry[]`, pure; an entry is `{ id, project, target, source, code, at, owner: { agent, model, run }, state, evidence }`. `source` is `run`, `gate`, `defect`, `finding`, `correction` or `alert`; `state` is `open`, `advisory`, `closed`, `overridden`, `superseded` or `dropped`; `evidence` is null or `{ kind, at, record, run, commit }`, a closed alert holding `runs` too.
- `modelRates` — `({ runs, groups, entries, now }) => { agent, model, runs, errors, rate, faulty, replacement, why }[]`, pure.
- `core errors` — `[--open | --by-model] [--data <folder>] [--json]`; prints `{ entries, advisory, problems }`, `--open` keeping the `open` entries only; with `--by-model`, `{ agents, problems }`, `agents` being the rows of `modelRates`. It exits 0 whether or not there is an entry; `--by-model` with `--open` exits 2 with `USAGE`.

## Data changes
- Run records gain the optional field `rate_limit`; older records have none.
- Correction records gain the optional field `closes`.
- A failed import with a `RECORD_SECRET` problem keeps that code in its row of `imports`.
- No table, migration or record file.

## Stories
### S-1 — A broken checkout keeps its last copy
Component: core
Depends on: none
Interfaces: keepCheckouts
Predicted files:
- packages/core/src/rules/copy.ts
- packages/core/src/import/importer.ts
- packages/core/src/db/database.ts

### S-2 — The kernel records what the copy needs
Component: kernel
Depends on: none
Interfaces: rate_limit, windowState, alertThreshold, closes
Predicted files:
- packages/kernel/src/measure/claude-code-output.ts
- packages/kernel/src/measure/record.ts
- packages/kernel/src/measure/thresholds.ts
- packages/kernel/src/story/correct.ts
- packages/kernel/src/cli/commands/story.ts
- packages/kernel/src/state/records.ts

### S-3 — The copy groups comparable runs and shows the known usage limits
Component: core
Depends on: S-2
Interfaces: groupOf, limitsOf, core usage, windowState, rate_limit
Predicted files:
- packages/core/src/rules/boundary.ts
- packages/core/src/rules/groups.ts
- packages/core/src/rules/usage.ts
- packages/core/src/import/facts.ts
- packages/core/src/import/usage.ts
- packages/core/src/cli/main.ts

### S-4 — Each cause of an alert is named once, with figures and proposals
Component: core
Depends on: S-3, S-1, S-2
Interfaces: alertsOf, core alerts, groupOf, limitsOf, alertThreshold
Predicted files:
- packages/core/src/rules/alerts.ts
- packages/core/src/rules/boundary.ts
- packages/core/src/import/alerts.ts
- packages/core/src/cli/main.ts
- packages/core/src/db/database.ts

### S-5 — Every error stays open until evidence closes it
Component: core
Depends on: S-4, S-2, S-3
Interfaces: ledgerOf, core errors, alertsOf, closes
Predicted files:
- packages/core/src/rules/ledger.ts
- packages/core/src/rules/boundary.ts
- packages/core/src/import/errors.ts
- packages/core/src/import/facts.ts
- packages/core/src/cli/main.ts

### S-6 — The factory names a model that makes too many errors
Component: core
Depends on: S-5, S-4, S-3
Interfaces: modelRates, core errors, core alerts, ledgerOf, groupOf
Predicted files:
- packages/core/src/rules/model-errors.ts
- packages/core/src/rules/boundary.ts
- packages/core/src/import/errors.ts
- packages/core/src/cli/main.ts
- packages/core/src/rules/alerts.ts
- packages/core/src/import/alerts.ts

## Decisions
- D-1 — Alerts, the ledger and the rates are computed by pure rules from the records at each call; nothing is stored or closed by hand, except a finding, a gate entry or a correction entry that a correction names (cites: CODE-004, ADR-0028)
- D-2 — One alert formula in the kernel, used at two levels, and one rule for a usage window; `core` imports both (cites: CODE-002, ADR-0028)
- D-3 — Runs are compared only in the same project, request type, step, agent, stack and size; a missing fact makes no comparison (cites: ADR-0047)
- D-4 — An unknown limit is its own answer, never "no limit" (cites: CODE-002)
- D-5 — The rules print ids, codes, numbers and names only, so that no free text of a record or of a spec file leaves the copy (cites: CODE-002, ADR-0062)

## Risks
- **Six stories.** A story of W3 cost 4.69 USD on average since 2026-12-20: about 28 USD, against 22 + 2 in the plan.
- **S-4 is the likeliest to pass 5 USD** (four kinds of cause, a sample by model, two levels, five files).
- **The limit fields are the provider's.** An API key login or another plan may send none; the answer is then `unknown`.
