---
format: 1
request: REQ-074
---
## Modules
**Kernel.** It never imports `core`. Decisions are pure rules in `src/story/`; what touches git, files and processes is in `src/loop/` and `src/engine/`.
- `src/story/adopt.ts`, `src/loop/adopt.ts` (new): which commits lack their record, and the writing of it (S-1).
- `src/engine/running.ts` (new), `src/story/process-tree.ts`: the end of what a command started (S-2).
- `src/loop/schedule-*.ts`, `src/story/schedule-*.ts`: the scheduler (S-3 to S-6, S-8).
- `src/loop/amend.ts`: an accepted amendment ends a block (S-3).
- `src/state/records.ts`, `src/loop/seen-lines.ts` (new): record files that heal, and lines that disappear (S-5).
- `src/loop/schedule-main.ts` (new), `src/loop/sync.ts`, `src/story/sync.ts`: `main` up to date (S-6).
- `src/loop/request-sync.ts` (new), `src/loop/request-pr.ts`: the integration branch and its pull request (S-8).

**Core.** `src/rules/service.ts` (new) decides, `src/cli/service.ts` (new) starts processes and waits (S-7).

## Interfaces
- `adoptions` — `({ commits, steps, target }) => { step, commit, facts }[]`, pure: the records that commits prove and that the live steps lack, in the order of the commits.
- `Fx-Record` — one line at the end of a commit message of the kernel: JSON with `story` (red), `changedTests` and `supportChanged` (review) or `n` (dispute).
- `adoptStory` — `(context, clock) => { adopted, problems }`: writes the missing records and finishes a landing; `fx story run` calls it first.
- `toEnd` — `({ table, known, self }) => ProcessRow[]`, pure: the processes to signal.
- `endStarted` — `(signal) => Promise<void>`: ends them within 8 seconds.
- `ending` — `() => Promise<void> | undefined`: once the end has begun, a promise that never settles; `appendRecord`, `git`, `execute` and `spawnCommand` wait for it before they start, and the last three before they settle.
- `EndReason` — gains `lost`.
- `requestHold` — `(steps, request) => { held, blocked? }`, as today; two `lost` ends in a row block.
- `Holder` — `{ pid, start }`: the field `start` is optional in the lease, the command files and `children.json`.
- `leaseVerdict` — gains the start time of the holder and of the process that has its pid; answers `live`, `stale` or `starting`.
- `parseJsonLines` — `(text, { strict }?)`: as today, but a torn last line is left out unless `strict`.
- `appendRecord` — as today, but heals the end of the file first; error `STATE_TORN_LINE` when it cannot.
- `seenLines` — `{ missing(root), remember(root), accept(root) }` on `.fx/scheduler/seen.json`.
- `keepMain` — `(root, main, { mayMove }) => { moved, ownCode, problems, warnings }`.
- `syncState` — as today; heals torn files, saves the local texts in `.fx/sync/` with the pid and start time of the sync, and puts them back after a kill.
- `mergeRecords` — `(local, remote) => string | undefined`, pure: the text of `remote`, then the lines that only `local` has.
- `outcome updated` — a new outcome of `fx schedule run`, exit 0: its own code changed.
- `nextAction` — `(facts) => { kind: "schedule" | "import" | "restart" | "install" | "wait", until? }`, pure.
- `waiting` — `(plan) => { request, stage, codes }[]`, pure, in the same file: who waits for a person.
- `core service` — `<checkout> [--data <folder>]`; stays up until a signal; exit 0 after a stop, 1 with a problem, 2 for a usage error.
- `fx request sync` — `<REQ> [--json]`; `{ head, main, changed, problems }`; exit 0 or 1.
- `fx request pr` — as today; it adopts, brings up to date, and pushes the record.

## Data changes
- `schedule_ended` records may have the reason `lost`.
- `fx spec amend` may add a `schedule_resumed` record.
- Lease, command and child files gain `start`; files without it are still read.
- New private files, ignored by git: `.fx/scheduler/output/`, `.fx/scheduler/seen.json`, `.fx/torn/`, `.fx/sync/`, and `<data>/service/`.
- Commit messages of the kernel may end with an `Fx-Record` line.
- No new record file, no migration of a database.

## Stories
### S-1 — Committed work is adopted, never paid again
Component: kernel
Depends on: none
Interfaces: adoptions, Fx-Record, adoptStory
Predicted files:
- packages/kernel/src/story/adopt.ts
- packages/kernel/src/loop/adopt.ts
- packages/kernel/src/loop/run.ts
- packages/kernel/src/loop/land.ts
- packages/kernel/src/loop/red.ts
- packages/kernel/src/loop/fix.ts
- packages/kernel/src/loop/arbitrate.ts

### S-2 — fx ends what it started on a signal
Component: kernel
Depends on: none
Interfaces: toEnd, endStarted
Predicted files:
- packages/kernel/src/engine/running.ts
- packages/kernel/src/story/process-tree.ts
- packages/kernel/src/engine/process.ts
- packages/kernel/src/loop/sandboxed.ts
- packages/kernel/src/cli/main.ts
- packages/kernel/src/git/git.ts
- packages/kernel/src/state/records.ts

### S-3 — A lost child is not a failed one
Component: kernel
Depends on: S-1, S-2
Interfaces: EndReason, requestHold
Predicted files:
- packages/kernel/src/loop/schedule-ports.ts
- packages/kernel/src/loop/schedule-run.ts
- packages/kernel/src/loop/schedule-children.ts
- packages/kernel/src/story/schedule-stop.ts
- packages/kernel/src/story/schedule-world.ts
- packages/kernel/src/story/schedule-lines.ts
- packages/kernel/src/loop/amend.ts

### S-4 — A live process keeps its lease
Component: kernel
Depends on: S-3
Interfaces: Holder, leaseVerdict
Predicted files:
- packages/kernel/src/story/schedule-lease.ts
- packages/kernel/src/loop/schedule-lock.ts
- packages/kernel/src/loop/schedule-children.ts
- packages/kernel/src/loop/schedule-guard.ts
- packages/kernel/src/story/schedule-stop.ts
- packages/kernel/src/story/schedule-lines.ts
- packages/kernel/src/loop/schedule-run.ts

### S-5 — State files heal, and never shrink in silence
Component: kernel
Depends on: S-4
Interfaces: parseJsonLines, appendRecord, seenLines
Predicted files:
- packages/kernel/src/state/records.ts
- packages/kernel/src/loop/schedule-state.ts
- packages/kernel/src/loop/schedule-run.ts
- packages/kernel/src/loop/seen-lines.ts
- packages/kernel/src/cli/commands/schedule.ts
- packages/kernel/src/story/schedule-stop.ts
- packages/kernel/src/check/review-run.ts

### S-6 — The scheduler keeps main up to date
Component: kernel
Depends on: S-5
Interfaces: keepMain, syncState, mergeRecords, outcome updated
Predicted files:
- packages/kernel/src/loop/schedule-main.ts
- packages/kernel/src/loop/schedule-run.ts
- packages/kernel/src/loop/sync.ts
- packages/kernel/src/story/sync.ts
- packages/kernel/src/story/schedule-stop.ts
- packages/kernel/src/loop/schedule-guard.ts
- packages/kernel/src/git/git.ts

### S-7 — The service keeps the chain going
Component: core
Depends on: S-6
Interfaces: nextAction, core service, outcome updated
Predicted files:
- packages/core/src/rules/service.ts
- packages/core/src/cli/service.ts
- packages/core/src/cli/main.ts
- packages/core/src/rules/boundary.ts

### S-8 — main is taken into the integration branch and an open pull request is adopted
Component: kernel
Depends on: S-6
Interfaces: fx request sync, fx request pr, mergeRecords
Predicted files:
- packages/kernel/src/loop/request-sync.ts
- packages/kernel/src/loop/request-pr.ts
- packages/kernel/src/story/pr-body.ts
- packages/kernel/src/cli/commands/request.ts
- packages/kernel/src/story/schedule.ts
- packages/kernel/src/story/schedule-plan.ts
- packages/kernel/src/loop/schedule-state.ts

## Decisions
- D-1 — A state is computed from commits, processes and records; a record that is missing is written from the commit that proves it (cites: CODE-004, ADR-0024)
- D-2 — A process is its pid and its start time, everywhere (cites: CODE-002)
- D-3 — The scheduler stays a command that ends; the service is a thin loop of the core, in a process of its own, and only `fx` writes in a checkout (cites: ADR-0006)
- D-4 — A union of records is the bytes of `main`, then the lines that only the other side has (cites: ADR-0009)
- D-5 — `main` moves only under the lease and with no child, so that no command sees its code change (cites: ADR-0024)
- D-6 — What a kill can leave is finished or put back by the next start, never by a person (cites: CODE-004)

## Risks
- **Eight stories.** At 6.0 USD a story, the average of W3, about 48 USD, and 5 for the gates. The red team added files to five stories: S-2, S-5 and S-6 now have seven, and S-3 too since the trial. The trial added criteria to S-3 (two), S-5 and S-7 (one each).
- **S-8 and S-1 are the likeliest to pass their forecast**: seven files each, and states that must be built by hand.
- **`schedule-run.ts` changes in four stories** (S-3 to S-6), and also in S-3 of REQ-066: one after another only.
- **Point 7 of the trial is not run yet.** It can change S-6 or S-8 before their gates.
- **No file of these stories is changed by REQ-069** (its files are the review ones), compared on 2026-12-28.
- **The start time on macOS has the precision of a second.**
