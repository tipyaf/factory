---
format: 1
request: REQ-072
---
## Modules
**Kernel.** It records more and decides a little more; it never imports `core`.
- `src/measure/claude-code-output.ts`, `src/measure/record.ts`: the usage windows of a run (S-2).
- `src/measure/thresholds.ts`: the one alert formula, exported with its two levels (S-2).
- `src/story/flaky.ts` (new): which tests are flaky; `src/loop` runs them (S-7).
- `src/measure/usage.ts` (new): what the records say of the limit; the plan of the scheduler reads it (S-8).

**Core.** Pure rules in `src/rules/` compute from the copy; `src/import/` reads the database and the spec files; `src/cli/` prints.
- `src/rules/copy.ts`: the content of an import with broken checkouts (S-1).
- `src/import/status-worker.ts` (new): the reading of the sources outside the server's thread (S-1).
- `src/rules/groups.ts`, `src/rules/usage.ts`, `src/import/facts.ts`, `src/import/usage.ts` (new): groups and limits (S-3).
- `src/rules/alerts.ts`, `src/import/alerts.ts` (new): causes (S-4).
- `src/rules/ledger.ts`, `src/import/errors.ts` (new): the ledger (S-5).
- `src/rules/model-errors.ts` (new): the rates by model (S-6).

## Interfaces
- `keepCheckouts` — `(read: Content, held: Content) => Content`, pure: the content read from the sound checkouts and the content held for the broken ones, each record once with all its sightings.
- `copyCheckOf` — `({ database, folder, clock }) => { get(importId?) }`, in `src/api/serve.ts`: the copy check of the server, whose sources are read outside its thread.
- `rate_limit` — optional field of a run record: a list of `{ window, utilization, resets_at }`, sorted by window; `resets_at` is an ISO time or null. `RunOutput` holds it as `rateLimit`.
- `alertThreshold` — `(values: readonly number[], level: "immediate" | "digest") => number | null`, pure, exported with `median` and the sample sizes.
- `groupOf` — `(run, facts) => { project, type, step, agent, stack, size, comparable }`, pure.
- `limitsOf` — `(runs, now) => { project, known, at, windows }[]`, pure.
- `core usage` — `[--data <folder>] [--json]`; `{ groups, limits, unread, problems }`.
- `alertsOf` — `({ runs, facts, gates, steps, now, digest }) => { causes, kernel, not_compared }`, pure.
- `core alerts` — `[--digest] [--data <folder>] [--json]`.
- `ledgerOf` — `({ runs, gates, overrides, corrections, steps, alerts }) => entry[]`, pure; an entry is `{ id, project, target, source, code, at, owner: { agent, model, run }, state, evidence }`.
- `modelRates` — `({ runs, groups, entries }) => { agent, model, runs, errors, rate, faulty, replacement, why }[]`, pure.
- `core errors` — `[--open | --by-model] [--data <folder>] [--json]`.
- `flakyTests` — `(first, second) => { file, title }[]`, pure, on two results of a test run.
- `flaky` — new step record: `{ step: "flaky", target, test, title, head }`.
- `limitState` — `(runs, now) => { state: "near", until } | { state: "below" } | { state: "unknown" }`, pure.
- `urgent` — optional list of request ids of `.factory/backlog.yaml`; the plan gives the other requests the reason `usage` while the limit is near.

## Data changes
- Run records gain the optional field `rate_limit`; older records have none.
- A new step name, `flaky`, in `steps.jsonl`.
- `.factory/backlog.yaml` gains the optional key `urgent`.
- No table, migration or record file.

## Stories
### S-1 — A broken checkout keeps its last copy, and a status check does not block the server
Component: core
Depends on: none
Interfaces: keepCheckouts, copyCheckOf
Predicted files:
- packages/core/src/rules/copy.ts
- packages/core/src/import/importer.ts
- packages/core/src/db/database.ts
- packages/core/src/import/status.ts
- packages/core/src/import/status-worker.ts
- packages/core/src/api/serve.ts

### S-2 — A run record keeps the limits the provider reports
Component: kernel
Depends on: none
Interfaces: rate_limit, alertThreshold
Predicted files:
- packages/kernel/src/measure/claude-code-output.ts
- packages/kernel/src/measure/record.ts
- packages/kernel/src/measure/thresholds.ts

### S-3 — The copy groups comparable runs and shows the known usage limits
Component: core
Depends on: S-2
Interfaces: groupOf, limitsOf, core usage, rate_limit
Predicted files:
- packages/core/src/rules/boundary.ts
- packages/core/src/rules/groups.ts
- packages/core/src/rules/usage.ts
- packages/core/src/import/facts.ts
- packages/core/src/import/usage.ts
- packages/core/src/cli/main.ts

### S-4 — Each cause of an alert is named once, with figures and proposals
Component: core
Depends on: S-3
Interfaces: alertsOf, core alerts, groupOf, alertThreshold
Predicted files:
- packages/core/src/rules/alerts.ts
- packages/core/src/rules/boundary.ts
- packages/core/src/import/alerts.ts
- packages/core/src/cli/main.ts

### S-5 — Every error stays open until evidence closes it
Component: core
Depends on: S-4
Interfaces: ledgerOf, core errors, alertsOf
Predicted files:
- packages/core/src/rules/ledger.ts
- packages/core/src/rules/boundary.ts
- packages/core/src/import/errors.ts
- packages/core/src/cli/main.ts

### S-6 — The factory names a model that makes too many errors
Component: core
Depends on: S-5
Interfaces: modelRates, core errors, ledgerOf, groupOf
Predicted files:
- packages/core/src/rules/model-errors.ts
- packages/core/src/rules/boundary.ts
- packages/core/src/import/errors.ts
- packages/core/src/cli/main.ts

### S-7 — A failing test runs once more, and two different results are recorded as flaky
Component: kernel
Depends on: none
Interfaces: flakyTests, flaky
Predicted files:
- packages/kernel/src/story/flaky.ts
- packages/kernel/src/story/steps.ts
- packages/kernel/src/check/exit-check.ts
- packages/kernel/src/loop/story-tests.ts
- packages/kernel/src/loop/green.ts
- packages/kernel/src/loop/request-check.ts

### S-8 — Near the usage limit the scheduler starts only urgent requests
Component: kernel
Depends on: S-2
Interfaces: limitState, urgent, rate_limit
Predicted files:
- packages/kernel/src/measure/usage.ts
- packages/kernel/src/story/schedule-world.ts
- packages/kernel/src/story/schedule-plan.ts
- packages/kernel/src/story/schedule-lines.ts
- packages/kernel/src/loop/schedule-tick.ts
- packages/kernel/src/loop/schedule-run.ts
- packages/kernel/src/cli/commands/schedule.ts

## Decisions
- D-1 — Alerts, the ledger and the rates are computed by pure rules from the records at each call; nothing is stored or closed by hand (cites: CODE-004, ADR-0028)
- D-2 — One alert formula in the kernel, used at two levels; `core` imports it (cites: CODE-002, ADR-0028)
- D-3 — Runs are compared only in the same project, request type, step, agent, stack and size; a missing fact makes no comparison (cites: ADR-0047)
- D-4 — A flaky result never turns a failed check into a pass, and no test is set aside (cites: ADR-0043)
- D-5 — An unknown limit is its own answer: the scheduler then behaves as configured, never as if there were no limit (cites: CODE-002)
- D-6 — The rules print ids, codes, numbers and names only, so that no free text of a record leaves the copy (cites: CODE-002, ADR-0062)

## Risks
- **S-1 has two parts** (the import and the status check). If it passes its cap, it is split there.
- **S-8 has seven files**, the limit of a story.
- **Eight stories** at the cost measured in W3 can pass the cap of the request.
- **The limit fields are the provider's.** An API key login or another plan may send none; the answer is then `unknown`.
