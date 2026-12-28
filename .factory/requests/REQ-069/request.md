---
format: 1
id: REQ-069
type: feature
title: Use of the new review of a pull request at the merge
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Third part of UN-38 and of lot 3.15. REQ-068 gives a review with a computed verdict and its records, REQ-070 its automatic run, its proofs and its measure. Nothing uses them yet: the merge asks for a report written by hand, and a GO is lost each time `main` is joined.

Who bears it today: the user, who pays for each review and trusts the merge to it, and the orchestrator, the session that merges for the user and has the report written.
- The report by hand: `scripts/merge.ts` refuses a pull request without `verify-pr-<number>.md`. On the three cases of the first measure, the review behind that report found 1 of the 12 serious defects, the new one 4 (`measures.md`).
- The lost GO: after each join of `main`, the change is reviewed and paid again. Of the 150 joins of `main` in the history of this repository, 112 brought nothing but `main` and would have kept their GO (Notes, "What it is worth").

This request lets the merge ask for the record of the new review, once a measure allows it, and keeps a GO when only `main` was joined.

## Scope
- A GO is kept when only `main` was joined, when a script of `main` proves it.
- The merge can ask for a record of the new review in place of today's report. This part stays closed until a threshold is decided and reached.

## Out of scope
- The correction of a refused pull request by a new developer run: a later request of W3, once real refused pull requests have gone through `fx review`. Until then a session corrects, and gives its answers with `fx review answer`.
- The value of the threshold, and the labels of a measure: decisions of a person.
- Automatic merge, and a service that starts the reviews by itself (lot 3.10).
- Posting a finding on GitHub: never (R-PR-3).

## Stories
- S-1 — Keep a GO when only `main` was joined, state records included, proved by script
- S-2 — Let the merge ask for the record of a review, closed until the threshold is decided and reached

## Notes
**Design step skipped**: this request changes no screen.

**Depends on** REQ-068, REQ-070, REQ-072 and PR #218, all on `main`. It is built after REQ-066 and before REQ-074. No story here writes in `src/gate` or `src/story`, that REQ-066 changes; `src/cli/commands/review.ts` is read again once REQ-066 is on `main`.

**Rulings of the orchestrator**, 2026-12-24: *R-PR-2*: a GO is kept when only `main` was joined, without conflict, and a script proves that the change is identical. Extended the same day, because the state records conflict at almost each join: a conflict in the append-only files `.factory/state/*.jsonl` alone keeps the GO too, when a script of `main` proves that each holds exactly the lines of both sides, in their order, and that every other path is the automatic merge. Anything else, or a proof that cannot be made, drops the GO.

**What it is worth**, tried on 2026-12-26 with a prototype of S-1 on the 150 commits of the history of `main` that join `main` into a branch: 57 are the automatic merge, 55 differ in state records alone and hold the lines of both sides, 35 have another file joined by hand, 3 have a state line that is on neither side. The first two groups pass the comparison of the change too: 112 of 150 would have kept their GO.

**How the new record replaces today's report.** `scripts/merge.ts` (PR #218) refuses a pull request without `verify-pr-<number>.md`, whose first line is `VERDICT GO <full head sha>`. S-2 adds a kernel command that answers for a pull request and a head, from the kept records, with the kernel of `main`. While the gate is closed, the command says so, and the script asks for today's report as before. Once it is open, a GO or a DECIDED-BY-USER of that exact head, given by the measured review in every round, or a GO kept after a join of `main` (R-PR-2), takes the place of the report. A GO given in part by hand or by another model leaves the decision to today's report. No file with the name of today's report is ever written by the new review, so one can never pass for the other.

**The measure.** The first one is the comparison `20261226T175827Z-d8ef8929`: one run of three pull requests, with 12 high or medium defects. The new review found 4 of them with no false finding, exactly the threshold. One of the 4, K11 of the case of PR 195, is found in part only; on 2026-12-26 the user decided that it counts, so the labels stand (`measures.md`). S-2 takes no result from this text: it computes the answer from the records each time. Its three cases hold code. So documentation pull requests keep today's report until a set with documents is measured.

**The second condition**, that the new review finds at least as many high and medium defects as today's review on the same cases, has no code. Today's review is outside the kernel and leaves no record to count; a new key would make `review.gate` invalid, and a new text of `decision` would change its print and void the measure. It is a dated text in `measures.md` of this request: the date, the id of the comparison, both counts and who counted. A person checks it before the second pull request, and again only when the set changes. On the set of now it adds nothing: today's review found 1 of the 12, less than the threshold asks.

**Rule for the labels, from the next measure on.**
1. One label for each finding. A finding that states two defects gets the more severe one; its reason names the other, which stays missed.
2. Before the measure, each defect of a sheet states one fault, and one that states several is split. A finding gets the label of a defect only when it states that fault. A finding that states a part of a defect that was not split is `new`, and its reason names the defect.
3. `false` only when the finding is shown wrong. A true finding that the sheet does not hold is `new`.

It is not applied back to the first measure. Known limit, said here so that nobody finds it later: with this rule in force, the defect K11 of the case of PR 195 would have been split in its three faults, one of them found. That gives 4 of 14 with no other sheet split, a share of 0.286, under the `min_found` of 0.3. Other defects of the sheets name two things as well, so the exact share under this rule is not known.

**Threat model.** Those of REQ-068 and REQ-070 hold. Added: an entry `kept` written by hand, a proof made by the copy of the kernel in the pull request, a file of git attributes or a git setting that hides a conflict, a conflict without a file hidden behind the one of a state record, a bad measure that cannot be read and is taken for an absent one, a measure on a few easy cases or on another kind of change that opens the gate, a second measure that hides a bad first one, a first round by hand or by another model hidden behind a small last one, a clone whose `origin/main` already holds the change.

**Committed by hand, outside the stories**: the change of `scripts/merge.ts`, in a second pull request after the merge of S-2, that starts `gate` in the read clone and not in the folder of the merge check; `docs/kernel/fx-commands.md`, with the rule for the labels; `docs/kernel/configuration.md`; `measures.md` of this request. The folder of the comparison is copied by hand, no byte and no right changed, into the folder that `FX_REVIEW_RECORDS` names, under `comparisons/`. A label changes only through `fx review compare label`.

**Pinned lines.** `.factory/mutation/equivalent.yaml` pins no line of a file of these stories, and `.jscpd-baseline.json` names none of them (checked on 2026-12-26). A story that needs to move a pinned line stops and says so.

**Cost.** 2 stories, forecast 13 USD (9 to 18), gates 1 to 1.5.

**No probe:** no script was kept in the repository. The one outside tool is `git`, and what the request expects of `git merge-tree` was tried before the build with the prototype above, on the 150 joins of the history of `main`.

Items this request cites: SEC-061, SEC-098.
- SEC-061: an invalid setting is refused (S-2 AC-1), and an entry `kept` with a key more breaks the journal (S-2 AC-5). The files of a comparison are written by the kernel and read by the readers of REQ-070, that check no shape: one that cannot be used is an error, so `refused`.
- SEC-098: `keep` runs nothing for a pull request of another repository (S-1 AC-5); `gate` runs no code of a change.
