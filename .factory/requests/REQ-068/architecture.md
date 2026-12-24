---
format: 1
request: REQ-068
---
## Modules
Pure functions of `src/check/**` decide on texts and records. Thin modules of `src/loop/**` read git objects, the kept records, GitHub and the box. Every new module has a name that starts with `review-`; the reviewer of the story loop (`src/story/review.ts`, `src/loop/review.ts`) does not change.

**The verdict** (S-1)
- `playbooks/pull-request-review/findings.schema.json` (new): the closed shape of every file that this request reads. Data, not code, so that an old record can be read with the shape it was written with.
- `src/check/review-shape.ts` (new): checks a value against that schema.
- `src/check/review-examine.ts` (new): what a script can say about the file of the reviewer.
- `src/check/review-verdict.ts` (new): what the session displayed, the verdict, the report.
- `src/loop/review-inputs.ts` (new): reads the commits and fills the folder that the session reads.
- `src/cli/commands/review.ts` (new): the command `fx review`.

**The records** (S-2)
- `src/check/review-journal.ts` (new): the chain, the round, the answers, the decisions, the verdict of now.
- `src/loop/review-journal.ts` (new): the folder, the lock, the append.
- `src/loop/review-pull.ts` (new): the facts of the pull request from GitHub.

**The run in the box** (S-3)
- `src/check/review-session.ts` (new): the command of the session, the state of a session from its log, what the next attempt is, one file from two sessions.
- `src/loop/review-box.ts` (new): the only module that reaches the box: folder, files, clone, install, session, results.
- `src/loop/review-run.ts` (new): one review from the first attempt to its record.
- `src/cli/review-lint-main.ts` (new): the lint for the reviewer, without any package.

**The proofs** (S-4)
- `src/check/review-proof.ts` (new): the result of a proof, and what may be closed or withdrawn.
- `src/cli/review-replay-main.ts` (new): runs in the box, from the kernel of `main`, one command after another in new copies.

**The merge** (S-5)
- `src/check/review-gate.ts` (new): the setting, the answer of the gate.
- `src/loop/review-gate.ts` (new): reads the setting from `main`, the records and the commits.

**The kept GO** (S-8)
- `src/check/review-join.ts` (new): the comparison of two heads, the lines of a joined state record.
- `src/loop/review-join.ts` (new): proves what a join of `main` holds, runs the proofs again, adds the entry.

**The comparison** (S-6)
- `src/check/review-compare.ts` (new): the cases, the labels, the counts, the memory.
- `src/loop/review-compare.ts` (new): reads the branch of the set, runs the trials, keeps the results.

**The correction** (S-7)
- `src/check/review-correct.ts` (new): what each agent gets, and what its file of answers is worth.
- `src/loop/review-correct.ts` (new): the worktree, the two runs, the checks, the commits.

**By hand, outside the stories**: the list in the Notes of the request.

## Interfaces
- `findings.schema.json` — a JSON Schema limited to the keywords that `conform` knows. Definitions: `review` (the file of the reviewer), `facts`, `answers`, `envelope`, `result`, `record`. Every object is closed, every text and list has a limit.
- `conform` — `(schema: unknown, name: string, value: unknown) => { readonly value: unknown } | { readonly problems: readonly Problem[] }`, pure. `REVIEW_SHAPE` for each fault, with the place in the value; a keyword that it does not know in the schema is a fault too, never ignored.
- `review file` — the only file the reviewer writes: `format: 1`, `summary`, `guarantees`, `files`, `findings`, `test_proofs`, `claims`, `not_verified`, and from round 2 `rechecks` and `missed_low`. It has no key for a verdict. `guarantees`: `{ guarantee, tried: [{ input, result }] }`, at least one of each. `files`: `{ path, read: reviewed | not_reviewed, result?: no_defect | reported | seen_not_reported, why?, seen?, earlier_note? }`. `test_proofs`: `{ target, wrong_build, caught_by: { test } | { finding } | { criterion } }`. `claims`: `{ claim, result: holds | refuted | not_checkable, evidence?, finding? }`, where `evidence` is a command with exit 0 and its output, or a quote.
- `finding` — `{ id, severity: high | medium | low, class, title, where: [place], problem, criterion?, rule?, proof, expected, closed_when, status: confirmed | plausible, origin? }`. `id` is `R<round>-<n>`. A `place` is `{ file, line, quote, version?: head | base }`, or `{ file, whole: true }` for a file without lines. `class` is one of the 17 of the draft, or `architecture`.
- `proof` — `{ read: <text> }`, or `{ command, exit, output, harmless }`: a shell command that starts at the root of a copy of the clone, exits with another code than 0 while the defect is there and with 0 once it is gone. `harmless` names a state without the defect: `{ on: "base" }`, or `{ after: <shell command run first in a new copy, that repairs it> }`.
- `recheck` — `{ id, result: closed | open | withdrawn | stands | cannot_tell, evidence, where?, proof? }`. `where` is a place of the head. In a recheck, `proof` is `{ command, exit: 0, output, breaks: <shell command run first in a new copy, that puts the defect in> }`.
- `ReviewFile` — one file of the change: `{ path, kind: code | document | record, change: added | modified | deleted | reverted }`. `record` is a file `.factory/state/<name>.jsonl` with mode `100644` on each side where it exists; else `code` when `readScope` says `code` or does not name the file; else `document`. The kind of the review is `code` when one file is `code`, else `documents`.
- `envelope` — what a review was given, computed by script: `format, pr, trial, round, attempt, head, main, merge_base, changed_files, files_to_cover, targets, records_broken, text_sha256, schema_sha256, review_kind, model, effort, mode, limit_minutes, facts_sha256, description_sha256, answers_sha256, replays_sha256, previous: null | { head, record_sha256 }`. Two builds of the same review give the same bytes.
- `record` — what is kept of one review: `{ format, envelope, review, result, seen, made_by: hand | run, sessions: [{ attempt, state, cost_usd, model }], model: <answered> | null, replays }`. `seen` is the answer of `displayed`. The schema has all of these from S-1; until S-3 `sessions` is empty, `model` null and `made_by` is `hand`; until S-4 `replays` is empty. S-1 writes trial records only (`envelope.trial` is true).
- `testTargets` — `(input) => string[]`, pure: `REQ-n/S-n/AC-n` for each criterion of a story file whose text differs between the merge base and the head, and the path of each test file (`.test.` in its name) that was added or modified, limited to the files to cover.
- `recordFaults` — `(base: string | undefined, head: string | undefined) => string | undefined`, pure: why a state record is broken: a line of the base is lost or changed (counted with repetition, whatever the order), a line is not a JSON object, or the file is removed.
- `examine` — `(input: { envelope, review, previous: records, answers, read: (version, file) => lines | undefined }) => { readonly problems: readonly Problem[]; readonly open: ReadonlyMap<string, OpenFinding> }`, pure. The codes are those of S-1. A file with one problem gives no verdict.
- `displayed` — `(input: { logs: readonly string[], files, changed: lines per file }) => { readonly finished: boolean; readonly not_seen: readonly string[]; readonly not_displayed: readonly { path; ranges }[] }`, pure: from the event logs of the sessions of the review, in order. `finished` is that of the last one.
- `decide` — `(input: { envelope, review, open, seen, decisions }) => ReviewResult`, pure. `ReviewResult` is `{ verdict: "GO" | "NO-GO" | "DECIDED-BY-USER", blocking, to_settle, accepted, decided_by_user, low, not_covered, not_seen, not_displayed, records_broken, unfinished, undecided, came_back }`.
- `reviewReport` — `(record, result) => string`, pure. First line `VERDICT <verdict> <head>`, or `TRIAL VERDICT <verdict> <head>`. Every text of the reviewer is made harmless and follows a line that says it is data.
- `buildReview` — `(input) => Promise<ReviewInputs | { readonly problems }>`, io, in `src/loop/review-inputs.ts`: the envelope and the texts, from git objects only. The text of the review and the schema come from `main`, or from the commit of `--text` in a trial.
- `fx review` — `prepare`, `lint`, `check` (S-1); `prepare --pr`, `check --pr`, `answer`, `accept`, `decide`, `status` (S-2); `run` (S-3); `gate` (S-5); `compare` (S-6); `correct` (S-7); `keep` (S-8). Every action has `--json`. Exit code 0 when what it computes lets the change pass, or when there is no verdict to compute and all went well; 1 on NO-GO, on a refusal, and always for the verdict of a trial; 2 on wrong usage, or when no verdict can be computed.
- `FX_REVIEW_RECORDS` — environment variable: the absolute path of the folder of the records. `REVIEW_RECORDS_FOLDER` when it is absent, relative, a link, readable by others, or inside a git work tree.
- `journal` — file `<records>/pr-<n>/journal.jsonl`, append-only. Each line: `{ format: 1, seq, at, kind: attempt | attempt-end | record | answers | decision | kept, previous: <sha256 of the line before, null first>, ... }`. The files it names are beside it, each with its sha256 in the line, the schema of each record included.
- `readJournal` — `(text: string, files) => { readonly entries } | { readonly problems }`, pure: `REVIEW_JOURNAL_BROKEN` with the `seq` of the first line that is changed, missing or out of order, or whose file has another sha256.
- `nextReview` — `(entries, head: string) => { readonly round: 1 | 2 | 3 | 4; readonly attempt: number } | { readonly problems }`, pure: the round is computed, never given. Round 4 exists only after a decision `one-more-round` of the user.
- `answerProblems` — `(input: { open, answers, history: entries, between: readonly string[] }) => readonly Problem[]`, pure, in `src/check/review-journal.ts`: what is wrong in a file of answers; `between` holds the commits between the head of the findings and the new head. Used by S-2 and S-7.
- `findingPrint` — `(finding) => string`, pure: sha256 of its place, class and texts. Answers and decisions carry it.
- `stateNow` — `(entries, head) => ReviewResult & { readonly since: number } | { readonly none: string }`, pure: the verdict of the last record for exactly this head, with the decisions taken after it. `none` says why there is no verdict.
- `PullRequest` — `{ number, title, description, head, base, branch, state, foreign }`, read by `readPullRequest(root, number)` with `gh`, in `src/loop/review-pull.ts`. `foreign` is true when the branch is in another repository.
- `SessionState` — `finished | unfinished | declined | ceiling | failed`, given by `sessionState(log, exitCode, model)`, pure, with the model that answered and the cost reported.
- `ReviewPorts` — `{ readonly run: (script: string, args: readonly string[], seconds: number) => Promise<{ exit: number | null; stdout: string; timed_out: boolean }>; readonly put: (folder: string, files: ReadonlyMap<string, Uint8Array>) => Promise<void>; readonly get: (path: string) => Promise<Uint8Array | undefined>; readonly claude: string; readonly replay: (folder: string, runs: readonly ReplayRequest[]) => Promise<readonly ReplayRun[]>; readonly now: () => Date }`, in `src/loop/review-box.ts`. `run` starts one of the fixed scripts, in the box or, in a test, on this machine; `claude` is the program of the session; `replay` comes with S-4.
- `nextAttempt` — `(attempts, limits, trial: boolean) => { readonly start: { model, files } } | { readonly stop: string }`, pure: what follows a session that did not finish.
- `runReview` — `(root, input: { pr | trial, head, model, effort, mode, limits }, ports) => Promise<ReviewOutcome>`, io: the whole of one review. A `trial` holds the two commits, the title, the description and the commit of the text.
- `review` — section of `.factory/project.yaml`, read from `main`: `code` and `documents`, each `{ model, effort, minutes, session_usd, total_usd }` with the full name of the model, and the optional `gate`. No default: without a section, `run` refuses. The values are written by hand with the build.
- `forbidden objects` — before a session starts, `git rev-list --objects` of `origin/review-set` gives every object of that branch, the empty file and the empty tree left out. `REVIEW_SET_PRESENT` when the clone of the session has one of them, a ref, a remote or an alternate object store. When the branch does not exist, a comparison refuses, and a review of a pull request goes on with the three other checks.
- `ProofResult` — `still there | gone | cannot tell`, given by `proofResult(run)`, pure: exit 0 is `gone`; 124, 126, 127, above 128, a timeout, an output above the limit and a start that failed are `cannot tell`; any other code is `still there`.
- `ReplayRequest` — `{ command, state: head | base | { change: <shell command run first>, files?: readonly string[] } }`; `files` are those of which the change must touch at least one. `ReplayRun` — `{ result: ProofResult, exit: number | null, seconds, output }`.
- `replays` — `{ id, print, purpose: finding | correction | withdrawal, on_head: ReplayRun, on_other: ReplayRun | null, accepted: boolean }` for each proof that was run. For a finding, `accepted` is `still there` on the head where it was written, and `gone` in its harmless state; for a correction, `gone` on the new head, and `on_other` is null; for a withdrawal, `gone` on the head and `still there` after `breaks`.
- `replayProofs` — `(root, input: { base: string, head: string, proofs: readonly { id, print, purpose, requests: readonly ReplayRequest[] }[] }, ports: ReviewPorts) => Promise<replays>`, io, in `src/loop/review-run.ts`: a new folder in the box, the runs, the folder removed. No session, no journal. An error of the box makes each run `cannot tell`.
- `kept entry` — line of the journal, `{ from, head, main, joined, replays }`; `joined` lists the state records joined by hand. Only a GO is kept, never a DECIDED-BY-USER.
- `closeProblems` — `(input: { envelope, rechecks, open, replays, changedSince }) => { readonly problems: readonly Problem[]; readonly stands: readonly string[] }`, pure: the `closed` that make the file unusable, and the withdrawn findings that stay open.
- `review.gate` — the optional setting that opens the gate: `{ decision: <id of a recorded decision>, min_found: <share from 0 to 1>, max_false: <number a case> }`. This request writes no value for it.
- `gateAnswer` — `(input: { setting: unknown, comparisons: readonly comparison[], version: { text, schema, model, effort }, state: ReviewResult | { none: string }, record: record | undefined, kept: kept entry | undefined, join: { joined } | { fault } | undefined, head: string }) => { readonly answer: "closed" | "pass" | "refused"; readonly why: string }`, pure. `fx review gate --pr <n> --head <sha>` prints `REVIEW GATE <answer> <why>` as its only line, with exit code 0 for `pass` alone.
- `recordJoinFault` — `(ours: Buffer | undefined, theirs: Buffer | undefined, joined: Buffer) => string | undefined`, pure: why a joined state record is not exactly the lines of both sides, each in its order.
- `joinFault` — `(root, from: string, head: string) => Promise<{ readonly joined: readonly string[] } | { readonly fault: string }>`, io, git objects only: whether the commits between two heads are automatic merges of `main`, but for state records that `recordJoinFault` accepts. An error of git is a fault.
- `sameChange` — `(before, after) => string | undefined`, pure: why two heads do not hold the same change. `before` and `after` are `ReadonlyMap<path, { kind, added: readonly string[], removed: readonly string[] }>`; the lines of a `record` are left to `recordJoinFault`.
- `review set` — branch `review-set`, without a common commit with `main`: `cases/<id>.json`, each `{ format: 1, id, planted: boolean, pr, main, head, title, description, defects: [{ id, first_seen: first_review | later, class, severity, where: [{ file, from, to }], text, corrected_by: <commit of main> }] }`. The expected verdict is not a field: `decide` computes it. A planted case has `pr: null` and no `corrected_by`, and its head is on a branch `review-planted/<id>`, because an object of `review-set` in the clone is refused.
- `labels` — file `labels.json` of a comparison: for each finding, by its fingerprint, `{ defect: <id> }`, `new` or `false`, with who said it and why.
- `scoreVersions` — `(input: { cases, runs, labels }) => { readonly versions } | { readonly problems }`, pure: found, missed, false and new, for each version, class and `first_seen`, with the lowest and highest run. Planted cases are counted apart.
- `comparison` — file `comparisons/<id>/comparison.json` in the folder of the records: `started_at`, `set_cases`, the versions (`text`, `schema`, `model` asked and answered, `effort`, `mode`), the set commit, the sha256 of `review.gate` on `main` at the start or null, the runs, the counts, and for each version `share_found` and `false_a_case`, each with its lowest and highest run.
- `mode` — `one`; `second-pass`, a second session that gets the guarantees of the first and not its findings; `joined`, two sessions that know nothing of each other. The findings of the last two are joined and numbered again. Only a comparison may use the last two, until a decision.
- `joinReviews` — `(first, second) => review file`, pure, in `src/check/review-session.ts`: one review file from two, with the findings numbered again.
- `memory` — one fact of the facts file, so covered by `facts_sha256`: withdrawn findings of every journal whose files the change touches: given to the reviewer as data, at most 20, the newest first. It never changes a result.
- `correctionPlan` — `(input: { open, files: readonly ReviewFile[], head: readonly string[] <every path of the head>, components: readonly { id, path }[], stories: ReadonlyMap<criterion, path> }) => { readonly tests: readonly string[]; readonly may_pass: readonly string[]; readonly developer: readonly string[]; readonly stories: readonly string[]; readonly writable: readonly string[] } | { readonly problems }`, pure.
- `runCorrection` — `(root, pr, head, options, ports) => Promise<CorrectionOutcome>`, io: a new worktree on the branch of the pull request, the test author, then the developer, then the checks, the commit, and the answers in the journal.

## Data changes
- New folder outside every clone, named by `FX_REVIEW_RECORDS`, mode `0700`, files `0600`: `pr-<n>/` and `comparisons/`. Nothing goes in `.factory/state`, which is public.
- New optional section `review` in `.factory/project.yaml`, by hand.
- New branch `review-set`, by hand, never merged.
- The cost of a review session is in the journal, not in `runs.jsonl`. The two runs of a correction are agent runs like others, with the target `PR-<n>`.

## Stories
### S-1 — Compute the verdict of a review from a checked findings file with `fx review prepare`, `lint` and `check`
Component: kernel
Depends on: none
Interfaces: findings.schema.json, conform, review file, finding, proof, recheck, ReviewFile, envelope, record, testTargets, recordFaults, examine, displayed, decide, reviewReport, buildReview, fx review
Predicted files:
- packages/kernel/playbooks/pull-request-review/findings.schema.json
- packages/kernel/src/check/review-shape.ts
- packages/kernel/src/check/review-examine.ts
- packages/kernel/src/check/review-verdict.ts
- packages/kernel/src/loop/review-inputs.ts
- packages/kernel/src/cli/commands/review.ts
- packages/kernel/src/cli/commands.ts

### S-2 — Keep the records of a pull request: round, chain, answers and decisions
Component: kernel
Depends on: S-1
Interfaces: FX_REVIEW_RECORDS, journal, readJournal, nextReview, answerProblems, findingPrint, stateNow, PullRequest, envelope, decide, buildReview, fx review
Predicted files:
- packages/kernel/src/check/review-journal.ts
- packages/kernel/src/loop/review-journal.ts
- packages/kernel/src/loop/review-pull.ts
- packages/kernel/src/loop/review-inputs.ts
- packages/kernel/src/cli/commands/review.ts

### S-3 — Run one review as a new session in the box, and continue one that did not finish
Component: kernel
Depends on: S-2
Interfaces: ReviewPorts, SessionState, nextAttempt, joinReviews, runReview, record, review, forbidden objects, PullRequest, journal, displayed, fx review
Predicted files:
- packages/kernel/src/check/review-session.ts
- packages/kernel/src/loop/review-box.ts
- packages/kernel/src/loop/review-run.ts
- packages/kernel/src/cli/review-lint-main.ts
- packages/kernel/src/cli/commands/review.ts

### S-4 — Run the proofs again in the box, and close or withdraw a finding only on their result
Component: kernel
Depends on: S-3
Interfaces: ProofResult, ReplayRequest, replays, replayProofs, closeProblems, proof, recheck, ReviewPorts, runReview, fx review
Predicted files:
- packages/kernel/src/check/review-proof.ts
- packages/kernel/src/cli/review-replay-main.ts
- packages/kernel/src/loop/review-box.ts
- packages/kernel/src/loop/review-run.ts
- packages/kernel/src/loop/review-inputs.ts
- packages/kernel/src/loop/sandboxed.ts
- packages/kernel/src/cli/commands/review.ts

### S-5 — Let the merge ask for the record of a review, closed until the threshold is decided and reached
Component: kernel
Depends on: S-6, S-8
Interfaces: review.gate, gateAnswer, kept entry, joinFault, comparison, record, stateNow, journal, fx review
Predicted files:
- packages/kernel/src/check/review-gate.ts
- packages/kernel/src/loop/review-gate.ts
- packages/kernel/src/cli/commands/review.ts

### S-6 — Compare two versions of the review on the fixed set, and remember the withdrawn findings
Component: kernel
Depends on: S-4
Interfaces: review set, joinReviews, labels, scoreVersions, comparison, mode, memory, forbidden objects, runReview, fx review
Predicted files:
- packages/kernel/src/check/review-compare.ts
- packages/kernel/src/loop/review-compare.ts
- packages/kernel/src/loop/review-run.ts
- packages/kernel/src/loop/review-inputs.ts
- packages/kernel/src/cli/commands/review.ts

### S-7 — Correct a refused pull request with a new developer run
Component: kernel
Depends on: S-4
Interfaces: correctionPlan, runCorrection, answerProblems, PullRequest, journal, findingPrint, fx review
Predicted files:
- packages/kernel/src/check/review-correct.ts
- packages/kernel/src/loop/review-correct.ts
- packages/kernel/playbooks/prompts/review-tests.md
- packages/kernel/playbooks/prompts/review-correction.md
- packages/kernel/src/cli/commands/review.ts

### S-8 — Keep a GO when only `main` was joined, state records included, proved by script
Component: kernel
Depends on: S-4
Interfaces: kept entry, recordJoinFault, joinFault, sameChange, replayProofs, stateNow, record, PullRequest, journal, fx review
Predicted files:
- packages/kernel/src/check/review-join.ts
- packages/kernel/src/loop/review-join.ts
- packages/kernel/src/cli/commands/review.ts

## Decisions
- D-1 — The verdict, the round, the state of a session and the result of a proof are pure functions on texts; only `src/loop` touches git, the folder, GitHub and the box (cites: CODE-004)
- D-2 — The shape is a data file checked by a small checker of ours, not a library: an old record needs the shape it was written with, and a new dependency would sit in the path of the merge (cites: ADR-0068)
- D-3 — The text and the schema come from `main`, never from the change; so a change of the review is judged by the old one (cites: ADR-0068)
- D-4 — Before S-2 exists, `prepare` and `check` know trials only, and a trial never exits with 0: no caller can take one for a GO (cites: CODE-002)
- D-5 — One table of file kinds, the one of REQ-067; the review adds the kind `record` in the code, and what the table does not name is code (cites: CODE-002)
- D-6 — The records are outside the repository in a folder named by the environment, not by `project.yaml`: the path differs on each machine, and the repository is public (cites: ADR-0068, ADR-0072)
- D-7 — The attempt is in the journal before its session starts, so that a result thrown away leaves a trace (cites: CODE-002)
- D-8 — The session runs as the account of the box that is signed in to Claude, with no network for its commands and no credential in reach, and not through `runAgent`: that one starts Claude on the machine of `fx`, gives it Write and Edit, and has no ceiling of cost (cites: ADR-0071, ADR-0065)
- D-9 — The description of the author enters the box folder only when a script has found a valid list of guarantees; the list is kept, and the final file must hold each of its items (cites: ADR-0068)
- D-10 — A proof is one command in two states of the code, not two commands: `false` with a harmless `true` would show two states and prove nothing (cites: ADR-0068)
- D-11 — A high finding is withdrawn only when its proof passes on the head and fails after a change of a file that the finding names: this ties the proof to the finding (cites: ADR-0068)
- D-12 — A GO is kept when each new commit is the automatic merge of `main`, computed again with `git merge-tree` in an empty repository of its own, so that no file of attributes changes it: a line resolved by hand gives another tree. State records alone may differ, when they hold exactly the lines of both parents; the proof is made by the kernel of `main`, and made again by `gate` (cites: CODE-002)
- D-13 — The threshold counts only when the same setting was on `main` when the measure started: this is read from the commit, not from a date someone writes (cites: CODE-002)
- D-14 — The fixed set is a branch without a common commit with `main`, and the runner looks for its objects in the clone of the session, because a missing ref proves nothing about the objects (cites: ADR-0068)
- D-15 — A person labels each finding of a comparison; the script proposes a match by place and counts nothing without a label (cites: CODE-002)
- D-16 — A correction works on the branch of an open pull request of this repository only, in a new worktree, tests first and by another agent than the code (cites: TST-004, ADR-0068)
- D-17 — The commit of a correction and its message hold no finding: they are public (cites: ADR-0068)
- D-18 — A record says whether the kernel ran the session (`run`) or a person gave the file (`hand`): only the first kind passes the gate or is kept (cites: CODE-002)

## Risks
- **How a refusal of the model and a reached ceiling look in the log is not known.** S-3 starts with a probe by hand, and its real logs become test files. Until then an unknown end is `failed`, which never gives a verdict.
- **S-1 and S-3 are the largest stories.** S-1 has a working draft with its cases; S-3 has a working script. If one passes its cap, the build stops there, and the others stay useful.
- **A reviewer may find no repair command** for a true defect. The finding then stands on a reading, stays blocking when it is high, and is closed by a new reviewer with a quote.
- **The branch `review-set` is public.** A future model may have read it. The counts for cases older than a model are to be read with that in mind.
- **The version of Claude Code in the box and its flags** can change what the log holds. The start event is checked, and a session that differs gives no verdict.
- **S-5 and `scripts/merge.ts`**: the command exists before the script asks for it; until the second pull request nothing changes for the merge.
