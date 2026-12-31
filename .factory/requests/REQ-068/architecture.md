---
format: 1
request: REQ-068
---
## Modules
Pure functions of `src/check/**` decide on texts and records. Thin modules of `src/loop/**` read git objects, the kept records and GitHub. The session in the box, the proofs that the kernel runs and the measure are in REQ-070. Every new module has a name that starts with `review-`; the reviewer of the story loop (`src/story/review.ts`, `src/loop/review.ts`) does not change.

**The verdict** (S-1)
- `playbooks/pull-request-review/findings.schema.json` (new): the closed shape of every file that this request reads. Data, not code, so that an old record can be read with the shape it was written with.
- `src/check/review-shape.ts` (new): checks a value against that schema.
- `src/check/review-examine.ts` (new): what a script can say about the file of the reviewer.
- `src/check/review-verdict.ts` (new): what the session displayed, the verdict, the report.
- `src/loop/review-inputs.ts` (new): reads the commits and fills the folder that the session reads.
- `src/cli/commands/review.ts` (new): the command `fx review`.

**A later round** (S-3)
- `src/check/review-round.ts` (new): the files to read again. `review-examine.ts`, `review-verdict.ts` and `review-inputs.ts` learn the earlier records.

**The records** (S-2)
- `src/check/review-journal.ts` (new): the chain, the round, the answers, the decisions, the verdict of now.
- `src/loop/review-journal.ts` (new): the folder, the lock, the append.
- `src/loop/review-pull.ts` (new): the facts of the pull request from GitHub.

**By hand, outside the stories**: the list in the Notes of the request.

## Interfaces
- `findings.schema.json` — a JSON Schema limited to the keywords that `conform` knows. Definitions: `review` (the file of the reviewer), `facts`, `answers`, `envelope`, `result`, `record`. Every object is closed, every text and list has a limit. A `Problem` is that of the kernel: `{ path, line, code, message }`.
- `conform` — `(schema: unknown, name: string, value: unknown) => { readonly value: unknown } | { readonly problems: readonly Problem[] }`, pure. `REVIEW_SHAPE` for each fault, with the place in the value; a keyword that it does not know in the schema is a fault too, never ignored.
- `answers` — `{ format: 1, answers: [answer] }`, each answer `{ id, print, answer: "corrected", commit: <full sha>, changed: <text>, test?: <path> }`, `{ id, print, answer: "disputed", evidence: <text> }` or `{ id, print, answer: "left", reason: <text> }`.
- `facts` — `{ format: 1, facts: [{ name, command, at, value: <text> | null, absent?: <text> }] }`; `absent` says why there is no value, and is there exactly when `value` is null. `name` is unique in the list. A value has at most 80,000 characters.
- `review file` — the only file the reviewer writes: `format: 1`, `summary`, `guarantees`, `files`, `findings`, `test_proofs`, `claims`, `not_verified`, and from round 2 `rechecks` and `missed_low`. It has no key for a verdict. `guarantees`: `{ guarantee, tried: [{ input, result }] }`; the shape allows an empty list, `examine` does not in a complete review. `files`: `{ path, read: reviewed | not_reviewed, result?: no_defect | reported | seen_not_reported, why?, seen?, earlier_note? }`. `test_proofs`: `{ target, wrong_build, caught_by: { test } | { finding } | { criterion } }`. `claims`: `{ claim, result: holds | refuted | not_checkable, evidence?, finding? }`, where `evidence` is `{ command, exit: 0, output }` or a `place`. `not_verified`: a list of at most 40 texts, each what could not be checked, why, and what would settle it. `missed_low`: a list of at most 40 `{ where: place, text }`, the low defects that an earlier round missed, outside the files to cover.
- `finding` — `{ id, severity: high | medium | low, class, title, where: [place], problem, criterion?, rule?, proof, expected, closed_when, status: confirmed | plausible, origin? }`. `id` is `R<round>-<n>`. A `place` is `{ file, line, quote, version?: head | base }`, or `{ file, whole: true, version?: head | base }` for a changed file without a line in that version: empty, binary, or not there. The version is the head when it is absent. `title`, `problem`, `expected` and `closed_when` are texts; `criterion` is `REQ-n/S-n/AC-n`, `rule` the id of a rule or a security item, `origin` is `this_round` or `missed_before`. `class` is one of `guard-bypass`, `fail-open`, `private-data`, `wider-access`, `supply-chain`, `record-lost`, `regression`, `real-run`, `left-behind`, `race`, `unhandled-input`, `twin-not-updated`, `dangling-reference`, `false-statement`, `unproven-behaviour`, `wrong-logic`, `architecture`, `other`: the first that fits, `other` when none does.
- `proof` — `{ read: <text> }`, or `{ command, exit, output, harmless }`: a shell command that starts at the root of a copy of the clone, exits with another code than 0 while the defect is there and with 0 once it is gone. `harmless` names a state without the defect: `{ on: "base" }`, or `{ after: <shell command run first in a new copy, that repairs it> }`.
- `recheck` — `{ id, result: closed | open | withdrawn | stands | cannot_tell, evidence, where?, proof? }`. `where` is a place of the head. In a recheck, `proof` is `{ command, exit: 0, output, breaks: <shell command run first in a new copy, that puts the defect in> }`.
- `ReviewFile` — one file of the change: `{ path, kind: code | document | record, change: added | modified | deleted | reverted }`. `record` is a file `.factory/state/<name>.jsonl` with mode `100644` on each side where it exists; else `code` when `readScope` says `code` or does not name the file; else `document`. `reverted`, from round 2 only, is a file to cover that no longer differs from the merge base; its kind is the one in the last record. The kind of the review is `code` when one file that the change still touches (its `change` is not `reverted`) is `code`, else `documents`; the proofs run with the dependencies installed when any file of the list is `code`, a reverted one included (PR 252).
- `envelope` — what a review was given, computed by script: `format, pr, title, trial, round, attempt, head, main, merge_base, changed_files, files_to_cover, targets, records_broken, text_sha256, schema_sha256, review_kind, facts_sha256, description_sha256, answers_sha256, previous: null | { head, record_sha256 }`. `changed_files` is a list of `ReviewFile`, `files_to_cover` a list of paths, `targets` the list of `testTargets`, `records_broken` a list of `{ path, why }`, `review_kind` is `code` or `documents`. `answers_sha256` is null when no answers are given, `previous` in round 1. Two builds of the same review give the same bytes.
- `record` — what is kept of one review: `{ format, envelope, review, open: OpenFinding[], result, seen, made_by: hand }`. `seen` is the answer of `displayed`; `open` holds the findings that `decide` used, the earlier ones included, so that the result can be computed again from the record. `review` is the file as the reviewer wrote it. `made_by` says that a person gave the file of the reviewer; it has no other value here. S-1 writes trial records only (`envelope.trial` is true).
- `testTargets` — `(input: { stories: ReadonlyMap<path, { base: string | undefined, head: string | undefined }>, files: readonly ReviewFile[] }) => string[]`, pure: `REQ-n/S-n/AC-n` for each criterion of a story file whose text differs between the merge base and the head, and the path of each test file (`.test.` in its name) that was added or modified, limited to the files to cover.
- `coverNext` — `(input: { changed: readonly ReviewFile[], last: record, texts: ReadonlyMap<path, { base: <mode and blob> | null, head: <mode and blob> | null, last_base: <mode and blob> | null, last_head: <mode and blob> | null }> }) => { readonly changed_files: readonly ReviewFile[]; readonly files_to_cover: readonly path[] }`, pure, in `src/check/review-round.ts`: the files of a round above 1, by the rules of S-3. `texts` has each path of `changed` and of the changed files of `last`; null is a file that is not there.
- `recordFaults` — `(base: string | undefined, head: string | undefined) => string | undefined`, pure: why a state record is broken: a line of the base is lost or changed (counted with repetition, whatever the order), a line is not a JSON object, or the file is removed.
- `examine` — `(input: { envelope, review, previous: records, answers, read: (version: "head" | "base", file: string) => readonly string[] | undefined }) => { readonly problems: readonly Problem[]; readonly open: ReadonlyMap<string, OpenFinding> }`, pure. The codes are those of S-1. A file with one problem gives no verdict. In S-1 `previous` is empty and `answers` null; S-3 reads them. `open` holds the findings of this file and the earlier ones that it does not close or withdraw.
- `displayed` — `(input: { logs: readonly string[], files: readonly { path, read }[], changed: ReadonlyMap<path, { added: readonly { line: number; text: string }[]; removed: readonly { line: number; text: string }[] }> }) => { readonly finished: boolean; readonly not_seen: readonly string[]; readonly not_displayed: readonly { path: string; ranges: readonly { from: number; to: number }[] }[] } | { readonly problems: readonly Problem[] }`, pure: from the event logs of the sessions of the review, in order. `finished` is that of the last one. The problem is `REVIEW_LOG`: then nothing is decided.
- `decide` — `(input: { envelope, review, open, seen, decisions, previous: readonly record[] }) => ReviewResult`, pure; `previous` holds the records of the earlier rounds, for `came_back`; `seen` is the answer of `displayed`, `decisions` the `decision` lines of the journal for this head, an empty list in a trial. `ReviewResult` is `{ verdict: "GO" | "NO-GO" | "DECIDED-BY-USER", blocking, to_settle, accepted, decided_by_user, low, not_covered, not_seen, not_displayed, records_broken, unfinished, undecided, came_back }`. `blocking` (open high ones), `to_settle` (open medium ones without a decision), `accepted`, `low` and `undecided` (last recheck `cannot_tell`) are lists of ids; `decided_by_user` is a list of ids and paths; `not_covered` is a list of paths (`not_reviewed` or `seen_not_reported`) and, in an incomplete review, of absent targets and the word `guarantees`; `not_seen` is a list of paths; `not_displayed` and `records_broken` are those of `displayed` and of the envelope; `unfinished` is a boolean; `came_back` is a list of classes.
- `reviewReport` — `(record, result) => string`, pure. First line `VERDICT <verdict> <head>`, or `TRIAL VERDICT <verdict> <head>`. Every text of the reviewer is made harmless and follows a line that says it is data.
- `OpenFinding` — `{ finding, since: <round>, result: new | open | stands | cannot_tell }`, by id in the map of `examine`.
- `buildReview` — `(input: { root, pr: number | null, trial: boolean, main, head, text: <commit> | null, title, description, facts: <text>, round, attempt, previous: readonly record[], answers: answers | null }) => Promise<ReviewInputs | { readonly problems }>`, io, in `src/loop/review-inputs.ts`. `ReviewInputs` is `{ envelope, files: ReadonlyMap<name, Uint8Array>, description: string }`: the envelope and the texts of the folder, from git objects only. The text of the review and the schema come from `main`, or from the commit of `--text` in a trial.
- `fx review` — `prepare`, `lint`, `check` (S-1); `prepare --pr`, `check --pr`, `answer`, `accept`, `decide`, `status` (S-2). Every action has `--json`. Exit code 0 when what it computes lets the change pass, or when there is no verdict to compute and all went well; 1 on NO-GO, on a refusal, and always for the verdict of a trial; 2 on wrong usage, or when no verdict can be computed. With `--json` an action prints one object `{ ok: <exit code is 0>, problems: Problem[] }` and its own keys: `prepare` `envelope_sha256`, `round`, `attempt`; `lint` `not_reviewed: number`; `check` `result: ReviewResult | null`; `status` `rounds: number`, `now` (the answer of `stateNow`), `open: OpenFinding[]`. `answer`, `accept` and `decide` add none.
- `FX_REVIEW_RECORDS` — environment variable: the absolute path of the folder of the records. `REVIEW_RECORDS_FOLDER` when it is absent, relative, a link, readable by others, or inside a git work tree.
- `journal` — file `<records>/pr-<n>/journal.jsonl`, append-only. Each line: `{ format: 1, seq, at, kind, previous: <sha256 of the line before, null first> }` and the fields of its kind. A `file` is `{ name, sha256 }` of a file kept beside the journal. `attempt`: `{ round, attempt, head, envelope: file, inputs: file[] }`. `record`: `{ round, attempt, head, record: file, report: file, logs: file[], schema: file }`. `answers`: `{ from: <head of the record>, head: <head of the next review>, answers: <the list of answers> }`. `decision`: `{ action: accept | let-pass | one-more-round, finding: { id, print } | null, file: <path> | null, head, actor, name: string | null, changed_by_me: boolean | null, reason }`. `let-pass` has a finding or a file, `accept` a finding, `one-more-round` neither.
- `readJournal` — `(text: string, files: ReadonlyMap<name, Uint8Array>) => { readonly entries: readonly <line of the journal>[] } | { readonly problems }`, pure: the entry of a `record` line has one key more, `content`: the record read from its file. `REVIEW_JOURNAL_BROKEN` with the `seq` of the first line that does not fit: its `seq` is not the next number, its `previous` is not the sha256 of the line before, or a file of it has another sha256, a `record` has no `attempt` before it with the same round, attempt and head, or a round has two.
- `nextReview` — `(entries, head: string) => { readonly round: 1 | 2 | 3 | 4; readonly attempt: number } | { readonly problems }`, pure: the round is computed, never given. Round 4 exists only after the decision `one-more-round`, which exists once: the user takes it, and its line is written by the actor `user`, or by `orchestrator` that records the yes of the user (amendment of 2026-12-30, S-2); there is no round 5.
- `answerProblems` — `(input: { open, answers, history: entries, between: ReadonlyMap<id, readonly <sha>[]> }) => readonly Problem[]`, pure, in `src/check/review-journal.ts`: what is wrong in a file of answers; `between` holds, for each open finding, the commits between the head where it was written and the new head. `history` tells which disputes are used up: those that a record holds a recheck of.
- `findingPrint` — `(finding) => string`, pure: sha256 of its severity, class, places and texts. Answers and decisions carry it.
- `stateNow` — `(entries, head) => ReviewResult & { readonly since: number } | { readonly none: string }`, pure: the verdict of the last record for exactly this head, with every decision of the journal that names this head, as in `decide`; `since` is the round of that record. `none` says why there is no verdict.
- `PullRequest` — `{ number: number, title: string, description: string, head: <sha>, base: string, branch: string, state: "OPEN" | "CLOSED" | "MERGED", foreign: boolean }`, read by `readPullRequest(root, number)` with `gh`, in `src/loop/review-pull.ts`. `foreign` is true when the branch is in another repository.

## Data changes
- New folder outside every clone, named by `FX_REVIEW_RECORDS`, mode `0700`, files `0600`: `pr-<n>/`. Nothing goes in `.factory/state`, which is public.

## Stories
### S-1 — Compute the verdict of a review from a checked findings file with `fx review prepare`, `lint` and `check`
Component: kernel
Depends on: none
Interfaces: findings.schema.json, conform, review file, finding, proof, ReviewFile, envelope, record, testTargets, recordFaults, examine, displayed, decide, reviewReport, buildReview, fx review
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
Depends on: S-3
Interfaces: FX_REVIEW_RECORDS, journal, readJournal, nextReview, answerProblems, findingPrint, stateNow, PullRequest, envelope, decide, buildReview, fx review
Predicted files:
- packages/kernel/src/check/review-journal.ts
- packages/kernel/src/loop/review-journal.ts
- packages/kernel/src/loop/review-pull.ts
- packages/kernel/src/loop/review-inputs.ts
- packages/kernel/src/cli/commands/review.ts

### S-3 — Review a later round: the files to read again, the earlier findings and the earlier notes
Component: kernel
Depends on: S-1
Interfaces: coverNext, ReviewFile, recheck, answers, record, envelope, examine, decide, buildReview, fx review
Predicted files:
- packages/kernel/src/check/review-round.ts
- packages/kernel/src/check/review-examine.ts
- packages/kernel/src/check/review-verdict.ts
- packages/kernel/src/loop/review-inputs.ts
- packages/kernel/src/cli/commands/review.ts

## Decisions
- D-1 — The verdict, the round and the state of the records are pure functions on texts; only `src/loop` touches git, the folder and GitHub (cites: CODE-004)
- D-2 — The shape is a data file checked by a small checker of ours, not a library: an old record needs the shape it was written with, and a new dependency would sit in the path of the verdict (cites: ADR-0068)
- D-3 — The text and the schema come from `main`, never from the change; so a change of the review is judged by the old one (cites: ADR-0068)
- D-4 — Before S-2 exists, `prepare` and `check` know trials only, and a trial never exits with 0: no caller can take one for a GO (cites: CODE-002)
- D-5 — One table of file kinds, the one of REQ-067; the review adds the kind `record` in the code, and what the table does not name is code (cites: CODE-002)
- D-6 — The records are outside the repository in a folder named by the environment, not by `project.yaml`: the path differs on each machine, and the repository is public (cites: ADR-0068, ADR-0072)
- D-7 — The attempt is in the journal before its session starts, so that a result thrown away leaves a trace (cites: CODE-002)
- D-8 — A record says that a person gave the file (`made_by: hand`), so that no later use can take it for one of a session that the kernel ran (cites: CODE-002)
- D-9 — A file is read again when its text in the merge base or in the head moved since the last record, not only when the change moved it: a join of `main` that drops the work of `main` changes no line of the head (cites: CODE-002)

## Risks
- **S-1 is the largest story.** It has a working draft with its cases. If it passes its cap, the build stops there.
- **A proof is what the reviewer wrote.** Its command runs again from REQ-070 on. Until then a GO that closes a finding rests on the reviewer, and today's review stays the only gate.
- **The version of Claude Code and its flags** can change what a log holds. A log that `displayed` cannot read gives no verdict.
