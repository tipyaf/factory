---
format: 1
request: REQ-058
---
## Modules
Three independent stories of kind `tests`. No file under `src/` changes, so the interfaces below are those of the code as it is today: each one is what a test asserts, not something to build.

- **Scheduler lines** (S-1, unit). `src/story/schedule-lines.ts` and `src/story/schedule-format.ts` (business logic, pure) make every line `fx schedule` prints and read a command entry back. No unit test imports them; two new unit test files do, one per source file.
- **Review and fix round exits** (S-2, integration). `src/loop/review.ts` and `src/loop/fix.ts` (io) are proved through `fx story review` and `fx story fix` on the fixture repository of `test/support/story-repo.ts`, with its fake `claude`. The tests go into two existing files that already run on macOS only.
- **Box guard and red stop hook** (S-3, unit). `src/check/box-guard.ts` and `src/story/red-check.ts` (business logic, pure). The first has a unit test file, for `runsProjectCode` only; it gets the two other functions. The second gets a new file for `parseRedCheckArgs` and `stopHookWantsCheck`; `stopHookCommand` and `shellQuote` keep their test in `stop-hook-command.test.ts`.

## Interfaces
- `startedLine` — `(unit: StartedUnit) => string`: `started <request> <stage>: fx <command words joined with a space>`.
- `endedLines` — `(unit: EndedUnit) => string[]`. For `done`, `paused` and `stopped`: the one line `ended <request> <stage>: <reason>`, also when the unit has an output. For `no-progress`, `cap` and `failed`: `ended <request> <stage>: blocked: <reason>, exit <exit>`, with `-` for a `null` exit, then `  stdout: <text>` and `  stderr: <text>` in that order. The text loses its trailing white space only, inner line breaks stay; an empty or blank text, or no output, gives no line.
- `resultProblemLine` — `(problem: ResultProblem) => string`: `<path>:<line> <code> <message>`; without a line `<path> <code> <message>`; without a path `<code> <message>`.
- `summaryLines` — `(result: ScheduleResult) => string[]`: when the plan has at least one request that waits, `waiting:` then each of its `planLines` lines with two spaces in front, rank unchanged; no started request, deviation, delivered or ignored line. Last line, always: `schedule <outcome>: <n> started, <n> ended`. A `null` plan gives the last line only.
- `earliestPause` — `(plan: SchedulePlan) => string | null`: the detail of the earliest time, compared as times and not as text, among the entries whose first reason is `paused` with a detail; it is returned as written. A `paused` that is not the first reason does not count. None: `null`.
- `latestAt` — `(records: readonly { target: string; at: string }[], request: string) => string | undefined`: the latest `at`, as written, of the records of the request or of one of its stories (`REQ-010/S-1`, never `REQ-0101`). A date that cannot be read is passed over; of two equal times the first is kept. None: `undefined`.
- `parseCommandEntry` — `(text: string) => CommandEntry | undefined`: `{ pid, startedAt, command, scheduled }` and no other key, from a JSON object with an integer `pid` above 0, two strings and a boolean. `undefined` for a text that is not JSON, `null`, a list, a `pid` of 0, negative, not whole or a string, and any other field missing or of another type.
- `latestOfRequests` — `<T extends { target: string; step: string }>(records: readonly T[]) => Map<string, T>`: per request ID, the last record in file order whose step is `scheduled` or `schedule_ended`. A story target and any other step are left out.
- `standingLines` — `(standing: Standing) => string[]`. `current` is `null`: the one line `<request>: all stages done -> waiting for the merge`. Else two lines: `<request>: <stage> <state> -> <what>` and `  stages: design=<state> breakdown=<state> architecture=<state> specs=<state> build=<state> acceptance=<state> pr=<state>`. `<what>` is, first that applies: `fx <argv>` of the unit; `waiting for the person: <what>`; `waiting: <target> gate failed`; `waiting for the merge`; `waiting` when there is neither unit nor wait.
- `planLines` — `(plan: SchedulePlan) => string[]`, in this order: per entry that is neither delivered nor ignored, `<rank>. <request> <stage or ->` followed by ` start -> fx <argv>` or ` wait: <reasons>`, where a reason is its code, then its detail when it has one, joined with `, `; the rank counts printed entries only. Then `deviations:` and `  <request> waits (<reason>), <ahead> starts first` per deviation; `delivered: <ids>`; `ignored (no records): <ids>`. An empty list prints nothing, its title included.
- `distinctProblems` — `(problems: readonly ScheduleProblem[]) => ScheduleProblem[]`: the first of the problems with the same path, line and code, whatever their messages, in the order found. A difference in any one of the three keeps both.
- `problemLine` — `(item: ScheduleProblem) => string`: `<path>:<line> <code> <message>`.
- `requestIds` — `(names: readonly string[]) => string[]`: the names that are `REQ-` and at least three digits and nothing else, in numeric order (`REQ-999` before `REQ-1000`).
- `fx story review` — exits under test, on a green story whose reviewer wrote a file under `.fx/proofs`; on each of them the folder `.fx/proofs` of the story worktree does not exist when the command ends, and the exit code is 1. (a) The agent run fails after it started: its problem code is printed (`CONTEXT_LIMIT_REACHED`), one prompt, and no `review` and no `defect` record. (b) The usage limit refuses the run: `USAGE_LIMIT` is printed, one prompt, the last record is `paused` with its `until`, and there is no `review` and no `defect` record. (c) The review file is invalid in both attempts: two prompts, and the last record is the defect `review_failed`.
- `fx story fix` — exits under test. (a) Resumed round, tests changed: a commit after the review commit changes a test of the round; exit code 1, `TEST_CHANGED <path>` printed, no prompt, the last record is the defect `test_tampering`, and the branch tip has not moved. (b) Resumed round, nothing left to fix: the code is already corrected on the branch, so every proof and check passes; exit code 0, no prompt, `review closed on resume: 1 proof pass` printed, the last record is `review_fixed`, the branch tip has not moved and `git status --porcelain` is empty. (c) First round closed by its tests: exit code 0, one prompt, `review closed by tests: 1 proof now pass` printed, and the last two records are `review_red` and `review_fixed`.
- `runsProjectCode` — `(name: string, args: readonly string[]) => boolean`: `false` for the listed commands and first arguments only, `true` for everything else, an unknown command and a bare `gate`, `story`, `spec`, `design` or `schedule` included. It has its table of tests (REQ-051/S-4/AC-1).
- `riskFileChoice` — `(input: { envFile: string | undefined; realParent: string | undefined; realTempRoot: string | undefined }) => { file: string | undefined; note: boolean }`: `{ file: envFile, note: true }` when `realParent` is `realTempRoot` or a folder below it. `{ file: undefined, note: false }`, the default record, when any input is `undefined`, when `envFile` is empty, and when `realParent` is elsewhere, a folder whose name only begins with the root's (`/tmp-x` for `/tmp`) included. A root that ends with `/` is accepted.
- `riskRecordProblem` — `(facts: RiskRecordFacts & { currentUid: number }) => string | undefined`, the first that applies: `the record is not a regular file`; `the record belongs to another user`; `the record can be written by its group or others` (mode bit `0o020` or `0o002`, each alone); `the record is not JSON`; `the record is not a JSON object` (`null`, a list, a number); `the record format is not 1`; `the record has no accepted_at` (missing or not a string). `undefined`: the record is valid.
- `parseRedCheckArgs` — `(args: readonly string[]) => RedCheckArgs`: `{ ok: true, target, root, stopHook }` for one story target, an absolute `--root` and an optional `--stop-hook`, in any order. `{ ok: false }` without a target, with a second one, with a target that is not `REQ-nnn/S-n`, without `--root`, with `--root` last or relative, and for any other option.
- `stopHookWantsCheck` — `(input: string) => boolean`: `true` for a JSON object whose `stop_hook_active` is not `true` (absent included). `false` when it is `true`, for a text that is not JSON, and for `null`, a list or a number.

## Data changes
None.

## Stories
### S-1 — Tests on the lines the scheduler prints and reads
Component: kernel
Depends on: none
Interfaces: startedLine, endedLines, resultProblemLine, summaryLines, earliestPause, latestAt, parseCommandEntry, latestOfRequests, standingLines, planLines, distinctProblems, problemLine, requestIds
Predicted files:
- packages/kernel/test/unit/story/schedule-lines.test.ts
- packages/kernel/test/unit/story/schedule-format.test.ts

### S-2 — Tests on the exits of the review and of the fix round
Component: kernel
Depends on: none
Interfaces: fx story review, fx story fix
Predicted files:
- packages/kernel/test/integration/story/review-scratch.test.ts
- packages/kernel/test/integration/story/fix-resume.test.ts

### S-3 — Tests on the decisions of the box guard and of the red stop hook
Component: kernel
Depends on: none
Interfaces: runsProjectCode, riskFileChoice, riskRecordProblem, parseRedCheckArgs, stopHookWantsCheck
Predicted files:
- packages/kernel/test/unit/check/box-guard.test.ts
- packages/kernel/test/unit/story/red-check.test.ts

## Decisions
- D-1 — The three stories are of kind `tests`: the test author writes them against the current code, they must pass at once, and no developer run follows (cites: ADR-0011, TST-002)
- D-2 — S-1 and S-3 are proved by unit tests on the exported pure functions, with values as inputs; Stryker runs the unit tests only, so the same behaviour proved through `fx schedule` would leave the score at 0 (cites: CODE-004, TST-004, ADR-0014)
- D-3 — S-2 is proved by integration tests on the commands, not by a unit test with a fake loop: its exits are file removals, git commits and records, and its files are `io`, which has no mutation score (cites: CODE-004, TST-004)
- D-4 — Printed lines are compared whole, as the exact list the function returns: a person or a later lot reads these lines, and a partial match would let a changed word pass (cites: TST-004, ADR-0014)
- D-5 — A criterion names one decision and groups its cases in one table: one test for the accepted cases, one for the refused ones, a third only for a boundary such as equal times or `REQ-0101` (cites: TST-005, ADR-0012)
- D-6 — The 80 % is measured once per file after the lot, on `schedule-lines.ts`, `schedule-format.ts`, `box-guard.ts` and `red-check.ts`. A mutant that survives without changing any result listed above gets no test (cites: ADR-0014, ADR-0012)
- D-7 — The wiring already proved is not tested again: the kinds of record the guard opens, the note and the default record (REQ-051/S-4/AC-2), the exit codes of `fx red-check` (REQ-050/S-1/AC-2 and AC-3) and the lines of a whole scheduler run (REQ-033/S-9/AC-2) (cites: TST-005, ADR-0012)
- D-8 — S-2 reaches the resumed round through a developer run that the usage limit pauses, then a second `fx story fix`: this is the stop an unattended run meets, it leaves no defect to clear with `fx story retry`, and no `red` or `review_red` record is written by hand (cites: ADR-0042, TST-004)
- D-9 — S-2 changes the tests of a resumed round with a commit on the story branch: the round first throws away what is not committed, so an uncommitted change never reaches the check (cites: ADR-0011)
- D-10 — The failed review run of S-2 is a run stopped for its context, with `context: { mode: enforce, max_restarts: 0 }` in the fixture's `project.yaml`: a refusal before the agent starts leaves no `.fx/proofs`, because the review empties it first (cites: ADR-0070, TST-004)
- D-11 — The tests of S-2 go into two files already in the macOS list, because a new file would need an entry in `scripts/macos-integration-tests.txt`, outside the component (cites: TST-002, TST-004)
- D-12 — S-3 proves what the guard decides from given facts and claims nothing more; what the guard does not protect against stays as written in the ADR (cites: ADR-0071, ADR-0068)
- D-13 — No ADR is proposed: tests at the lowest level, their budget and the mutation target are already decided (cites: ADR-0012, ADR-0014, TST-004)

## Risks
- **Some lines the Need lists as run by no test are run.** The coverage of the Need sees the `fx` child processes of related tests only. `review closed by tests` (`fix.ts:254`) is reached by REQ-024/S-4/AC-1 in `fix-test-gap.test.ts`, which does not check the printed text; the output of a blocked unit by `schedule-run.test.ts` and the risk record that is not JSON by the integration `box-guard.test.ts`, both inside the test process. The stories keep their value: no unit test covers the last two, and S-2 adds the text for the first. The case (c) of `fx story fix` can be dropped if the budget is short.
- **A defect found while planning, not fixed here.** `runsProjectCode("constructor", ["x"])` throws a `TypeError` instead of returning `true`: `ALLOWED_FIRST` is a plain object and finds the inherited `constructor` (`toString` does the same). `fx` does not reach it today: `runCli` refuses an unknown command before it calls the guard. No test may state this as the expected behaviour; another request fixes it.
- **Order with REQ-056.** The build starts after REQ-056 is merged. It changes `loop/fix.ts`, so the line numbers of the request move, and the form of the records: S-2 reads the steps and kinds of the records only. The code and path of a changed test stay the same there. S-2 calls no command that needs a declared actor.
- **Read-only test files.** A developer run leaves the files under `test/` read-only on disk. The test of a changed resumed round must give itself the write permission before it writes and commits, or it fails with `EACCES` and proves nothing.
- **Mutants that change nothing.** Some type checks of `parseCommandEntry` repeat a later one: a list has no `pid`, and `Number.isInteger` already refuses a text. Such a survivor is entered in `.factory/mutation/equivalent.yaml` by a person, since that file is outside the component.
- **Time of the integration tests.** S-2 adds up to six tests that each make a repository, a red and a green, in the macOS job. Two exits in one repository would save time but hide which one failed.
- **`.fx/proofs` on the last exits.** The folder is ignored by git, so `git clean` between two attempts leaves it: only the removal in the review explains its absence. A test must also check that the reviewer's run was made, or a run that never wrote the folder would pass.
