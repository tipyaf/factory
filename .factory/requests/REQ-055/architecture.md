---
format: 1
request: REQ-055
---
## Modules
Two independent changes in the kernel; they share no source file.

- **Red gate** (S-1). `checkRed` (`src/story/red.ts`, business logic) decides that a run without a result is refused. `redGate` (`src/loop/red.ts`, io) tells it which files were run and which reports could not be read. `src/loop/story-tests.ts` (io) gives `redGate` an unreadable report as a value; every other caller keeps `runStoryTests` as it is today.
- **Amendment** (S-2). `amendSpec` (`src/loop/amend.ts`, io) returns on the problems of `checkProjectSpecs`, next to its two existing early refusals, before it lists the gates to run.

`redGate` serves `redStep` and the arbitration of a dispute before the green commit, so both get the refusal. The ruling after the green commit goes through the fix round's gate and is unchanged.

## Interfaces
- `RedCheck.testRun` — optional field of the `checkRed` input: `{ readonly files: readonly string[]; readonly unreadable: readonly string[] }`. `files`: the test files given to the runners, relative to the worktree. `unreadable`: the names of the runners whose report could not be read. Absent: `checkRed` answers exactly as today, also for `results: []`.
- `RED_NO_RESULT` — problem `{ code: "RED_NO_RESULT", message, line: 1 }`, no `path`, at most one per `checkRed` call, for both story kinds. Given `testRun` with at least one file: when no entry of `results` has a `file` among `testRun.files`, the message is `the run gave no result for the story's test files: <files joined with ", ">`; otherwise, when `testRun.unreadable` is not empty, it is `the report of the test command cannot be read: <runner names joined with ", ">`. With `testRun.files` empty there is no such problem. An entry with a `loadError` is a result. An entry with no `loadError` and no test is a result for the kind `code`, where `RED_NOT_FAILING` refuses it, and is not a result for the kind `tests`. When the problem is raised, `RED_NOT_FAILING no story test fails` is not; every other problem of `checkRed` is still reported.
- `readStoryRun` — `(context: StoryContext, worktree: string, files: readonly string[]) => Promise<{ results: TestFileResult[]; output: string; refused: Problem[]; unreadable: string[] }>`, exported by `src/loop/story-tests.ts`: today's body of `runStoryTests`, except that a report file whose text is not a JSON object (an empty or cut file) gives no result and adds the runner's name to `unreadable`. A report file that does not exist gives no result and is not in `unreadable`. A runner that ends with 126 is in `refused` only.
- `runStoryTests` — signature and result unchanged: `{ results, output, refused }`. It calls `readStoryRun` and throws an `Error` naming the runners when `unreadable` is not empty, as it throws today on such a report (internal error, exit 2).
- `amendSpec` — signature unchanged. When `checkProjectSpecs` gives problems, it returns `{ ok: false, problems: <those problems, in their order>, gates: [], files: <the amended files>, regated: [], design: false, architecture: false, breakdown: false, superseded: [], verifierSkipped: [] }`. No agent has run, `gates.jsonl`, `amendments.jsonl` and `steps.jsonl` have the same text as before, and no branch is created or moved.
- `fx spec amend` — on specs problems: exit code 1, one line `<path>:<line> <CODE> <message>` per specs problem, each once, and no `gate …` line; with `--json`, one document with `amended: false`, `regated: []`, `gates: []` and the specs problems in `problems`.

## Data changes
None. `RED_NO_RESULT` appears as a problem code in the existing `red_refused` and `defect` records of `steps.jsonl`; no record gets a new field.

## Stories
### S-1 — The red step refuses a test run that gives no result
Component: kernel
Depends on: none
Interfaces: RedCheck.testRun, RED_NO_RESULT, readStoryRun, runStoryTests
Predicted files:
- packages/kernel/src/story/red.ts
- packages/kernel/src/loop/red.ts
- packages/kernel/src/loop/story-tests.ts

### S-2 — An amendment with specs problems stops before any gate
Component: kernel
Depends on: none
Interfaces: amendSpec, fx spec amend
Predicted files:
- packages/kernel/src/loop/amend.ts

## Decisions
- D-1 — The refusal is decided in the pure `checkRed`, from values `redGate` passes, not in the loop (cites: CODE-004)
- D-2 — `checkRed` is told that files were run through the optional `testRun`; an empty `results` alone stays accepted, because the budget-only call and the round gate of `src/loop/fix.ts` pass it and the fix round is out of scope (cites: CODE-004, ADR-0011)
- D-3 — A new code, `RED_NO_RESULT`, instead of `RED_NOT_FAILING`: the fix round drops `RED_NOT_FAILING` as harmless, and it means that tests ran, which is false here and has no sense for a `tests` story (cites: CODE-002, ADR-0011)
- D-4 — One result among the run files is enough: a file without a result is not named when another has one, since the runners split the files by kind and platform (cites: ADR-0011)
- D-5 — In the red gate an unreadable report is a problem with a code instead of an uncaught parse error; it was never accepted as a red, and it still is not when another runner gave results (cites: CODE-002, ADR-0011)
- D-6 — The green step, the fix round and the acceptance fix keep `runStoryTests`, which still throws on an unreadable report: turning it into an empty run there would let the fix round accept it (cites: ADR-0011)
- D-7 — `redGate` returns `refused` before it calls `checkRed`, as today, so an exit 126 gives `TEST_RUN_REFUSED` and never `RED_NO_RESULT` (cites: CODE-002)
- D-8 — `RED_NO_RESULT` follows the red step's existing path for a refused red: a `red_refused` record, one retry with the problems, then the `red_failed` defect with the run's output (cites: ADR-0042)
- D-9 — `amendSpec` returns before `requestStories` and the gate loop; running the gates without the verifier is refused, since a passing record without a verdict would count as a valid gate (cites: ADR-0001)
- D-10 — The early return has the shape of the two existing ones, with `regated` empty and the stage flags false, because nothing was re-gated (cites: CODE-002)
- D-11 — `amendAccepted` and its check on `problems` stay: a missing checklist still adds a problem during the gate loop; the loop's comparison with the count of specs problems becomes a comparison with zero (cites: CODE-004)
- D-12 — S-1 is proved by unit tests on `checkRed` and by integration tests on `fx story red` with a runner that writes no report or a cut one; S-2 by integration tests on `fx spec amend`, as it adds no pure logic (cites: TST-004, TST-005, ADR-0012)

## Risks
- **A component without a runner.** With no `runners` in its stack profile, a story with test files was committed as red with nothing run; it is now refused with `RED_NO_RESULT`. This is the defect of N-1, not a regression, but such a project must name a runner.
- **A paid retry on a broken runner.** A runner that crashes for a reason of the environment costs a second test-author run before the defect, as `TEST_RUN_REFUSED` does today.
- **Path comparison.** `results` holds paths relative to the real path of the worktree and `testRun.files` paths relative to the worktree: the two must stay in the same form, or every red is refused. The existing test of a good red (`packages/kernel/test/integration/story/red.test.ts`) covers it.
- **Callers of `amendSpec`.** `fx spec write`, `architect`, `breakdown` and `fx design` call it and now get no gate record when the specs have problems. They still record their `*_gated` step as failed with the problems and print how to go on.
- **Platform list.** `fx story red` and the verifier run only in the macOS sandbox. A new integration test file would have to be added to `scripts/macos-integration-tests.txt`, which is outside the component; adding the tests to files already listed there (`red.test.ts`, `amend.test.ts`, `amend-request.test.ts` of `packages/kernel/test/integration/story/`) avoids it.
