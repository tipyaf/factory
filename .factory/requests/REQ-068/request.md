---
format: 1
id: REQ-068
type: feature
title: Review of a pull request with a verdict computed by script, in rounds that are kept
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
- nobody knows how many defects a version of the review text finds, or whether a new one is better. REQ-070 measures it; this request gives the findings in a form that can be counted.

Exposed: the owner, whose `main` receives what a review let through, and who pays for reviews that prove nothing.

## Scope
- `fx review` prepares the inputs of a review from git and from the base commit, checks the file that the reviewer writes, and computes the verdict, for a first round and for a later one. The reviewer has no field for one.
- The kernel keeps the records of each pull request: it computes the round, chains the records, and ties each answer and each decision to the exact finding.

## Out of scope
- Replacing today's review. The present review stays the **only gate** of a merge; the new one is an **addition** to it, and no script takes its verdict for a permission: `review-in-box.sh` and its brief go on, and `scripts/merge.ts` goes on asking for their report.
- What comes in the second request, REQ-070 (a draft): the session that the kernel starts in the box and continues, the proofs that the kernel runs again, and the measure on a fixed set of known pull requests. Until then a person starts the session of the reviewer, and the kernel runs no command that a reviewer wrote.
- What comes after the measure, in REQ-069 (a draft): the merge that asks for this record, the correction by a new developer run, and a GO kept after a join of `main`.
- Automatic merge, and a service that starts the reviews by itself (lot 3.10).
- Posting a finding on GitHub: never (R-PR-3).
- A check that belongs to a script and not to a reviewer: lot 3.16 for the code, and later requests for references between documents.

## Stories
- S-1 — Compute the verdict of a review from a checked findings file with `fx review prepare`, `lint` and `check`
- S-2 — Keep the records of a pull request: round, chain, answers and decisions
- S-3 — Review a later round: the files to read again, the earlier findings and the earlier notes

## Notes
**Design step skipped**: this request changes no screen.

**Stories in mind** (the planner writes the list, with these three and this numbering; all of component `kernel`): S-1 depends on none; S-3 on S-1; S-2 on S-3. So they are built in the order S-1, S-3, S-2. S-1 reads a change once, S-3 reads it again after a correction, S-2 keeps what both give.

**Cut** (rulings of the orchestrator, 2026-12-24): the review loop is built in steps, each of use alone. This request gives a review with a computed verdict and its records, used by hand. REQ-070 gives the automatic run, the proofs and the measure; its first story starts with a probe whose result may change its text, so its gates are paid right before its build. REQ-069 builds what uses the result of the measure. Until then a refused pull request is corrected as today, by a session started by hand; it writes its answers with `fx review answer`. Records of gates from before this cut use the numbers of six stories: S-3, S-4 and S-5 of that time are S-1, S-2 and S-3 of REQ-070, and S-6 of that time is S-3 here.

**User decisions**, closed (2026-12-24):
- A refusal sends the change back; it is corrected, reviewed again, until it is validated. It is never a dead end.
- A high finding blocks. Each medium finding is corrected, or accepted in writing by the orchestrator.
- The review text is ours, at senior level, and is read from `main`: a change that alters it is judged by the old one.
- Deterministic wherever it can be.

**Rulings of the orchestrator**, 2026-12-24:
- *R-PR-1*: a medium finding on a pull request that the orchestrator changed itself is corrected or goes to the user. *R-PR-3*: findings stay in local files. *R-PR-4*: what is deterministic.
- After the trial: the new review is an addition, never a replacement, until a new measure on known pull requests (REQ-070).
- The author's description is given to the reviewer only after the reviewer has written its list of guarantees. Here the kernel writes it beside the folder of the inputs, never in it, and the person who runs the review gives it.

**What the trial of the draft showed** (2026-12-24; seven cases, one run each, 15.65 USD). The draft found 19 of 19 planted defects, and 4 of 36 known defects of three real pull requests kept unseen. So planted cases can test the runner, and never judge the review. Today's review was never run on the same cases, and the draft ran at a lower effort: nobody knows which of the two finds more. Each lesson is a requirement; T4, T6, T8, T9 and T10, on the session and the measure, are in REQ-070:

| Lesson | Guarantee | Story |
|---|---|---|
| T1. It compares texts well and rarely attacks the design | The review file lists the guarantees of the change, each with the inputs tried and what happened. An item without one is refused | S-1 |
| T2. It found none of the six known defects about tests | For each criterion and each test file of the change, the file names one wrong implementation and what catches it. "Nothing" needs a finding | S-1 |
| T3. A claim marked as true was false | "Holds" needs a command or a quoted line. Without one, the claim is not checkable | S-1 |
| T5. A right change was refused for a missing test alone | A finding about a missing test is above low only when it names the criterion or the rule that asks for the test | S-1 |
| T7. Whole passages were never displayed, and nothing said so | The record lists the changed lines that the session never displayed. State records are checked by script, not by the reader | S-1 |

**The verdict.** It is computed from the findings that are still open, never read from the reviewer:
- *NO-GO*: an open high finding, `plausible` too; an open medium one that nobody accepted, also when an earlier round missed it; a file not reviewed; a file marked reviewed and never displayed; something seen and neither reported nor refuted; a session that was cut off, or whose log was not given.
- *GO*: none of these. A low finding is a note.
- *DECIDED-BY-USER*: the user, by name and with a reason, let pass a high finding or a file that nobody could review. It never reads as a plain GO.
- *No verdict*: a file that cannot be used, an input that changed. It is never a GO, and never a NO-GO that the developer must answer.

**The loop.** At most three reviews, so two corrections. Each refusal says what lifts it.
1. A review refuses: the record holds the findings, in a form that a script reads.
2. Someone else than the reviewer corrects each finding, or disputes it once with evidence, or leaves a medium or low one with a reason. In this request, a session started by hand.
3. Another new session reads the correction as new code, and judges the disputes.
4. After the third review, what is left goes to a person: the user for a high finding, the orchestrator for the rest. The user may decide, or allow one more round by name; the orchestrator may record this yes to one more round for them (amendment of 2026-12-30, in Notes).
5. When a class of defect comes back, the record says so before a new correction: the approach changes, not the example.

**The present review stays the only gate.** `scripts/merge.ts` (PR #218) refuses a pull request without `verify-pr-<number>.md`, whose first line is `VERDICT GO <full head sha>`. It does not change, and it never reads a record of the new review. No file with the name of today's report is ever written by the new review, so one can never pass for the other.

**Where the files live.** The records hold findings on a public repository: neither in git nor on GitHub. They are in a folder of the machine that runs `fx review`, outside every clone, named by the environment variable `FX_REVIEW_RECORDS`, with a copy made by the backup of that folder. Without it the command refuses; it never passes in silence.

**Threat model.** The file of the reviewer is hostile: its author read a text that may steer it. Guarded against:
- a review that reads nothing and says "no defect" on each line;
- a text of the change that steers the reviewer, or hides a file or a line from it;
- a new review asked until one says GO, on the same head or after an empty commit;
- a finding that disappears: each one that was answered needs a recheck, and the others stay open;
- a proof command that harms the machine: the kernel runs none in this request;
- a decision that names another finding than the one the person read, or that an agent wrote;
- a record changed by hand, a trial record used for a real review;
- a text of the reviewer that a reader takes for the verdict.

Not guarded against; the layer that covers each one is named:
- a finding closed or withdrawn on a proof that is false: the form of the proof is checked here, and its command runs again from REQ-070 on;
- a sentence of the reviewer that is false, and a line displayed but not understood: the measure of REQ-070;
- a person who holds the folder of the records and writes a whole new chain: the machine of the owner is trusted;
- an actor who declares the name of the user: the name is recorded, and agents never inherit one (REQ-056);
- a blind spot shared by the reviewer and the developer, both of the same provider until W6.

**Dependencies with other work.** S-1 starts after the merge of REQ-067 S-1: it takes code and document from `readScope`, and adds one kind of its own, the state record. So there is one table, never two. This request does not use the box. Lot 3.5 changes the same folder and comes after this one.

**Committed by hand, outside the stories**, because a story writes only under `packages/kernel`: two lines of `docs/kernel/attack-checklist.md` (give each value that ends in a command, a path, a pattern or a line of a file a form that its reader takes for syntax; end each child process in every way: error, signal, timeout with its own children alive, output cut in the middle); `docs/kernel/fx-commands.md` and `docs/kernel/configuration.md`; the review text `packages/kernel/playbooks/pull-request-review/review.md`, a new version of the draft with T1, T2, T3 and T5, before the first review by hand; it uses the variables that S-1 names and no other.

**Cost.** Kernel runs: 3 stories, at most 18 USD at the 6.0 USD that the plan counts for a story, gates and restarts included. The build of a story alone was 2.93 USD on average for the last 39 stories (since REQ-054), 4.17 with everything; 4 of the 39 passed 5 USD. The gates of these texts are apart: 11.88 USD before this cut, with a ceiling of 15 for all of them.

**At the build**: row 3.15 of the plan gets `requests: [REQ-068, REQ-070, REQ-069]`, 3 stories in each, in the pull request of the build.

**Amendment 2026-12-30** (PR 252). The orchestrator may write the decision `one-more-round` under its own name. Source: the user, in the chat of 2026-12-30, about `fx review decide --one-more-round` of PR 245, which only the user could run after they had already said yes in the chat; translated from French: "why must I do it by hand? You must be able to do it yourself." What it gives, and no more: the user still decides the fourth round; the orchestrator records it once the user said yes in the chat, and quotes that yes in `--reason`. The kernel does not check the yes; the journal keeps the actor and the reason, so that a reader can. Only the user lets a finding or a file pass, as before.

**No probe:** the rule came after this request was merged, and no script was kept. The outside tools are `git` and `gh pr view`; the tests run the real `git` and a stub of `gh`, and both tools have since served the reviews of real pull requests (236 to 251).

Items this request cites: SEC-061, SEC-098, SEC-135.
