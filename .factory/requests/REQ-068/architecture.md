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

**A later round** (S-6)
- `src/check/review-round.ts` (new): the files to read again. `review-examine.ts`, `review-verdict.ts` and `review-inputs.ts` learn the earlier records.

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

**The comparison** (S-5)
- `src/check/review-compare.ts` (new): the cases, the labels, the counts, the memory.
- `src/loop/review-compare.ts` (new): reads the branch of the set, runs the trials, keeps the results.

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
- `ReviewFile` — one file of the change: `{ path, kind: code | document | record, change: added | modified | deleted | reverted }`. `record` is a file `.factory/state/<name>.jsonl` with mode `100644` on each side where it exists; else `code` when `readScope` says `code` or does not name the file; else `document`. `reverted`, from round 2 only, is a file to cover that no longer differs from the merge base; its kind is the one in the last record. The kind of the review is `code` when one file is `code`, else `documents`.
- `envelope` — what a review was given, computed by script: `format, pr, title, trial, round, attempt, head, main, merge_base, changed_files, files_to_cover, targets, records_broken, text_sha256, schema_sha256, review_kind, model, effort, mode, limit_minutes, facts_sha256, description_sha256, answers_sha256, replays_sha256, since_sha256, previous: null | { head, record_sha256 }`. `changed_files` is a list of `ReviewFile`, `files_to_cover` a list of paths, `targets` the list of `testTargets`, `records_broken` a list of `{ path, why }`, `review_kind` is `code` or `documents`. A sha256 is null when its file is not given: the last three in round 1, and the last two until S-4. Two builds of the same review give the same bytes.
- `record` — what is kept of one review: `{ format, envelope, review, open: OpenFinding[], result, seen, made_by: hand | run, sessions: [{ pass: 1 | 2, attempt, state, cost_usd, model }], model: <answered> | null, replays }`. `seen` is the answer of `displayed`; `open` holds the findings that `decide` used, the earlier ones included, so that the result can be computed again from the record. `review` is the file as the reviewer wrote it. The schema has all of these from S-1; until S-3 `sessions` is empty, `model` null and `made_by` is `hand`; until S-4 `replays` is empty. S-1 writes trial records only (`envelope.trial` is true).
- `testTargets` — `(input: { stories: ReadonlyMap<path, { base: string | undefined, head: string | undefined }>, files: readonly ReviewFile[] }) => string[]`, pure: `REQ-n/S-n/AC-n` for each criterion of a story file whose text differs between the merge base and the head, and the path of each test file (`.test.` in its name) that was added or modified, limited to the files to cover.
- `coverNext` — `(input: { changed: readonly ReviewFile[], last: record, texts: ReadonlyMap<path, { base: <mode and blob> | null, head: <mode and blob> | null, last_base: <mode and blob> | null, last_head: <mode and blob> | null }> }) => { readonly changed_files: readonly ReviewFile[]; readonly files_to_cover: readonly path[] }`, pure, in `src/check/review-round.ts`: the files of a round above 1, by the rules of S-6. `texts` has each path of `changed` and of the changed files of `last`; null is a file that is not there.
- `recordFaults` — `(base: string | undefined, head: string | undefined) => string | undefined`, pure: why a state record is broken: a line of the base is lost or changed (counted with repetition, whatever the order), a line is not a JSON object, or the file is removed.
- `examine` — `(input: { envelope, review, previous: records, answers, read: (version: "head" | "base", file: string) => readonly string[] | undefined }) => { readonly problems: readonly Problem[]; readonly open: ReadonlyMap<string, OpenFinding> }`, pure. The codes are those of S-1. A file with one problem gives no verdict. In S-1 `previous` is empty and `answers` null; S-6 reads them. `open` holds the findings of this file and the earlier ones that it does not close or withdraw.
- `displayed` — `(input: { logs: readonly string[], files: readonly { path, read }[], changed: ReadonlyMap<path, { added: readonly { line: number; text: string }[]; removed: readonly { line: number; text: string }[] }> }) => { readonly finished: boolean; readonly not_seen: readonly string[]; readonly not_displayed: readonly { path: string; ranges: readonly { from: number; to: number }[] }[] } | { readonly problems: readonly Problem[] }`, pure: from the event logs of the sessions of the review, in order. `finished` is that of the last one. The problem is `REVIEW_LOG`: then nothing is decided.
- `decide` — `(input: { envelope, review, open, seen, decisions, previous: readonly record[] }) => ReviewResult`, pure; `previous` holds the records of the earlier rounds, for `came_back`; `seen` is the answer of `displayed`, `decisions` the `decision` lines of the journal for this head, an empty list in a trial. `ReviewResult` is `{ verdict: "GO" | "NO-GO" | "DECIDED-BY-USER", blocking, to_settle, accepted, decided_by_user, low, not_covered, not_seen, not_displayed, records_broken, unfinished, undecided, came_back }`. `blocking` (open high ones), `to_settle` (open medium ones without a decision), `accepted`, `low` and `undecided` (last recheck `cannot_tell`) are lists of ids; `decided_by_user` is a list of ids and paths; `not_covered` is a list of paths (`not_reviewed` or `seen_not_reported`) and, in an incomplete review, of absent targets and the word `guarantees`; `not_seen` is a list of paths; `not_displayed` and `records_broken` are those of `displayed` and of the envelope; `unfinished` is a boolean; `came_back` is a list of classes.
- `reviewReport` — `(record, result) => string`, pure. First line `VERDICT <verdict> <head>`, or `TRIAL VERDICT <verdict> <head>`. Every text of the reviewer is made harmless and follows a line that says it is data.
- `OpenFinding` — `{ finding, since: <round>, result: new | open | stands | cannot_tell }`, by id in the map of `examine`.
- `buildReview` — `(input: { root, pr: number | null, trial: boolean, main, head, text: <commit> | null, title, description, facts: <text>, round, attempt, previous: readonly record[], answers: answers | null, settings: { model, effort, mode, limit_minutes } | null }) => Promise<ReviewInputs | { readonly problems }>`, io, in `src/loop/review-inputs.ts`. `ReviewInputs` is `{ envelope, files: ReadonlyMap<name, Uint8Array>, description: string }`: the envelope and the texts of the folder, from git objects only. The text of the review and the schema come from `main`, or from the commit of `--text` in a trial.
- `fx review` — `prepare`, `lint`, `check` (S-1); `prepare --pr`, `check --pr`, `answer`, `accept`, `decide`, `status` (S-2); `run` (S-3); `compare` (S-5). Every action has `--json`. Exit code 0 when what it computes lets the change pass, or when there is no verdict to compute and all went well; 1 on NO-GO, on a refusal, and always for the verdict of a trial; 2 on wrong usage, or when no verdict can be computed. With `--json` an action prints one object `{ ok: <exit code is 0>, problems: Problem[] }` and its own keys: `prepare` `envelope_sha256`, `round`, `attempt`; `lint` `not_reviewed: number`; `check` and `run` `result: ReviewResult | null`, and `run` also `stopped` and `cost_usd`; `status` `rounds: number`, `now` (the answer of `stateNow`), `open: OpenFinding[]`; `compare run` `id`; `compare show` `comparison`, `versions` (those of `scoreVersions`). `answer`, `accept`, `decide` and `compare label` add none.
- `FX_REVIEW_RECORDS` — environment variable: the absolute path of the folder of the records. `REVIEW_RECORDS_FOLDER` when it is absent, relative, a link, readable by others, or inside a git work tree.
- `journal` — file `<records>/pr-<n>/journal.jsonl`, append-only. Each line: `{ format: 1, seq, at, kind, previous: <sha256 of the line before, null first> }` and the fields of its kind. A `file` is `{ name, sha256 }` of a file kept beside the journal. `attempt`: `{ round, attempt, head, envelope: file, inputs: file[] }`. `attempt-end`: `{ round, attempt, state: SessionState, cost_usd: number, model: string | null }`. `record`: `{ round, attempt, head, record: file, report: file, logs: file[], schema: file }`. `answers`: `{ from: <head of the record>, head: <head of the next review>, answers: <the list of answers> }`. `decision`: `{ action: accept | let-pass | one-more-round, finding: { id, print } | null, file: <path> | null, head, actor, name: string | null, changed_by_me: boolean | null, reason }`. `let-pass` has a finding or a file, `accept` a finding, `one-more-round` neither.
- `readJournal` — `(text: string, files: ReadonlyMap<name, Uint8Array>) => { readonly entries: readonly <line of the journal>[] } | { readonly problems }`, pure: the entry of a `record` line has one key more, `content`: the record read from its file. `REVIEW_JOURNAL_BROKEN` with the `seq` of the first line that does not fit: its `seq` is not the next number, its `previous` is not the sha256 of the line before, or a file of it has another sha256, a `record` has no `attempt` before it with the same round, attempt and head, or a round has two.
- `nextReview` — `(entries, head: string) => { readonly round: 1 | 2 | 3 | 4; readonly attempt: number } | { readonly problems }`, pure: the round is computed, never given. Round 4 exists only after the decision `one-more-round` of the user, which exists once; there is no round 5.
- `answerProblems` — `(input: { open, answers, history: entries, between: ReadonlyMap<id, readonly <sha>[]> }) => readonly Problem[]`, pure, in `src/check/review-journal.ts`: what is wrong in a file of answers; `between` holds, for each open finding, the commits between the head where it was written and the new head. `history` tells which disputes are used up: those that a record holds a recheck of.
- `findingPrint` — `(finding) => string`, pure: sha256 of its severity, class, places and texts. Answers and decisions carry it.
- `stateNow` — `(entries, head) => ReviewResult & { readonly since: number } | { readonly none: string }`, pure: the verdict of the last record for exactly this head, with every decision of the journal that names this head, as in `decide`; `since` is the round of that record. `none` says why there is no verdict.
- `PullRequest` — `{ number: number, title: string, description: string, head: <sha>, base: string, branch: string, state: "OPEN" | "CLOSED" | "MERGED", foreign: boolean }`, read by `readPullRequest(root, number)` with `gh`, in `src/loop/review-pull.ts`. `foreign` is true when the branch is in another repository.
- `SessionState` — `finished | unfinished | declined | ceiling | failed`, given by `sessionState(input: { log: string, exit: number | null, model: string, clone_changed: boolean, not_reviewed: number /* of the files given to this session */ }) => { readonly state: SessionState; readonly model: string | null; readonly cost_usd: number | null; readonly why: string | null }`, pure: `why` is the reason of a `failed`, `REVIEW_MODEL` for another model; `model` is the one asked in the input and the one that answered in the result, null when the log does not say; `cost_usd` is the cost that the log reports, null when there is none.
- `ReviewPorts` — `{ readonly run: (script: string, args: readonly string[], seconds: number) => Promise<{ exit: number | null; stdout: string; timed_out: boolean }>; readonly put: (folder: string, files: ReadonlyMap<string, Uint8Array>) => Promise<void>; readonly get: (path: string) => Promise<Uint8Array | undefined>; readonly claude: string; readonly replay: (folder: string, runs: readonly ReplayRequest[]) => Promise<readonly ReplayRun[]>; readonly now: () => Date }`, in `src/loop/review-box.ts`. `run` starts one of the fixed scripts, in the box or, in a test, on this machine; `claude` is the program of the session; `replay` comes with S-4.
- `nextAttempt` — `(attempts, limits, trial: boolean) => { readonly start: { model: string; left: Left } } | { readonly done: true } | { readonly stop: string }`, pure: what follows a session. `Left` is `{ files: readonly path[], rest: readonly string[] }`: the files to cover that no given file marks `reviewed`, and what the joined file does not hold of the word `guarantees`, the targets and the ids of the findings that need a recheck. It is the content of `left.json`. `attempts` are those of this run of the command (of this pass, in a trial of two), in order, each `{ attempt: number, state: SessionState, model: <asked>, cost_usd: number, gave: boolean, left: Left }`; `gave` says that the attempt gave its file, by the rule of S-3, and `left` is what is left after it. `limits` is `{ minutes: number, session_usd: number, total_usd: number, other_model: string | null }`, where `other_model` is that of the other kind of review, or null when it is the same. `left` of `start` is that of the last attempt. `stop` is the reason, for a person.
- `runReview` — `(root: string, input: { target: { pr: number, head: <sha> } | { trial: { main: <sha>, head: <sha>, text: <commit>, title, description, from: { pr: number } | { branch: string } } }, model, effort, mode, limits: <those of nextAttempt> }, ports: ReviewPorts) => Promise<ReviewOutcome>`, io: the whole of one review. `ReviewOutcome` is `{ record: record | null, stopped: string | null, stopped_by: "runner" | "review" | null, sessions, cost_usd: number, problems: readonly Problem[] }`; `sessions` has the form of that of `record`, and is there without a record too. A null record is no verdict, with its reason in `stopped` or `problems`. `stopped_by` is null exactly when there is a record; `runner` when no session could start or go on for a reason that is not the review's (a refusal of the runner, the box, a session `failed`); `review` when the model declined, the file has a problem, or no attempt gave a file within the limits.
- `review` — section of `.factory/project.yaml`, read from `main`: `code` and `documents`, each `{ model: string, effort: string, minutes: number, session_usd: number, total_usd: number }` with the full name of the model, and the optional `gate`. No default: without a section, `run` refuses. The values are written by hand with the build.
- `forbidden objects` — before a session starts, `git rev-list --objects` of `origin/review-set` gives every object of that branch, the empty file and the empty tree left out. `REVIEW_SET_PRESENT` when the clone of the session has one of them, a ref, a remote or an alternate object store. When the branch does not exist, a comparison refuses, and a review of a pull request goes on with the three other checks.
- `ProofResult` — `still there | gone | cannot tell`, given by `proofResult(run: { exit: number | null, started: boolean, timed_out: boolean, over_limit: boolean })`, pure: exit 0 is `gone`; 124, 126, 127, above 128, a timeout, an output above the limit and a start that failed are `cannot tell`; any other code is `still there`.
- `ReplayRequest` — `{ command, state: head | base | { change: <shell command run first>, files?: readonly string[] } }`; `files` are those of which the change must touch at least one. `ReplayRun` — `{ result: ProofResult, exit: number | null, seconds, output }`.
- `replays` — a list, also the content of `replays.json`, of `{ id, print, head: <sha on which it ran>, purpose: finding | correction | withdrawal, on_head: ReplayRun, on_other: ReplayRun | null, accepted: boolean }` for each proof that was run. For a finding, `accepted` is `still there` on the head where it was written, and `gone` in its harmless state; for a correction, `gone` on the new head, and `on_other` is null; for a withdrawal, `gone` on the head and `still there` after `breaks`.
- `replayProofs` — `(root, input: { base: string, head: string, proofs: readonly { id, print, purpose, requests: readonly ReplayRequest[] }[] }, ports: ReviewPorts) => Promise<replays>`, io, in `src/loop/review-run.ts`: a new folder in the box, the runs, the folder removed. No session, no journal. An error of the box makes each run `cannot tell`.
- `closeProblems` — `(input: { envelope, rechecks: readonly recheck[], open, answers, replays: <those of every record of the pull request and of this review>, since: ReadonlyMap<id, { head: <sha>, commits: readonly <sha>[], files: readonly <path>[] }> }) => { readonly problems: readonly Problem[]; readonly stands: readonly string[] }`, pure: the `closed` that make the file unusable, and the ids of the withdrawn findings that stay open. `since` gives for each finding the head where it was written, and the commits and the changed files between that head and this one; it is the content of `since.json`, a list of `{ id, head, commits, files }`. A finding with a command and no entry in `replays` has a proof that was never run. For `closed`, only the entries whose `head` is the head of the envelope count.
- `review.gate` — the optional setting that holds the threshold: `{ decision: <text of 1 to 80 characters>, min_found: <above 0, up to 1>, max_false: <0 or more> }` and no other key. This request writes no value for it, and gives it no effect but one: a comparison keeps its print, the sha256 of its JSON with sorted keys, so that a later request can tell that the threshold came before the measure. It is the only use.
- `review set` — branch `review-set`, without a common commit with `main`: `cases/<id>.json`, each `{ format: 1, id, planted: boolean, pr, main, head, title, description, defects: [{ id, first_seen: first_review | later, class, severity, where: [{ file, from, to }], text, corrected_by: <commit of main> }] }`. The expected verdict is not a field: `decide` computes it. A planted case has `pr: null` and no `corrected_by`, and its head is on a branch `review-planted/<id>`, because an object of `review-set` in the clone is refused.
- `labels` — file `labels.json` of a comparison: `{ format: 1, by: <name>, at, labels: [{ case: <id>, print: <fingerprint>, label: { defect: <id of that case> } | "new" | "false", reason: <text of at least 10 characters> }] }`, one entry for each pair of case and fingerprint: the same finding made in two trials of one case has one label. The person writes `{ format: 1, labels }`; `by` and `at` come from the command. `to-label.json` is `{ format: 1, findings: [{ case, print, class, severity, title, problem, where, proposals: [<id of a defect>] }] }`.
- `scoreVersions` — `(input: { comparison, cases: readonly case[], runs: readonly trial[], labels: labels | null }) => { readonly versions: readonly { version: <index>, real: Counts, planted: Counts }[] } | { readonly problems }`, pure. `Counts` is `{ found: Tally, missed: Tally, false: Tally, new: Tally, share_found: Spread | null, false_a_case: Spread | null, missed_displayed: Spread, verdicts: { right: Spread, wrong: Spread, none: Spread }, cost_usd: number }`. `Tally` is `{ total: Spread, by_class: { <class>: Spread }, by_severity: { high: Spread, medium: Spread, low: Spread }, by_first_seen: { first_review: Spread, later: Spread } | null }`, where `by_first_seen` is null for `false` and `new`, and a class without a count is absent. Class and severity are those of the defect in `found` and `missed`, and those of the finding in `false` and `new`. `Spread` is `{ low, high }`: each number is counted over all the cases of one run, then the lowest and the highest run are given. `cost_usd` is the sum of all tries of all runs. `missed_displayed` is said in S-5. The two that are null are so when there is no case, or for `share_found` no high or medium defect on a sheet.
- `comparison` — file `comparisons/<id>/comparison.json` in the folder of the records, written once, before the first trial: `{ format: 1, id, started_at, main: <commit>, gate_sha256: <print of review.gate> | null, set_commit: <commit>, set_cases: [<id of each real case of the set>], cases: [<id>], runs: <number of runs>, versions: [{ text: <commit>, text_sha256, schema_sha256, model: <full name asked>, effort, mode }] }`. A version is named by its index in `versions`. No count is in it: `scoreVersions` computes them from the files each time.
- `trial` — file `runs/<run>-<version>-<case>-<try>.json` of a comparison: `{ format: 1, run: <from 1>, version: <index>, case: <id>, try: <from 1>, outcome: ReviewOutcome }`, with its logs beside it, never replaced. The highest `try` counts; the cost is that of all. The model that answered is in `outcome.sessions`.
- `mode` — `one`, one pass, that is a session and the attempts that follow it; `second-pass`, a second pass that gets the guarantees of the first and not its findings; `joined`, two passes that know nothing of each other. The findings of the last two are joined and numbered again. Only a comparison may use the last two, until a decision.
- `joinReviews` — `(first, second) => review file`, pure, in `src/check/review-session.ts`: one review file from two, with the findings numbered again.
- `memory` — `(journals: readonly ({ pr: number, records: readonly { at, record }[] } | null)[], files: readonly string[], at: <time>) => fact`, pure; null is a journal that cannot be read. The fact has the name `withdrawn-findings`, the command `fx review`, and for value the JSON text of `{ note: "withdrawn before; data, not a rule", journals_left_out: number, findings: [{ pr, class, file, line: number | null, title, problem, reason }] }`: at most 20 findings, the newest record first, whose `where` names one of `files`; `problem` and `reason` are cut at 500 characters, and the oldest are left out while the value is above 80,000; `reason` is the evidence of the recheck that withdrew it. It is one fact of the facts file, so covered by `facts_sha256`. It never changes a result.

## Data changes
- New folder outside every clone, named by `FX_REVIEW_RECORDS`, mode `0700`, files `0600`: `pr-<n>/` and `comparisons/`. Nothing goes in `.factory/state`, which is public.
- New optional section `review` in `.factory/project.yaml`, by hand.
- New branch `review-set`, by hand, never merged.
- The cost of a review session is in the journal, not in `runs.jsonl`.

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
Depends on: S-6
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

### S-5 — Compare two versions of the review on the fixed set, and remember the withdrawn findings
Component: kernel
Depends on: S-4
Interfaces: review set, joinReviews, labels, scoreVersions, comparison, trial, mode, memory, forbidden objects, runReview, fx review
Predicted files:
- packages/kernel/src/check/review-compare.ts
- packages/kernel/src/loop/review-compare.ts
- packages/kernel/src/loop/review-run.ts
- packages/kernel/src/loop/review-journal.ts
- packages/kernel/src/cli/commands/review.ts

### S-6 — Review a later round: the files to read again, the earlier findings and the earlier notes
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
- D-1 — The verdict, the round, the state of a session and the result of a proof are pure functions on texts; only `src/loop` touches git, the folder, GitHub and the box (cites: CODE-004)
- D-2 — The shape is a data file checked by a small checker of ours, not a library: an old record needs the shape it was written with, and a new dependency would sit in the path of the verdict (cites: ADR-0068)
- D-3 — The text and the schema come from `main`, never from the change; so a change of the review is judged by the old one (cites: ADR-0068)
- D-4 — Before S-2 exists, `prepare` and `check` know trials only, and a trial never exits with 0: no caller can take one for a GO (cites: CODE-002)
- D-5 — One table of file kinds, the one of REQ-067; the review adds the kind `record` in the code, and what the table does not name is code (cites: CODE-002)
- D-6 — The records are outside the repository in a folder named by the environment, not by `project.yaml`: the path differs on each machine, and the repository is public (cites: ADR-0068, ADR-0072)
- D-7 — The attempt is in the journal before its session starts, so that a result thrown away leaves a trace (cites: CODE-002)
- D-8 — The session runs as the account of the box that is signed in to Claude, with no network for its commands and no credential in reach, and not through `runAgent`: that one starts Claude on the machine of `fx`, gives it Write and Edit, and has no ceiling of cost (cites: ADR-0071, ADR-0065)
- D-9 — The description of the author enters the box folder only when a script has found a valid list of guarantees; the list is kept, and the final file must hold each of its items (cites: ADR-0068)
- D-10 — A proof is one command in two states of the code, not two commands: `false` with a harmless `true` would show two states and prove nothing (cites: ADR-0068)
- D-11 — A high finding is withdrawn only when its proof passes on the head and fails after a change of a file that the finding names: this ties the proof to the finding (cites: ADR-0068)
- D-12 — A comparison keeps the print of the threshold that is on `main` when it starts: this is read from the commit, not from a date someone writes, and it saves a second paid measure later (cites: CODE-002)
- D-13 — The fixed set is a branch without a common commit with `main`, and the runner looks for its objects in the clone of the session, because a missing ref proves nothing about the objects (cites: ADR-0068)
- D-14 — A person labels each finding of a comparison; the script proposes a match by place and counts nothing without a label (cites: CODE-002)
- D-15 — A record says whether the kernel ran the session (`run`) or a person gave the file (`hand`): so no later use can take one for the other (cites: CODE-002)
- D-16 — A file is read again when its text in the merge base or in the head moved since the last record, not only when the change moved it: a join of `main` that drops the work of `main` changes no line of the head (cites: CODE-002)

## Risks
- **How a refusal of the model and a reached ceiling look in the log is not known.** S-3 starts with a probe by hand, and its real logs become test files. Until then an unknown end is `failed`, which never gives a verdict.
- **S-1 and S-3 are the largest stories.** S-1 has a working draft with its cases; S-3 has a working script. If one passes its cap, the build stops there, and the others stay useful.
- **A reviewer may find no repair command** for a true defect. The finding then stands on a reading, stays blocking when it is high, and is closed by a new reviewer with a quote.
- **The branch `review-set` is public.** A future model may have read it. The counts for cases older than a model are to be read with that in mind.
- **The version of Claude Code in the box and its flags** can change what the log holds. The start event is checked, and a session that differs gives no verdict.
