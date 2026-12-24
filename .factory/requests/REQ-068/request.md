---
format: 1
id: REQ-068
type: feature
title: Review loop of a pull request, with a verdict computed by script
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Need of the user, 2026-12-24 (UN-38, lot 3.15): a refused pull request goes back to development with its reasons, is corrected by someone else than the reviewer, is reviewed again, and passes once it is validated. The review follows our own review text, at the level of a senior engineer, and is as deterministic as scripts can make it.

Today a review is one text report whose first line is the verdict, written by the reviewer. A script reads that line and nothing else. So:
- the reviewer decides alone, and a GO needs no evidence that the files were read;
- after a refusal, a person rewrites the report by hand for the developer, and nothing counts the rounds;
- a finding can disappear between two reviews, and a new review can be asked until one says GO;
- nobody knows how many defects a version of the review text finds, or whether a new one is better.

Exposed: the owner, whose `main` receives what a review let through, and who pays for reviews that prove nothing.

## Scope
- `fx review` prepares the inputs of a review from git and from the base commit, checks the file that the reviewer writes, and computes the verdict. The reviewer has no field for one.
- The kernel keeps the records of each pull request: it computes the round, chains the records, and ties each answer and each decision to the exact finding.
- One review runs as a new session in the factory box, with a limit of time and of cost. A review that did not finish goes on without using a round.
- The kernel runs the proofs again in the box. A finding is closed, or a high one withdrawn, only on what a proof showed.
- A new developer run corrects the findings of a refused pull request, never the reviewer.
- Two versions of the review are compared on a fixed set of known pull requests: found, missed and false findings are counted.
- The merge can ask for a record of this review in place of today's report. This part stays closed until a threshold is decided and reached.

## Out of scope
- Replacing today's review. Until S-5 is open, the new review is an **addition** to it: `review-in-box.sh` and its brief go on, and `scripts/merge.ts` goes on asking for their report.
- The value of the threshold, and the choice between one session, a second pass and two sessions: decisions to take, one before the measure and one after it.
- Writing the real cases of the fixed set and their sheets: by hand, on their own branch, by someone who writes neither the review text nor these stories.
- Automatic merge, and a service that starts the reviews by itself (lot 3.10).
- Posting a finding on GitHub: never (R-PR-3).
- A check that belongs to a script and not to a reviewer: lot 3.16 for the code, and later requests for references between documents.

## Stories
- S-1 — Compute the verdict of a review from a checked findings file with `fx review prepare`, `lint` and `check`
- S-2 — Keep the records of a pull request: round, chain, answers and decisions
- S-3 — Run one review as a new session in the box, and continue one that did not finish
- S-4 — Run the proofs again in the box, and close or withdraw a finding only on their result
- S-5 — Let the merge ask for the record of a review, closed until the threshold is decided and reached
- S-6 — Compare two versions of the review on the fixed set, and remember the withdrawn findings
- S-7 — Correct a refused pull request with a new developer run
- S-8 — Keep a GO when only `main` was joined, state records included, proved by script

## Notes
**Design step skipped**: this request changes no screen.

**Stories in mind** (the planner writes the list, with these eight and this numbering; all of component `kernel`): S-1 depends on none; S-2 on S-1; S-3 on S-2; S-4 on S-3; S-6 on S-4; S-5 on S-6 and S-8; S-7 and S-8 on S-4. The numbers are those of the rulings, so **S-6 is built before S-5**. S-8 was a part of S-5, cut out because the two together were too large for one build. All but S-5 are useful without S-5.

**User decisions**, closed (2026-12-24):
- A refusal sends the change back; it is corrected, reviewed again, until it is validated. It is never a dead end.
- A high finding blocks. Each medium finding is corrected, or accepted in writing by the orchestrator.
- The review text is ours, at senior level, and is read from `main`: a change that alters it is judged by the old one.
- Deterministic wherever it can be.

**Rulings of the orchestrator**, 2026-12-24:
- *R-PR-1*: a medium finding on a pull request that the orchestrator changed itself is corrected or goes to the user. *R-PR-2*: a GO is kept when only `main` was joined, without conflict, and a script proves that the change is identical. Extended the same day, because the state records conflict at almost each join: a conflict in the append-only files `.factory/state/*.jsonl` alone keeps the GO too, when a script of `main` proves that each holds exactly the lines of both sides, in their order, and that every other path is the automatic merge. Anything else, or a proof that cannot be made, drops the GO. *R-PR-3*: findings stay in local files. *R-PR-4*: what is deterministic.
- After the trial: the new review is an addition, never a replacement, until a new measure on known pull requests; S-6 comes before S-5; the threshold is recorded **before** that measure. It is a named setting without a value here, and S-5 stays closed while it has none.
- The author's description is given to the reviewer only after the reviewer has written its list of guarantees.

**What the trial of the draft showed** (2026-12-24; seven cases, one run each, 15.65 USD). The draft found 19 of 19 planted defects, and 4 of 36 known defects of three real pull requests kept unseen. So planted cases can test the runner, and never judge the review. Today's review was never run on the same cases, and the draft ran at a lower effort: nobody knows which of the two finds more. Each lesson is a requirement:

| Lesson | Guarantee | Story |
|---|---|---|
| T1. It compares texts well and rarely attacks the design | The review file lists the guarantees of the change, each with the inputs tried and what happened. An item without one is refused | S-1 |
| T2. It found none of the six known defects about tests | For each criterion and each test file of the change, the file names one wrong implementation and what catches it. "Nothing" needs a finding | S-1 |
| T3. A claim marked as true was false | "Holds" needs a command or a quoted line. Without one, the claim is not checkable | S-1 |
| T4. It stops after 2 to 5 findings, whatever the size | Measured, not chosen: a second pass that gets the guarantees and not the findings, and two sessions whose findings are joined | S-6 |
| T5. A right change was refused for a missing test alone | A finding about a missing test is above low only when it names the criterion or the rule that asks for the test | S-1 |
| T6. A normal state of the records was reported as a defect | The runner gives it as a fact | S-3 |
| T7. Whole passages were never displayed, and nothing said so | The record lists the changed lines that the session never displayed. State records are checked by script, not by the reader | S-1 |
| T8. No installed copy when the change touches the dependencies | The reviewer is told what it cannot prove, or the copy is installed from the lockfile of the head, confined | S-3 |
| T9. The sheets could not say what kind of defect was missed | Each defect of a sheet has its origin and its kind; the expected verdict is computed by the rule of the review itself | S-6 |
| T10. The model that answered was not the one asked | The record holds the model that answered. Two versions are compared on the same one only | S-3, S-6 |

**The verdict.** It is computed from the findings that are still open, never read from the reviewer:
- *NO-GO*: an open high finding, `plausible` too; an open medium one that nobody accepted, also when an earlier round missed it; a file not reviewed; a file marked reviewed and never displayed; something seen and neither reported nor refuted; a session that was cut off.
- *GO*: none of these. A low finding is a note.
- *DECIDED-BY-USER*: the user, by name and with a reason, let pass a high finding or a file that nobody could review. It never reads as a plain GO.
- *No verdict*: a file that cannot be used, an input that changed, a model that declined. It is never a GO, and never a NO-GO that the developer must answer.

**The loop.** At most three reviews, so two corrections. Each refusal says what lifts it.
1. A review refuses: the record holds the findings, in a form that a script reads.
2. A new developer run corrects each finding, or disputes it once with evidence, or leaves a medium or low one with a reason.
3. Another new session reads the correction as new code, with the proofs already run again by the kernel, and judges the disputes.
4. After the third review, what is left goes to a person: the user for a high finding, the orchestrator for the rest. The user may decide, or allow one more round by name.
5. When a class of defect comes back, the record says so before a new correction: the approach changes, not the example.

**How the new record replaces today's report.** `scripts/merge.ts` (PR #218) refuses a pull request without `verify-pr-<number>.md`, whose first line is `VERDICT GO <full head sha>`. S-5 adds a kernel command that answers for a pull request and a head, from the kept records, with the kernel of `main`. While the gate is closed, the command says so, and the script asks for today's report as before. Once it is open, a GO or a DECIDED-BY-USER of that exact head, or a GO kept after a join of `main` (R-PR-2), takes the place of the report. No file with the name of today's report is ever written by the new review, so one can never pass for the other.

**Where the files live.** The records hold findings on a public repository: neither in git nor on GitHub. They are in a folder of the machine that starts the reviews, outside every clone, named by the environment variable `FX_REVIEW_RECORDS`, with a copy made by the backup of that folder. Without it the command refuses; it never passes in silence.

**Where the fixed set lives** (ruling of the orchestrator, 2026-12-24: no exception to the single repository). The real cases and their sheets are in this repository, on the branch `review-set`, which shares no commit with `main` and is never merged. The clone of a review session holds the base and the head of the case only, and its commands have no network. The runner proves it before each session: with one object of that branch in the clone, it refuses. The repository is public, so **only defects already corrected on `main`** go in the set, and a script checks the correcting commit. The results of a comparison can hold new defects, not corrected yet: they stay in the folder of the records, and only counts are printed. An invented case, among the tests on `main`, tests the comparison.

**Threat model.** The file of the reviewer is hostile: its author read a text that may steer it. Guarded against:
- a review that reads nothing and says "no defect" on each line;
- a text of the change that steers the reviewer, or hides a file or a line from it;
- a new review asked until one says GO, on the same head or after an empty commit;
- a finding closed or withdrawn by a sentence, by the command `true`, or by a proof that fails for another reason;
- a proof command that harms the machine: it runs in the box only, on a copy, without network, with limits;
- a decision that names another finding than the one the person read, or that an agent wrote;
- a record changed by hand, a trial record used for a real review, a result left by a run that failed;
- a text of the reviewer that a reader takes for the verdict.

Not guarded against; the layer that covers each one is named:
- a person or an agent who writes the review text after reading the branch `review-set`: the brief of that work forbids it, no script does;
- a sentence of the reviewer that is false, and a line displayed but not understood: the measure of S-6;
- a person who holds the folder of the records and writes a whole new chain: the machine of the owner is trusted;
- an actor who declares the name of the user: the name is recorded, and agents never inherit one (REQ-056);
- a conflict of meaning between `main` and a change after a join: the tests on the new head;
- a blind spot shared by the reviewer and the developer, both of the same provider until W6.

**Dependencies with other work.** S-1 starts after the merge of REQ-067 S-1: it takes code and document from `readScope`, and adds one kind of its own, the state record. So there is one table, never two. S-3 and S-4 use the box functions that PR #220 and then REQ-067 S-3 change (`packages/kernel/src/loop/box-ci.ts`): they start after both merges. S-5 needs PR #218 on `main`. Lot 3.5 changes the same folder and comes after this one.

**Committed by hand, outside the stories**, because a story writes only under `packages/kernel`: the change of `scripts/merge.ts`, in a second pull request after the merge of S-5; two lines of `docs/kernel/attack-checklist.md` (give each value that ends in a command, a path, a pattern or a line of a file a form that its reader takes for syntax; end each child process in every way: error, signal, timeout with its own children alive, output cut in the middle); `docs/kernel/fx-commands.md` and `docs/kernel/configuration.md`; the review text `packages/kernel/playbooks/pull-request-review/review.md`, a new version of the draft with T1 to T5, before the first real run of S-3; the branch `review-set` with its cases and sheets, and a branch `review-planted/<id>` for the head of each planted case.

**Cost.** Kernel runs: 8 stories at 6.0 USD, 48 USD, gates 2 to 4. The plan has 36 + 2 for about 6 stories. The runs on the fixed set are paid apart: the trial cost 2.24 USD a case. They need an amount agreed before each measure. The cap of a request is 40 USD (`cost_caps` of `.factory/project.yaml`), under this forecast, and the one of a story is 5 USD, under the measured 6.0: they are raised by hand before the build, or the build stops when one is reached.

**To rule on at the build**: row 3.15 of the plan says "about 6 stories" and 36 + 2 USD; it becomes 8 stories and 48 + 2 USD, with `requests: [REQ-068]`, in the pull request of the build.

Items this request cites: SEC-001, SEC-011, SEC-012, SEC-061, SEC-089, SEC-092, SEC-093, SEC-095, SEC-098, SEC-135.
