---
format: 1
id: REQ-074
type: feature
title: The factory runs the chain by itself, from a validated design to an open pull request
wave: W3
components: [kernel, core]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
[Lot 3.5](../../../docs/bootstrap/03-waves.md) (rulings R-A2-2 to R-A2-4) and four [user needs](../../../docs/bootstrap/04-user-needs.md):

- **P-11** — one owner of the concurrency in one checkout.
- **P-19** — a stale lock is cleared only on proof that its holder is dead.
- **P-24** — refuse to start when the checkout is behind.
- **UN-2** — the factory works without a session that watches it.

Today `fx schedule run` starts the stages of a request, but a person must stay near it. A kill between a commit and its record makes the next run pay the same agent again. A stop can leave a paid engine alive. A sleep of the Mac can give the lease to a second scheduler. A cut write stops every reader. The scheduler never sees that its first request was merged. Nothing starts it again, nothing fills the copy of the core, and no command takes `main` into an integration branch.

Every state here is computed from commits, processes and records. None is declared.

## Scope
- S-1: work that is committed but not recorded is adopted, never paid again.
- S-2: an `fx` command that receives a signal ends what it started.
- S-3: a child whose end nobody saw is `lost`, not `failed`, and is started once more.
- S-4: a live process keeps its lease; only a holder proven dead loses it.
- S-5: a torn last line is repaired, records that disappear stop the scheduler, and a tick reads the records once.
- S-6: the scheduler keeps `main` up to date, and refuses to start when it cannot.
- S-7: `core service` keeps the scheduler and the copy of the core going, in a process of its own, and says when a person must act.
- S-8: `main` is taken into the integration branch, and a pull request that already exists is adopted.

## Out of scope
- A merge of a pull request: the lot ends at an open pull request.
- More than one child at a time, more than one service checkout for each service, a change of `max_parallel`.
- A service inside `core serve`, or any write of the core in a checkout: only `fx` writes there.
- The scheduler on Linux and the container on macOS: both refuse today, and still do. The rules without a platform are tested on both.
- A start at login (launchd, systemd): a person starts the service.
- Taking an `acceptance_fix` commit again: its check costs nothing.
- The security and probe lines that a new request lacks: REQ-076.
- Follow-up requests: a block that stays after an accepted `fx spec amend`; the cost of an agent run that is cut, and the temporary folders it leaves; `fx` committing `checklists/acceptance.yaml`.

## Stories
- S-1 — Committed work is adopted, never paid again
- S-2 — fx ends what it started on a signal
- S-3 — A lost child is not a failed one
- S-4 — A live process keeps its lease
- S-5 — State files heal, and never shrink in silence
- S-6 — The scheduler keeps main up to date
- S-7 — The service keeps the chain going
- S-8 — main is taken into the integration branch and an open pull request is adopted

## Notes
**Eight stories, not six** (ruling of the orchestrator, 2026-12-26). Same content and order as row 3.5: its row 2 is S-2 and S-3, its row 3 is S-4 and S-5, so that no story has more than seven files.

**Threat model.** Guarded: the records, the lease, the integration branch, the pull request, and the money of agent runs.
- *A pid used again.* A process is named by its pid and its start time, read from the process table. No signal goes to a pid whose start time is not the recorded one, and such a pid never holds a lease, a command file or a child entry.
- *A kill at any step.* Each story says what the next start does after a kill between two of its steps.
- *Links and shared folders under `.fx`.* The new files are private (0600) in private folders, opened without following a link, as the lease is today.
- *Output of agents on the disk.* The output of a child can hold what an agent printed. It stays in a private file under `.fx`, which git ignores, and is removed when the end is recorded. It enters no record.
- *Text of an agent in a commit message.* The facts that S-1 puts there are hashes, paths and test names that the same commit holds. The reason of a ruling is never put there.
- *A pull request of somebody else with the name of our branch.* Only one of the same repository, on our branch, to `main`, at our own head, is adopted.
- *Kernel code that changes under a running child.* `main` moves only when no child runs, and a scheduler whose own code changed ends.
- Not guarded: another process of the same user, which can write the lease, the records and `.git`. This is accepted: the agents are held by the command sandbox. `direct` on the Mac has no container, so no secret of value may be on that Mac (SEC-091, ruling R-A2-4).
- Not guarded: `SIGKILL` of an `fx` command leaves its engine alive until its own time limit. The scheduler sends it only 10 seconds after SIGTERM, when S-2 has ended everything. After a `SIGKILL` from outside, a second engine can run beside the first.

**Trial** (R-A2-4), made on 2026-12-27 and 28 on a small request (REQ-075) through `fx schedule run`, with a person who watched. The scheduler did not work alone: lines, amendments and resumes were made by hand. 3.20 USD recorded; two cut agent runs are in no record.

| Point | Result | Where |
|---|---|---|
| 1. each stage ends `done` | yes, but for a specs gate that failed and the end after a sudden kill | S-3 |
| 2. nothing waits for ever | yes | |
| 3. a landed story is seen | yes | |
| 4. stop in a build and a spec stage | the engine of a spec stage was alive 15 s after the stop; the build left nothing | S-2 |
| 5. window closed; scheduler killed | closed: nothing left alive. Killed: the child passed alone and was recorded `failed` | S-3 |
| 6. branch ahead of GitHub after the pull request | one state commit | S-8 |
| 7. plan before and after `fx state sync`, after the merge | `wait: merge` until a person ran `fx state sync`, then `delivered` | S-6 |
| 8. cost of a tick | about 17 s of processor time each minute | S-5 |
| 9. waits for a person | exit 0 each time | S-7 |

Also seen: a request stayed blocked after an accepted amendment (follow-up; the service of S-7 tells a person); command files of stopped children stayed (S-2); `checklists/acceptance.yaml` was not committed (follow-up); the record of the end of the `pr` stage stayed local, which is harmless (S-6). The verifier passed a story and later refused a changed text of it, rightly: a note only, no criterion.

**Items this request cites**: SEC-061, SEC-091. Of SEC-061 it covers one input that it adds: S-7 reads the result of the scheduler only in the boundary module of the core and checks each field against its form. SEC-091 is not changed: the threat model above states it, and the trial ran under it.

**Probe**: probe.md

**Facts measured on `main` `4f49eeb7`** (2026-12-26, macOS):
- `core import` is refused on the real records: line 3522 of `steps.jsonl` has a time without milliseconds, written by hand. Records are never rewritten. Lot 3.6 (the pull request of REQ-066) makes the core accept that form, not this lot; S-7 needs it on `main`. It is there since (`07b538f0`).
- 36 of 3,522 lines of `steps.jsonl` and 43 of 1,764 of `gates.jsonl` are earlier than the line before: a union sorted by time changes the order of `main` (S-6).
- One reading of the plan took 11 seconds of processor time for 64 requests, on a busy Mac. This is why S-7 does not start the scheduler more often than it must.
- `process.execve` of Node 26.14 keeps the pid (S-7).

**Build order.** One story after another, in their order. The lot starts after REQ-066 (its S-3 changes `schedule-state.ts` and `schedule-run.ts`, and its pull request corrects the times that the core refuses) and after REQ-072 (it changes `boundary.ts` and `main.ts` of the core). REQ-069 is never built beside it.

**If the lot must be smaller**: S-8, then S-7 can leave. S-1 to S-6 are useful alone; a person then starts `fx schedule run` and takes `main` by hand.

**For the user to decide** (each one is what the stories do, and is recommended):
- U-1: no option takes the lease of a live process; a person ends that process instead. Recommended: yes.
- U-2: when known records are missing, the scheduler stops, and a person accepts the new state with `--accept-state`. Recommended: yes.
- U-3: once a pull request is open, the scheduler never takes `main` into its branch by itself. Recommended: yes, so that a branch under review does not move.

**By hand in the pull request** (no agent writes them): in `docs/kernel/fx-commands.md`, `fx request sync`, `--accept-state`, the refusal `SYNC_UNFINISHED`, the outcome `updated` and the reason `lost`; in `docs/core/core-commands.md`, `core service`, and that a closed lid on battery still stops it; where step records are documented, the reason `lost`; the rows of `W2-debt.md` that this lot closes.
