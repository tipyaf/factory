---
format: 1
request: REQ-056
---
## Modules
Two independent changes in the kernel: S-1 and S-2 shrink the records of the tests after red; S-3, S-4 and S-5 name the actor of each decision.

- **Tests after red, the reader** (S-1). `src/story/integrity.ts` (business logic) decides everything: which record is the baseline, whether it can be checked, and which files differ. `src/loop/integrity.ts` (io) reads the worktree and, only when the fingerprint differs, the recorded commit. `src/loop/green.ts` and `src/loop/land.ts` (io) refuse a baseline that cannot be checked where they refuse a missing one today. `src/story/steps.ts` gets the type of the new field.
- **Tests after red, the writers** (S-2). `src/loop/red.ts`, `src/loop/fix.ts` and `src/loop/arbitrate.ts` (io) write the new field from one function of `src/loop/integrity.ts`. S-1 lands first, so no kernel version writes a record it cannot read.
- **Actor of a command** (S-3). `src/gate/override.ts` (business logic) decides from the environment, given as a value, who the actor is or why the command is refused. `src/cli/actor.ts` (io, new) prints the refusal for the commands. `fx gate override` and `fx story correct|retry|restart` call it first.
- **Actor of an amendment** (S-4). `amendSpec` (`src/loop/amend.ts`, io) refuses by itself and names the actor in its record, so every command that amends at its end is covered. The commands that pay an agent before they amend also check when they start.
- **Agent runs** (S-5). `src/engine/env.ts` (io) drops the actor from the environment of an agent run. The function of S-3 also refuses when the agent run marker is set, so every command of S-3 and S-4 gets that refusal with no change of its own.

The acceptance fix (`src/loop/acceptance-fix.ts`) compares two maps held in memory with `compareTests`; it writes no such record and does not change.

## Interfaces
- `TestsRecord` — `{ readonly fingerprint: string; readonly commit: string }`, exported by `src/story/steps.ts`. `fingerprint`: `sha256:` and 64 lower-case hex digits. `commit`: the full object name of a commit, 40 or 64 lower-case hex digits; never a branch, a tag, `HEAD` or a short name.
- `StepRecord.tests` — optional field `tests?: TestsRecord` of a line of `steps.jsonl`, for the steps `red`, `review_red` and an accepted `ruling`. `StepRecord.fingerprints` stays, for the records written before this request and for `design_validated`.
- `testsFingerprint` — `(files: Readonly<Record<string, string>>) => string`, pure, in `src/story/integrity.ts`: `fingerprintText` of the JSON text of the list of `[path, file fingerprint]` pairs, sorted by path in code unit order (not by locale). The order of the keys of `files` does not change the result. No file gives the fingerprint of `[]`.
- `redBaseline` — `(records: readonly StepRecord[], target: string) => RedBaseline | undefined`, pure, in `src/story/integrity.ts`; it replaces `redFingerprints`, which is removed. It reads the latest record of the target among `red`, `review_red` and accepted `ruling`, and never an earlier one. `undefined`: there is none.
- `RedBaseline` — `{ kind: "files"; fingerprints: Readonly<Record<string, string>> } | { kind: "digest"; tests: TestsRecord } | { kind: "invalid"; problem: Problem }`. A record with the key `tests` is `digest`, or `invalid` when `tests` is not an object holding the two strings in the form above; it is then never read through its `fingerprints`. A record without `tests` is `files` when `fingerprints` is an object whose values are all strings (an empty object included, as today), else `invalid`.
- `RED_RECORD_INVALID` — problem `{ code, message, line: 1 }`, no `path`. Message: `the latest red record of <target> cannot be checked: <reason>`. Reason: `it holds no test fingerprint`, `its test fingerprint is malformed`, `its commit is malformed` or `its file fingerprints are malformed`.
- `digestProblems` — `(input: { readonly target: string; readonly tests: TestsRecord; readonly current: Readonly<Record<string, string>>; readonly committed: Readonly<Record<string, string>> | undefined }) => Problem[]`, pure, in `src/story/integrity.ts`. Both maps are path to file fingerprint, host tests left out. When `testsFingerprint(current)` equals `tests.fingerprint`: `[]`, whatever `committed` is. Otherwise never empty: `RED_COMMIT_UNREADABLE` when `committed` is `undefined`; else the problems of `compareTests(committed, current)`; else, when that list is empty, `RED_COMMIT_MISMATCH`.
- `RED_COMMIT_UNREADABLE` — problem, no `path`, alone in its list. Message: `the test files of <target> differ from its latest red record, and the recorded commit <first 7 digits> cannot be read, so the files cannot be named`.
- `RED_COMMIT_MISMATCH` — problem, no `path`, alone in its list. Message: `the test files of <target> differ from its latest red record, but not from the recorded commit <first 7 digits>: the record does not describe its commit`.
- `compareTests` — signature, codes (`TEST_CHANGED`, `TEST_DELETED`, `TEST_ADDED`), messages, paths and order unchanged. It serves a `files` baseline as today and names the files of a `digest` baseline.
- `committedTests` — `(context: StoryContext, commit: string) => Promise<Readonly<Record<string, string>> | undefined>`, io, in `src/loop/integrity.ts`: the `fingerprintText` of each file under the component's `test/` folder at `commit`, host tests left out, read from the main checkout with `git ls-tree` and `git show`. `undefined` when the commit or any one of the listed files cannot be read. No file under `test/` at a readable commit gives `{}`.
- `checkIntegrity` — signature unchanged, `(context: StoryContext) => Promise<Problem[]>`. No baseline: `RED_MISSING`, as today. `invalid`: its problem alone. `files`: as today. `digest`: `digestProblems`, with `committedTests` called only when the fingerprint differs. The check of the host tests against the branch's last commit follows for `files` and `digest`, unchanged.
- `fx story green` — with an `invalid` baseline: exit code 1, `RED_RECORD_INVALID`, no agent run started and no record written. A fix round that resumes on an `invalid` baseline is refused with the same problem before any agent run, through `checkIntegrity`, and opens the `test_tampering` defect as for any problem of that check today.
- `fx story land` — with an `invalid` baseline: exit code 1, and the items `red-gate-passed` and `tests-intact` of the `build` checklist are `missing` with `RED_RECORD_INVALID` in their reason.
- `testsRecord` — `(context: StoryContext) => Promise<TestsRecord>`, io, in `src/loop/integrity.ts`: `testsFingerprint` of the files `filesUnder` lists under the component's `test/` folder, host tests left out, and `git rev-parse HEAD` of the story's worktree. Called after the step's commit, when the worktree holds no other change.
- `fx story red` — the `red` record holds `tests` and `story`, and no `fingerprints`.
- `fx story fix` — the `review_red` record holds `tests`, and `changedTests` and `supportChanged` when not empty as today, and no `fingerprints`. When the round added no commit, `tests.commit` is the current tip.
- `fx story arbitrate` — an accepted `ruling` record holds `tests` and no `fingerprints`; a rejected one holds neither, as today.
- `declaredActor` — `(env: Readonly<Record<string, string | undefined>>) => { readonly actor: Actor } | { readonly problem: Problem }`, pure, in `src/gate/override.ts`; it replaces `readActor`, which is removed. It reads `FX_ACTOR`: `user` and `orchestrator` are the actor; unset or empty is `ACTOR_MISSING`; anything else is `ACTOR_INVALID`, code and message unchanged.
- `ACTOR_MISSING` — problem `{ code, message, line: 1 }`. Message: `no actor is declared: write FX_ACTOR=user or FX_ACTOR=orchestrator in front of the command, never in a shell profile`.
- `commandActor` — `(context: Pick<CommandContext, "json" | "stdout">) => Actor | undefined`, io, in the new `src/cli/actor.ts`: `declaredActor(process.env)`. On a problem it prints and returns `undefined`, and the command ends with exit code 1. Text: `<CODE> <message>` on stdout. JSON: the one document `{ "problems": [{ "code", "message", "line" }] }`.
- `fx gate override` — wrong usage first (exit code 2), then the actor, before any state file is read. Without one: exit code 1, no record. With one: the `overrides.jsonl` record has `actor`.
- `fx story correct|retry|restart` — wrong usage and a missing project folder first (exit code 2), then the actor, before the story is opened. Without one: exit code 1, no line added under `.factory/state`, no tag, branch or worktree changed. With one: the `corrections.jsonl` record (`correct`) or the `overrides.jsonl` record (`retry`, `restart`) has `actor`.
- `RestartInput.actor` — optional `Actor` input of `planRestart`, copied to `override.actor` of the plan when given; the `restarted` step and the gate record do not change. `restartStory` takes it as an optional last parameter, as `retryStory` does.
- `amendSpec` — signature unchanged. First of all it calls `declaredActor(process.env)`. On a problem it returns `{ ok: false, problems: [<it>], gates: [], files: [], regated: [], design: false, architecture: false, breakdown: false, superseded: [], verifierSkipped: [] }`: no agent has run, no state file has changed and no branch has moved.
- `amendments.jsonl actor` — field `"actor": "user" | "orchestrator"` of every new line of `.factory/state/amendments.jsonl`, next to `by`. Older lines have none and stay valid.
- `fx spec amend` — without an actor: exit code 1 and `ACTOR_MISSING`, in the command's usual form (with `--json`: `amended: false`, `gates: []` and the problem in `problems`).
- `fx spec breakdown|architect|write` — without `--no-gate`: after the usage and project folder checks, `commandActor`; without an actor, exit code 1 before any agent run, worktree, branch or `*_written` record. With `--no-gate`: no actor needed.
- `fx design` — `fx design <REQ-nnn>`: `commandActor` before the first question and the first agent run, and before the check of the terminal. With `--no-gate`, and for `fx design validate`: no actor needed.
- `fx schedule run` — after the usage and project folder checks and before the lease: without an actor, exit code 1 in the form of the command's other refusals (text `<CODE> <message>` on stderr; JSON `{ "problems": [{ "path": "", "line": 1, "code", "message" }] }`), no lease, no child, no record. Its children inherit `FX_ACTOR`. `status`, `plan`, `hold`, `resume` and `stop` need none.
- `ACTOR_AGENT_RUN` — problem `{ code, message, line: 1 }` of `declaredActor` when `FX_AGENT_RUN` is defined, whatever its value (the empty text included) and whatever `FX_ACTOR` holds. Message: `this command records a decision and cannot run inside an agent run (FX_AGENT_RUN is set)`. `fx schedule run` still answers its own `SCHEDULE_AGENT_RUN` first.
- `agentEnv` — signature unchanged. `FX_ACTOR` is never in the result; every other `FX_` variable is kept, as today.

## Data changes
- `steps.jsonl`: a new `red`, `review_red` or accepted `ruling` record has `tests` (`TestsRecord`) in place of `fingerprints`. The field has a constant size: about 150 bytes, against about 43 kB per record today.
- `overrides.jsonl`, `corrections.jsonl` and `amendments.jsonl`: every new line has `actor`. The types keep it optional, for the lines already written.
- No line already written is changed or removed. A story started with an old record goes on with it until its next red, fix round or accepted ruling, which writes a new one; the latest record then decides alone.

## Stories
### S-1 — The check of the tests after red reads one fingerprint and a commit
Component: kernel
Depends on: none
Interfaces: TestsRecord, StepRecord.tests, testsFingerprint, redBaseline, RedBaseline, RED_RECORD_INVALID, digestProblems, RED_COMMIT_UNREADABLE, RED_COMMIT_MISMATCH, compareTests, committedTests, checkIntegrity, fx story green, fx story land
Predicted files:
- packages/kernel/src/story/integrity.ts
- packages/kernel/src/story/steps.ts
- packages/kernel/src/loop/integrity.ts
- packages/kernel/src/loop/green.ts
- packages/kernel/src/loop/land.ts

### S-2 — Red, fix round and ruling records hold one fingerprint and a commit
Component: kernel
Depends on: S-1
Interfaces: TestsRecord, StepRecord.tests, testsFingerprint, testsRecord, fx story red, fx story fix, fx story arbitrate
Predicted files:
- packages/kernel/src/loop/integrity.ts
- packages/kernel/src/loop/red.ts
- packages/kernel/src/loop/fix.ts
- packages/kernel/src/loop/arbitrate.ts

### S-3 — Override, correct, retry and restart require a declared actor
Component: kernel
Depends on: none
Interfaces: declaredActor, ACTOR_MISSING, commandActor, fx gate override, fx story correct|retry|restart, RestartInput.actor
Predicted files:
- packages/kernel/src/gate/override.ts
- packages/kernel/src/cli/actor.ts
- packages/kernel/src/cli/commands/gate.ts
- packages/kernel/src/cli/commands/story.ts
- packages/kernel/src/story/restart.ts
- packages/kernel/src/loop/restart.ts

### S-4 — An amendment requires a declared actor before any write or agent run
Component: kernel
Depends on: S-3
Interfaces: declaredActor, commandActor, amendSpec, amendments.jsonl actor, fx spec amend, fx spec breakdown|architect|write, fx design, fx schedule run
Predicted files:
- packages/kernel/src/loop/amend.ts
- packages/kernel/src/cli/commands/spec-check.ts
- packages/kernel/src/cli/commands/design.ts
- packages/kernel/src/cli/commands/schedule.ts

### S-5 — An agent run has no actor and cannot make a decision that needs one
Component: kernel
Depends on: S-3, S-4
Interfaces: declaredActor, ACTOR_AGENT_RUN, agentEnv
Predicted files:
- packages/kernel/src/gate/override.ts
- packages/kernel/src/engine/env.ts

## Decisions
- D-1 — The record holds one sha256 over the sorted pairs of path and file fingerprint, written as JSON text, so that no path can imitate a separator and the record has a constant size (cites: ADR-0011, ADR-0062)
- D-2 — The fingerprint alone decides whether the tests changed; the commit only serves to name the files, so a pruned commit never blocks a story whose tests are intact (cites: ADR-0011, ADR-0009)
- D-3 — Fingerprint and commit sit in one field `tests`, apart from `fingerprints`: the key tells the two record forms apart, and a half-written pair is one malformed value (cites: ADR-0062, CODE-004)
- D-4 — The latest record decides alone; when it is malformed the story is refused, and neither its old field nor an earlier record is used instead (cites: ADR-0011, CODE-002)
- D-5 — The commit is accepted only as a full object name, so that a record cannot hold a moving name such as `HEAD`, nor text that git would read as an option (cites: ADR-0011, ADR-0068)
- D-6 — Reading the record, comparing and choosing the refusal are pure functions; the loop only passes them the two maps it read (cites: CODE-004)
- D-7 — Three new codes instead of `TEST_CHANGED` without a path or `RED_MISSING`: a person must tell a changed test from a record that cannot be checked (cites: CODE-002)
- D-8 — One unreadable file of the recorded commit makes the whole commit unreadable: left out, it would be named as a test the developer added (cites: ADR-0011, CODE-002)
- D-9 — The commit is read from the main checkout, which shares its objects with the worktree: `git` in a worktree looks for nested repositories on each call, and one call per test file would repeat it hundreds of times (cites: ADR-0068)
- D-10 — The green step and the landing refuse an invalid record where they refuse a missing one, so no developer run is paid for a story that cannot be checked (cites: ADR-0011, CODE-002)
- D-11 — The three writers share `testsRecord`, which takes the tip of the worktree after the step's commit, so the recorded commit is the one that holds the fingerprinted files (cites: ADR-0011)
- D-12 — The reader lands before the writers, so each story leaves a kernel that reads every record it writes (cites: ADR-0062)
- D-13 — A missing actor is a problem with a stable code and exit code 1, not a usage error: the arguments are right and the declaration is absent; this replaces REQ-025/S-4/AC-1 and AC-2 (cites: CODE-002, ADR-0052)
- D-14 — `declaredActor` takes the environment as a value: it stays pure, and S-5 adds the agent run marker without changing a caller (cites: CODE-004)
- D-15 — The refusal lies in the commands; the inputs of the pure plans keep `actor` optional, so the unit tests of the plans that have no actor stay valid (cites: CODE-004, TST-004)
- D-16 — `amendSpec` reads the actor itself instead of getting it from its five callers, so a new caller cannot amend without one (cites: ADR-0052)
- D-17 — The commands that run an agent before they amend also check when they start, so no run is paid for an amendment that will be refused (cites: ADR-0052, ADR-0066)
- D-18 — `fx schedule run` always needs an actor, also when it would start only story runs: what it will start is not known before the first tick (cites: ADR-0052)
- D-19 — A restart names its actor in the override record, the one that holds `by`; the gate record and the `restarted` step written with it name nobody, as for a retry (cites: ADR-0052, ADR-0062)
- D-20 — The marker refuses as soon as it is defined, even empty, as `fx design validate` and `fx schedule` do; it stops a mistake, and the sandbox of the run stops an agent that means it (cites: ADR-0068)
- D-21 — The records are decided by unit tests on `story/integrity.ts` and `gate/override.ts`; the writers, the refusals before any write and the environment of a run are proved by integration tests on the commands (cites: TST-004, TST-005, CODE-004)
- D-22 — No ADR is proposed: the shape of a state record and a required declaration apply ADR-0011, ADR-0052 and ADR-0062, and the move to the database is ruling R3 of the W2 review (cites: ADR-0011, ADR-0052, ADR-0062)

## Risks
- **A changed test is named from the recorded commit.** If the record names a commit that does not hold the fingerprinted files, the names can be wrong or incomplete; the story is refused all the same. A link under `test/` is one case: the worktree gives the text it points to and the commit gives its path, so the link can be named beside the file that changed.
- **Cost of a refusal.** Naming the files runs one `git show` per test file (several hundred for the kernel). It happens only when the tests changed, before a defect.
- **An unreadable record stops the story.** Only a later record clears it, which means a new red after `fx story restart`; that command is itself refused (`RESTART_NOTHING`) while the integration branch and the story text have not moved, and a person then decides. Refusing is the choice of the request: such a record is never read as "no change".
- **Existing tests to update, S-1**: `redFingerprints` is imported by `integrity.test.ts`, `fix-fingerprints.test.ts`, `live-steps.test.ts` and `dispute-records.test.ts` of `packages/kernel/test/unit/story/`.
- **Existing tests to update, S-2**: the field `fingerprints` of a new record is read by `red.test.ts`, `arbitrate.test.ts`, `fix-round.test.ts`, `restart-run.test.ts` and `story-branch.test.ts` of `packages/kernel/test/integration/story/`. The tests that write an old record by hand (`land-superseded.test.ts`) stay as they are and prove that old records are still read.
- **Existing tests to update, S-3**: `run` of `packages/kernel/test/support/temp-workspace.ts` must declare `FX_ACTOR=user` by default, over any inherited value, or about thirty integration test files fail; a test of the refusal passes an empty value. `read-actor.test.ts` (unit) and `override-actor.test.ts` (integration) of REQ-025/S-4 change with the behaviour they prove.
- **Existing tests to update, S-4 and S-5**: the `design-session*.test.ts` files call `runDesignSession` in the test process, so `amendSpec` reads the environment of vitest. `packages/kernel/test/support/design-session.ts` must set `FX_ACTOR` and remove `FX_AGENT_RUN` around the call, then restore both; without the second, these tests fail when an agent runs them.
- **Documentation outside the component.** `docs/kernel/fx-commands.md`, `README.md` and `docs/bootstrap/02-spec-format.md` cannot be predicted files of a kernel story. A person updates them in the request's pull request: which commands need an actor, `FX_ACTOR=user` in front of the command and never in a shell profile, and the field `tests`. The message of `ACTOR_MISSING` says the same meanwhile.
- **Habits.** From the merge on, every session and person that overrides, corrects, retries, restarts, amends or runs the scheduler must declare an actor. The refusal comes before any write or paid run, so a forgotten declaration costs one more command.
- **Platform list.** A new integration test file that runs an agent or the specs gate must be added to `scripts/macos-integration-tests.txt`, outside the component; adding the tests to files already listed there avoids it.
