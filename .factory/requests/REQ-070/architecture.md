---
format: 1
request: REQ-070
---
## Modules
This request adds to the modules of REQ-068, with the same rule: pure functions of `src/check/**` decide on texts and records; thin modules of `src/loop/**` read git objects, the kept records, GitHub and the box.

**The decisions on a session** (S-1)
- `src/check/review-session.ts` (new): the settings, the command of the session, the state of a session from its log, what is left, what the next attempt is, one file from two sessions.

**The run in the box** (S-2)
- `src/loop/review-box.ts` (new): the only module that reaches the box: folder, files, clone, install, session, results.
- `src/loop/review-run.ts` (new): one review from the first attempt to its record; the steps of `prepare --pr` and `check --pr` move here from the command.
- `src/cli/review-lint-main.ts` (new): the lint for the reviewer, without any package; `fx review lint` calls the same function.

**The proofs** (S-3)
- `src/check/review-proof.ts` (new): the result of a proof, and what may be closed or withdrawn.
- `src/cli/review-replay-main.ts` (new): runs in the box, from the kernel of `main`, one command after another in new copies.

**The comparison** (S-4)
- `src/check/review-compare.ts` (new): the cases, the labels, the counts, the memory.
- `src/loop/review-compare.ts` (new): reads the branch of the set, runs the trials, keeps the results.

**By hand, outside the stories**: the list in the Notes of the request.

## Interfaces
- `proof` — of a finding, unchanged since REQ-068: `{ read: string } | { command: string, exit: number, output: string, harmless: { on: "base" } | { after: <shell command, the repair> } }`. The *harmless state* is the one that `harmless` names: the files of the merge base, or the copy after the repair; the same `command` exits with 0 there.
- `recheck` — unchanged since REQ-068: `{ id: string, result: closed | open | withdrawn | stands | cannot_tell, evidence: string, where?: place, proof?: { command: string, exit: number /* 0 */, output: string, breaks: <shell command that puts the defect in> } }`. A `place` is `{ file: string, line?: number, quote?: string, whole?: true, version?: head | base }`.
- `displayed` — unchanged since REQ-068: `(input: { logs: readonly string[], files: readonly { path, read }[], changed: ReadonlyMap<path, { added, removed: readonly { line: number, text: string }[] }> }) => Seen | { readonly problems }`, pure. `Seen` is `{ finished: boolean, not_seen: readonly path[], not_displayed: readonly { path, ranges: readonly { from: number, to: number }[] }[] }`.
- `PullRequest` — unchanged since REQ-068, what `gh pr view` gives: `{ title, body, state, baseRefName, headRefOid: string, isCrossRepository: boolean }`.
- `findings.schema.json` — JSON Schema with the definitions `review`, `envelope`, `record`, `facts` and `answers`, closed objects, and the parts that they share. S-1 adds to `envelope` and to `record` the keys that the next two entries name, all of them required, and `run` to the values of `made_by`; the three other definitions do not change.
- `envelope` — of REQ-068: `{ format: 1, pr: number | null, title, trial: boolean, round, attempt: number, head, main, merge_base: <sha>, changed_files: { path, kind, change }[], files_to_cover: path[], targets: string[], records_broken: { path, why }[], text_sha256, schema_sha256, review_kind: code | documents, facts_sha256, description_sha256, answers_sha256: <sha256> | null, previous: { head, record_sha256 } | null }`; S-1 adds `model`, `effort`, `mode`, `limit_minutes` (null in a review by hand), `replays_sha256` and `since_sha256` (null when the file is not given, and until S-3)
- `record` — of REQ-068: `{ format: 1, envelope, review, open: { finding, since: <round>, result: new | open | stands | cannot_tell }[], result: ReviewResult, seen: Seen, made_by: hand }`; S-1 adds `made_by: hand | run`, `sessions: [{ pass: 1 | 2, attempt, state, cost_usd, model }]` and `model: <answered> | null` and `replays` (empty until S-3). A record kept before has none of them
- `journal` — of REQ-068: one JSON object a line, of the kind `attempt`, `record`, `answers` or `decision`, each with `format`, `seq`, `at` and the sha256 of the line before in `previous`; S-1 adds the line `attempt-end`: `{ round, attempt, state: SessionState, cost_usd: number, model: string | null }`
- `buildReview` — of REQ-068: `(input: { root, pr, trial, main, head, text: <commit> | null, title, description, facts: string, round, attempt, previous: record[], answers }) => Promise<{ envelope, files: ReadonlyMap<name, bytes>, description } | { problems }>`; S-3 adds to its input `replays` and `since`, the content of the two files, null in round 1; S-1 adds to it `settings: { model, effort, mode, limit_minutes } | null`
- `fx review` — the command of REQ-068, whose actions do not change. `createReviewCommand(ports: ReviewPorts) => Command`, in `src/cli/commands/review.ts`, makes it (S-2), and `reviewCommand` is the one with the ports of the box; this request adds `run` (S-2) and `compare` (S-4). With `--json`, `run` prints `result: ReviewResult | null`, `stopped` and `cost_usd`; `compare run` `id`; `compare show` `comparison` and `versions` (those of `scoreVersions`); `compare label` adds none. The arguments: `run --pr <n> --head <sha> [--json]`: exit 0 for `GO` and `DECIDED-BY-USER`, 1 for `NO-GO`, 2 for no verdict and wrong usage; `compare run --version <commit>:<model>:<effort>:<mode> (two or more) --runs <n> --max-usd <amount> [--cases <id,id>] [--json]`, and `compare run --continue <id> --max-usd <amount> [--json]`; `compare label <id> --file <labels.json> --by <name> [--json]`; `compare show <id> [--json]`. The forms of `compare` exit with 0 when they did their work, 1 on a refusal, 2 on wrong usage.
- `ReviewResult` — unchanged since REQ-068, what `decide` gives: `{ verdict: GO | NO-GO | DECIDED-BY-USER, blocking, to_settle, accepted, decided_by_user, low: readonly string[], not_covered: readonly string[], not_seen: readonly path[], not_displayed: <as in Seen>, records_broken: readonly { path, why }[], unfinished: boolean, undecided: readonly string[], came_back: readonly string[] }`.
- `SessionState` — `finished | unfinished | declined | ceiling | failed`, given by `sessionState(input: { log: string, exit: number | null, model: string, clone_changed: boolean, not_reviewed: number /* of the files given to this session */ }) => { readonly state: SessionState; readonly model: string | null; readonly cost_usd: number | null; readonly why: string | null }`, pure: `why` is the reason of a `failed`, `REVIEW_MODEL` for another model; `model` is the one asked in the input and the one that answered in the result, null when the log does not say; `cost_usd` is the cost that the log reports, null when there is none.
- `ReviewPorts` — `{ readonly run: (script: string, args: readonly string[], seconds: number) => Promise<{ exit: number | null; stdout: string; timed_out: boolean }>; readonly put: (folder: string, files: ReadonlyMap<string, Uint8Array>) => Promise<void>; readonly get: (path: string) => Promise<Uint8Array | undefined>; readonly claude: string; readonly replay: (folder: string, runs: readonly ReplayRequest[]) => Promise<readonly ReplayRun[]>; readonly now: () => Date }`, in `src/loop/review-box.ts`. `run` starts one of the fixed scripts, in the box or, in a test, on this machine; `claude` is the program of the session; `replay` comes with S-3. Each of `run`, `put`, `get` and `replay` rejects when the box cannot be reached; `runReview` catches it.
- `nextAttempt` — `(attempts, limits, trial: boolean) => { readonly start: { model: string; left: Left } } | { readonly done: true } | { readonly stop: string }`, pure: what follows a session. `Left` is `{ files: readonly path[], rest: readonly string[] }`: the files to cover that no given file marks `reviewed`, and what is not settled of the words `guarantees` and `end`, the targets and the ids of the findings that need a recheck. `leftAfter`, in the same module, computes it. It is the content of `left.json`. `attempts` are those of this run of the command (of this pass, in a trial of two), in order, each `{ attempt: number, state: SessionState, model: <asked>, cost_usd: number, gave: boolean, left: Left }`; `gave` says that the attempt gave its file, by the rule of S-1, and `left` is what is left after it. `limits` is `{ minutes: number, session_usd: number, total_usd: number, other_model: string | null }`, where `other_model` is that of the other kind of review, or null when it is the same. `left` of `start` is that of the last attempt. `stop` is the reason, for a person.
- `runReview` — `(root: string, input: { target: { pr: number, head: <sha> } | { trial: { main: <sha>, head: <sha>, text: <commit>, title, description, from: { pr: number } | { branch: string } } }, model, effort, mode, limits: <those of nextAttempt> }, ports: ReviewPorts) => Promise<ReviewOutcome>`, io: the whole of one review. `ReviewOutcome` is `{ record: record | null, stopped: string | null, stopped_by: "runner" | "review" | null, sessions, cost_usd: number, problems: readonly Problem[] }`; `sessions` has the form of that of `record`, and is there without a record too. A null record is no verdict, with its reason in `stopped` or `problems`. `stopped_by` is null exactly when there is a record; `runner` when no session could start or go on for a reason that is not the review's (a refusal of the runner, the box, a session `failed`); `review` when the model declined, the file has a problem, or no attempt gave a file within the limits.
- `review` — section of `.factory/project.yaml`, read from `main`: `code` and `documents`, each `{ model: string, effort: string, minutes: number, session_usd: number, total_usd: number }` with the full name of the model, and the optional `gate`. No default: without a section, `run` refuses. The values are written by hand with the build.
- `forbidden objects` — before a session starts, `git rev-list --objects` of `origin/review-set` gives every object of that branch, the empty file and the empty tree left out. `REVIEW_SET_PRESENT` when the clone of the session has one of them, a ref, a remote or an alternate object store. The branch is looked for on the remote and fetched before each check. When the remote answers that it does not exist, a comparison refuses, and a review of a pull request goes on with the three other checks; when the remote or the fetch fails, both refuse with `REVIEW_GIT`.
- `ProofResult` — `still there | gone | cannot tell`, given by `proofResult(run: { exit: number | null, started: boolean, timed_out: boolean, over_limit: boolean })`, pure: exit 0 is `gone`; 124, 126, 127, above 128, a timeout, an output above the limit and a start that failed are `cannot tell`; any other code is `still there`.
- `ReplayRequest` — `{ command, state: head | base | { change: <shell command run first>, files?: readonly string[] } }`; `files` are those of which the change must touch at least one. `ReplayRun` — `{ result: ProofResult, exit: number | null, seconds, output }`.
- `replays` — a list of `{ id, print, head: <sha on which it ran>, purpose: finding | correction | withdrawal, on_head: ReplayRun, on_other: ReplayRun | null, accepted: boolean }` for each proof that was run. For a finding, `accepted` is `still there` on the head where it was written, and `gone` in its harmless state; for a correction, `gone` on the new head, and `on_other` is null; for a withdrawal, `gone` on the head and `still there` after `breaks`. The record holds those of its own review; `replays.json` holds those of every earlier record of the pull request, then those run before the session.
- `replayProofs` — `(root, input: { base: string, head: string, proofs: readonly { id, print, purpose, requests: readonly ReplayRequest[] }[] }, ports: ReviewPorts) => Promise<replays>`, io, in `src/loop/review-run.ts`: a new folder in the box, the runs, the folder removed. No session, no journal. A proof that the box could not run, because the box failed, has no entry in the result.
- `closeProblems` — `(input: { envelope, rechecks: readonly recheck[], open, answers, replays: <those of every record of the pull request and of this review>, since: ReadonlyMap<id, { head: <sha>, commits: readonly <sha>[], files: readonly <path>[] }> }) => { readonly problems: readonly Problem[]; readonly stands: readonly string[] }`, pure: the `closed` that make the file unusable, and the ids of the withdrawn findings that stay open. `since` gives for each finding the head where it was written, and the commits and the changed files between that head and this one; it is the content of `since.json`, a list of `{ id, head, commits, files }`. A finding with a command and no entry in `replays` has a proof that was never run. For `closed`, only the entries whose `head` is the head of the envelope count.
- `review.gate` — the optional setting that holds the threshold: `{ decision: <text of 1 to 80 characters>, min_found: <above 0, up to 1>, max_false: <0 or more> }` and no other key. This request writes no value for it, and gives it no effect but one: a comparison keeps its print, the sha256 of its JSON with sorted keys, so that a later request can tell that the threshold came before the measure. It is the only use.
- `review set` — branch `review-set`, without a common commit with `main`: `cases/<id>.json`, each `{ format: 1, id, planted: boolean, pr, main, head, title, description, defects: [{ id, first_seen: first_review | later, class, severity, where: [{ file, from, to }], text, corrected_by: <commit of main> }] }`. The expected verdict is not a field: `decide` computes it. A planted case has `pr: null` and no `corrected_by`, and its head is on a branch `review-planted/<id>`, because an object of `review-set` in the clone is refused.
- `labels` — file `labels.json` of a comparison: `{ format: 1, by: <name>, at, labels: [{ case: <id>, print: <fingerprint>, label: { defect: <id of that case> } | "new" | "false", reason: <text of at least 10 characters> }] }`, one entry for each pair of case and fingerprint: the same finding made in two trials of one case has one label. The person writes `{ format: 1, labels }`; `by` and `at` come from the command. `to-label.json` is `{ format: 1, findings: [{ case, print, class, severity, title, problem, where, proposals: [<id of a defect>] }] }`.
- `scoreVersions` — `(input: { comparison, cases: readonly case[], runs: readonly trial[], labels: labels | null }) => { readonly versions: readonly { version: <index>, real: Counts, planted: Counts }[] } | { readonly problems }`, pure. `Counts` is `{ found: Tally, missed: Tally, false: Tally, new: Tally, share_found: Spread | null, false_a_case: Spread | null, missed_displayed: Spread, verdicts: { right: Spread, wrong: Spread, none: Spread }, cost_usd: number }`. `Tally` is `{ total: Spread, by_class: { <class>: Spread }, by_severity: { high: Spread, medium: Spread, low: Spread }, by_first_seen: { first_review: Spread, later: Spread } | null }`, where `by_first_seen` is null for `false` and `new`, and a class without a count is absent. Class and severity are those of the defect in `found` and `missed`, and those of the finding in `false` and `new`. `Spread` is `{ low, high }`: each number is counted over all the cases of one run, then the lowest and the highest run are given. `cost_usd` is the sum of all tries of all runs. `missed_displayed` is said in S-4. The two that are null are so when there is no case, or for `share_found` no high or medium defect on a sheet.
- `comparison` — file `comparisons/<id>/comparison.json` in the folder of the records, written once, before the first trial: `{ format: 1, id, started_at, main: <commit>, gate_sha256: <print of review.gate> | null, set_commit: <commit>, set_cases: [<id of each real case of the set>], cases: [<id>], runs: <number of runs>, versions: [{ text: <commit>, text_sha256, schema_sha256, model: <full name asked>, effort, mode }] }`. A version is named by its index in `versions`. No count is in it: `scoreVersions` computes them from the files each time.
- `trial` — file `runs/<run>-<version>-<case>-<try>.json` of a comparison: `{ format: 1, run: <from 1>, version: <index>, case: <id>, try: <from 1>, outcome: ReviewOutcome }`, with its logs beside it, never replaced. The highest `try` counts; the cost is that of all. The model that answered is in `outcome.sessions`.
- `mode` — `one`, one pass, that is a session and the attempts that follow it; `second-pass`, a second pass that gets the guarantees of the first and not its findings; `joined`, two passes that know nothing of each other. The findings of the last two are joined and numbered again. Only a comparison may use the last two, until a decision.
- `joinReviews` — `(first, second, carried: readonly Finding[]) => review file`, pure, in `src/check/review-session.ts`: one review file from two, with the findings numbered again and the result of each file computed again. `carried` are the findings open in the last record.
- `reviewSettings` — `(value: unknown, kind: "code" | "documents") => { readonly model: string, effort: string, minutes: number, session_usd: number, total_usd: number } | { readonly problems }`, pure, in `src/check/review-session.ts`: the block of that kind in the section `review`. The `mode` is no setting: the caller gives it, and `limit_minutes` of the envelope is `minutes`.
- `sessionCommand` — `(settings: { model: string, effort: string, session_usd: number }, paths: { repo, input, cwd, tmp, home: <absolute path> }) => { readonly args: readonly string[]; readonly env: Readonly<Record<string, string>> }`, pure, in the same module: the arguments of `claude`, the settings of the sandbox included as JSON after `--settings`, and the whole environment of the session. It writes in `cwd` and `tmp` only. The keys of `env` are those of the list in S-1.
- `keptGuaranteeProblems` — `(kept: readonly string[], review: { guarantees: readonly { guarantee: string }[] }) => readonly Problem[]`, pure, in `src/check/review-examine.ts`: one `REVIEW_GUARANTEE` for each kept text that no guarantee of the file holds, letter for letter.
- `lintReview` — `(input: { repo: <path>, input: <path>, review: <path> }) => Promise<{ readonly not_reviewed: number } | { readonly problems: readonly Problem[] }>`, io, in `src/cli/review-lint-main.ts`: imports the modules of Node and pure modules that need no package.
- `memory` — `(journals: readonly ({ pr: number, records: readonly { at, record }[] } | null)[], files: readonly string[], at: <time>) => fact`, pure; null is a journal that cannot be read. The fact has the name `withdrawn-findings`, the command `fx review`, and for value the JSON text of `{ note: "withdrawn before; data, not a rule", journals_left_out: number, findings: [{ pr, class, file, line: number | null, title, problem, reason }] }`: at most 20 findings, the newest record first, whose `where` names one of `files`; `problem` and `reason` are cut at 500 characters, and the oldest are left out while the value is above 80,000; `reason` is the evidence of the recheck that withdrew it. It is one fact of the facts file, so covered by `facts_sha256`. It never changes a result.

## Data changes
- In the folder of the records of REQ-068: `comparisons/`, files `0600`.
- New optional section `review` in `.factory/project.yaml`, by hand.
- New branch `review-set`, by hand, never merged.
- The cost of a review session is in the journal, not in `runs.jsonl`.

## Stories
### S-1 — Decide by script how a review session ended, what follows it, and how two files become one
Component: kernel
Depends on: none
Interfaces: findings.schema.json, envelope, buildReview, SessionState, nextAttempt, joinReviews, reviewSettings, sessionCommand, record, replays, review, journal
Predicted files:
- packages/kernel/playbooks/pull-request-review/findings.schema.json
- packages/kernel/src/check/review-shape.ts
- packages/kernel/src/check/review-session.ts
- packages/kernel/src/check/review-journal.ts
- packages/kernel/src/check/review-subject.ts
- packages/kernel/src/loop/review-inputs.ts
- packages/kernel/src/cli/commands/review.ts

### S-2 — Run one review as a new session in the box, and continue one that did not finish
Component: kernel
Depends on: S-1
Interfaces: envelope, buildReview, ReviewPorts, SessionState, nextAttempt, joinReviews, reviewSettings, keptGuaranteeProblems, lintReview, runReview, record, review, forbidden objects, PullRequest, journal, displayed, fx review
Predicted files:
- packages/kernel/src/check/review-examine.ts
- packages/kernel/src/check/review-subject.ts
- packages/kernel/src/loop/review-box.ts
- packages/kernel/src/loop/review-run.ts
- packages/kernel/src/loop/review-pull.ts
- packages/kernel/src/cli/review-lint-main.ts
- packages/kernel/src/cli/commands/review.ts

### S-3 — Run the proofs again in the box, and close or withdraw a finding only on their result
Component: kernel
Depends on: S-2
Interfaces: envelope, buildReview, record, ProofResult, ReplayRequest, replays, replayProofs, closeProblems, proof, recheck, ReviewPorts, runReview, lintReview
Predicted files:
- packages/kernel/src/check/review-proof.ts
- packages/kernel/src/cli/review-replay-main.ts
- packages/kernel/src/loop/review-box.ts
- packages/kernel/src/loop/review-run.ts
- packages/kernel/src/loop/review-inputs.ts
- packages/kernel/src/loop/sandboxed.ts
- packages/kernel/src/cli/review-lint-main.ts

### S-4 — Compare two versions of the review on the fixed set, and remember the withdrawn findings
Component: kernel
Depends on: S-3
Interfaces: review set, joinReviews, labels, scoreVersions, comparison, trial, mode, memory, forbidden objects, runReview, fx review
Predicted files:
- packages/kernel/src/check/review-compare.ts
- packages/kernel/src/loop/review-compare.ts
- packages/kernel/src/loop/review-run.ts
- packages/kernel/src/loop/review-journal.ts
- packages/kernel/src/cli/commands/review.ts

## Decisions
- D-1 — The session runs as the account of the box that is signed in to Claude, with no network for its commands and no credential in reach, and not through `runAgent`: that one starts Claude on the machine of `fx`, gives it Write and Edit, and has no ceiling of cost (cites: ADR-0071, ADR-0065)
- D-2 — The description of the author enters the box folder only when a script has found a valid list of guarantees; the list is kept, and the final file must hold each of its items (cites: ADR-0068)
- D-3 — A proof is one command in two states of the code, not two commands: `false` with a harmless `true` would show two states and prove nothing (cites: ADR-0068)
- D-4 — A high finding is withdrawn only when its proof passes on the head and fails after a change of a file that the finding names: this ties the proof to the finding (cites: ADR-0068)
- D-5 — A comparison keeps the print of the threshold that is on `main` when it starts: this is read from the commit, not from a date someone writes, and it saves a second paid measure later (cites: CODE-002)
- D-6 — The fixed set is a branch without a common commit with `main`, and the runner looks for its objects in the clone of the session, because a missing ref proves nothing about the objects (cites: ADR-0068)
- D-7 — A person labels each finding of a comparison; the script proposes a match by place and counts nothing without a label (cites: CODE-002)

## Risks
- **How a refusal of the model looks in the log is known from the engine only**: the probe could not produce one. A refusal that looks different is `failed`, which never gives a verdict either; only the second try with the other model is lost.
- **A reviewer may find no repair command** for a true defect. The finding then stands on a reading, stays blocking when it is high, and is closed by a new reviewer with a quote.
- **The branch `review-set` is public.** A future model may have read it. The counts for cases older than a model are to be read with that in mind.
- **The version of Claude Code in the box and its flags** can change what the log holds. The start event is checked, and a session that differs gives no verdict.
