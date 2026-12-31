---
format: 1
request: REQ-074
---
## Modules
**Kernel.** It never imports `core`. Decisions are pure rules in `src/story/`; what touches git, files and processes is in `src/loop/` and `src/engine/`.
- `src/story/adopt.ts`, `src/loop/adopt.ts` (new): which commits lack their record, and the writing of it (S-1).
- `src/engine/running.ts` (new), `src/story/process-tree.ts`: the end of what a command started (S-2).
- `src/loop/schedule-*.ts`, `src/story/schedule-*.ts`: the scheduler (S-3 to S-6, S-8).
- `src/state/records.ts`, `src/loop/seen-lines.ts` (new): record files that heal, and lines that disappear (S-5).
- `src/loop/schedule-main.ts` (new), `src/loop/sync.ts`, `src/story/sync.ts`: `main` up to date (S-6).
- `src/loop/request-sync.ts` (new), `src/loop/request-pr.ts`: the integration branch and its pull request (S-8).

**Core.** `src/rules/service.ts` (new) decides, `src/cli/service.ts` (new) starts processes and waits (S-7).

## Interfaces
- `adoptions` — `({ commits, steps, target }) => { step, commit, facts }[]`, pure: the records that commits prove and that the live steps lack, in the order of the commits.
- `Fx-Record` — one line at the end of a commit message of the kernel: JSON with `story` (red), `changedTests` and `supportChanged` (review) or `n` (dispute).
- `finishLanding` — `(context, clock) => Promise<StepOutcome | undefined>`, in `src/loop/land.ts`: finishes a landing cut after its merge (the `landed` record, the state commit, the worktree); undefined when there is no merge of the story tip to finish (a branch is gone, the story branch was not merged or was abandoned), or when nothing was missing and this checkout holds the `landed` record; when nothing was missing and only the integration tip holds that record, it answers `already landed on <branch>`. `runStory`, the loop of `fx story run`, calls it first.
- `adoptCommits` — `(context, clock) => Promise<{ adopted, moved }>`, in `src/loop/adopt.ts`: writes the missing records that the kernel's commits prove, without any agent; `moved` holds the problems of a commit that only a person can judge. `runStory` calls it next, for a story with no `landed` record.
- `toEnd` — `({ table, known, self }) => ProcessRow[]`, pure: the processes to signal.
- `endOnSignal` — `(read, release) => void`, in `src/engine/running.ts`, `read` giving the process table: from the first SIGTERM, SIGINT or SIGHUP on, closes the gate, ends what the process started (SIGTERM, then SIGKILL after 5 seconds or at a second signal, then 1 second at most), waits for the writes that have begun, runs the undos, calls `release` and ends by that signal. `cli/main.ts` installs it for every command but `schedule run` and `review run`.
- `gated` — `(work: () => Promise<T>) => Promise<T>`, in the same file, the gate: the result of `work` only when no signal arrived before its start or since; else a promise that never settles. `appendRecord`, `git`, `execute` and `spawnCommand` go through it, among others.
- `EndReason` — gains `lost`.
- `requestHold` — `(steps, request) => { held, blocked? }`, as today; two `lost` ends of one stage in a row block; a `lost` end with `STAGE_PASSED` does not count.
- `Holder` — `{ pid, start }`: the field `start` is optional in the lease, the command files and `children.json`.
- `leaseVerdict` — gains the start time of the holder and of the process that has its pid; answers `live`, `stale` or `starting`.
- `parseJsonLines` — `(text, { strict }?)`: as today, but a torn last line is left out unless `strict`.
- `appendRecord` — as today, but heals the end of the file first: a torn last line is set aside, with the notice `STATE_TORN_LINE` on stderr. When the file still changes after 5 seconds and its last line is not whole, it throws an error without a code and writes nothing.
- `lookAtState` — `(root, uid) => Promise<{ problems, missing, torn, remember }>`, in `src/loop/seen-lines.ts`: compares the record files with `.fx/scheduler/seen.json`, which is `{ format: 1, files: { "<path of the record file>": ["<the first 22 characters of the base64 of the sha-256 of a line>"] } }`. `problems` has one `SCHEDULE_STATE_SHRUNK` for each file that lost lines, or for a memory that cannot be read; `missing` is the number of remembered lines that are gone, undefined when the memory cannot be read; `torn` names each torn line; `remember()` makes the state found the new base (`fx schedule run --accept-state`).
- `keepMain` — `(quiet) => Promise<ScheduleResult | undefined>`, a private method of the run in `src/loop/schedule-run.ts`: at a tick, moves a checkout that is behind only when `quiet` (nothing else runs), ends the run as `updated` on new code when `quiet`, and fetches again when a minute has passed. It uses `behindMain` and `moveMain(root, mainBranch) => Promise<problems>` of `src/loop/schedule-main.ts`; `moveMain` is the sync of `fx state sync` on the fetched branch.
- `syncState` — as today; heals torn files, saves the local texts in `.fx/sync/` with the pid and start time of the sync, and puts them back after a kill.
- `mergeRecords` — `(local, remote) => string | undefined`, pure: the text of `remote`, then the lines that only `local` has.
- `outcome updated` — a new outcome of `fx schedule run`, exit 0: its own code changed.
- `nextAction` — `(facts) => { kind: "schedule" | "import" | "restart" | "install" | "wait"; until?: number }`, pure; `until` is a time in milliseconds, given with `wait` when a time is what is waited for. `facts` is `{ now: number; scheduler: { running: boolean; endedAt: number | null; outcome: string | null; pausedUntil: number | null; refusals: number; changed: boolean }; copy: { running: boolean; startedAt: number | null; changed: boolean }; code: "same" | "changed" | "lockfile" }`: `endedAt` and `outcome` are null before the first run, `outcome` is `unreadable` for a result that cannot be read, `changed` says that a file it follows changed since its last run.
- `personLines` — `(told, { outcome, plan, started }) => { lines, told }`, pure, in the same file: the lines to print after a run, `waits for a person: <REQ> [<stage>] <codes>` when a wait is new or changed or its request was started, and `nothing to do`; `told` remembers what was printed.
- `core service` — `<checkout> [--data <folder>]`; stays up until a signal; exit 0 after a stop, 1 with a problem, 2 for a usage error.
- `fx request sync` — `<REQ> [--json]`; `{ head, main, changed, problems }`; exit 0 or 1.
- `fx request pr` — `<REQ> [--json]`; `{ request, url, head }` and the fields of the state commit, exit 0, or `{ request, problems }`, exit 1, as today. Its outcome stays `{ ok: true, url, head, already, state? }`: `already` is true only when an open pull request is adopted and a `pr_opened` record of its URL already names our head: no record is added. It is false when a record is added (the pull request was created, or adopted without such a record), and also for a pull request merged at our head, for which nothing is pushed or recorded and `state` is absent. New codes: `PR_RECORD_NOT_PUSHED`; `PR_EXISTS` for two open ones or one at another head.

## Data changes
- `schedule_ended` records may have the reason `lost`.
- Lease, command and child files gain `start`; files without it are still read.
- New private files, ignored by git: `.fx/scheduler/output/`, `.fx/scheduler/seen.json`, `.fx/torn/`, `.fx/sync/`, and `<data>/service/`.
- Commit messages of the kernel may end with an `Fx-Record` line.
- No new record file, no migration of a database.

## Stories
### S-1 — Committed work is adopted, never paid again
Component: kernel
Depends on: none
Interfaces: adoptions, Fx-Record, finishLanding, adoptCommits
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
Interfaces: toEnd, endOnSignal, gated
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
Interfaces: parseJsonLines, appendRecord, lookAtState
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
- **Eight stories.** At 6.0 USD a story, the average of W3, about 48 USD, and 5 for the gates. The red team added files to five stories: S-2, S-5 and S-6 now have seven, S-3 has six. The trial added one criterion each to S-3, S-5 and S-7.
- **S-8 and S-1 are the likeliest to pass their forecast**: seven files each, and states that must be built by hand.
- **`schedule-run.ts` changes in four stories** (S-3 to S-6), and also in S-3 of REQ-066: one after another only.
- **No file of these stories is changed by REQ-069** (its files are the review ones), compared on 2026-12-28.
- **The start time on macOS has the precision of a second.**
