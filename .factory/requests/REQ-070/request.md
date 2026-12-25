---
format: 1
id: REQ-070
type: feature
title: Automatic run of the review of a pull request in the box, its proofs run again, and its measure
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Second part of UN-38 and of lot 3.15. REQ-068 gives a review with a verdict computed by script and its kept records, used by hand. Three things are still missing:
- a person starts each session of the reviewer, watches its cost, and starts it again when it was cut off;
- a finding is closed on what the reviewer wrote: nobody runs its proof again;
- nobody knows how many defects a version of the review text finds, or whether a new one is better.

## Scope
- One review runs as a new session in the factory box, with a limit of time and of cost. A review that did not finish goes on without using a round.
- The kernel runs the proofs again in the box. A finding is closed, or a high one withdrawn, only on what a proof showed.
- Two versions of the review are compared on a fixed set of known pull requests: found, missed and false findings are counted.

## Out of scope
- Replacing today's review: it stays the **only gate** of a merge, as in REQ-068. What uses the measure is in REQ-069 (a draft).
- The value of the threshold, and the choice between one session, a second pass and two sessions: decisions to take, one before the measure and one after it.
- Writing the real cases of the fixed set and their sheets: by hand, on their own branch, by someone who writes neither the review text nor these stories.
- Automatic merge, and a service that starts the reviews by itself (lot 3.10).
- Posting a finding on GitHub: never (R-PR-3).

## Stories
- S-1 — Decide by script how a review session ended, what follows it, and how two files become one
- S-2 — Run one review as a new session in the box, and continue one that did not finish
- S-3 — Run the proofs again in the box, and close or withdraw a finding only on their result
- S-4 — Compare two versions of the review on the fixed set, and remember the withdrawn findings

## Notes
**Design step skipped**: this request changes no screen.

**Stories in mind** (the planner writes the list, with these four and this numbering; all of component `kernel`): S-1 depends on none, S-2 on S-1, S-3 on S-2, S-4 on S-3. S-1 and S-2 were S-3 of REQ-068 until the cut of 2026-12-24 (ruling of the orchestrator), and S-3 and S-4 were its S-4 and S-5. The refusals of that time are in `.factory/state/gates.jsonl`, under the old numbers; this text settles each of them.

**The probe**, by hand in the box on 2026-12-25: how a session that finished, was cut, reached its ceiling or asked for an unknown model looks in its log. S-1 holds the result. No refusal of the model could be produced; its events are known from the engine only.

**Rulings of the orchestrator**, 2026-12-24: the new review is an addition, never a replacement, until a new measure on known pull requests; the threshold is recorded on `main` **before** that measure. It is a named setting without a value here; the comparison keeps its print. Without it, REQ-069 would have to pay for the measure a second time.

**What the trial of the draft showed**: see REQ-068. The lessons that belong here:

| Lesson | Guarantee | Story |
|---|---|---|
| T4. It stops after 2 to 5 findings, whatever the size | Measured, not chosen: a second pass that gets the guarantees and not the findings, and two sessions whose findings are joined | S-4 |
| T6. A normal state of the records was reported as a defect | The runner gives it as a fact | S-2 |
| T8. No installed copy when the change touches the dependencies | The reviewer is told what it cannot prove, or the copy is installed from the lockfile of the head, confined | S-2 |
| T9. The sheets could not say what kind of defect was missed | Each defect of a sheet has its origin and its kind; the expected verdict is computed by the rule of the review itself | S-4 |
| T10. The model that answered was not the one asked | The record holds the model that answered. Two versions are compared on the same one only | S-1, S-2, S-4 |

**No verdict**, beside the cases of REQ-068: a model that declined, a session that failed. It is never a GO, and never a NO-GO that the developer must answer.

**In the loop of REQ-068**, the reviewer of a later round gets the proofs already run again by the kernel.

**Where the fixed set lives** (ruling of the orchestrator, 2026-12-24: no exception to the single repository). The real cases and their sheets are in this repository, on the branch `review-set`, which shares no commit with `main` and is never merged. The clone of a review session holds the base and the head of the case only, and its commands have no network. The runner proves it before each session: with one object of that branch in the clone, it refuses. The repository is public, so **only defects already corrected on `main`** go in the set, and a script checks the correcting commit. The results of a comparison can hold new defects, not corrected yet: they stay in the folder of the records, and only counts are printed. An invented case, among the tests on `main`, tests the comparison.

**Threat model.** The one of REQ-068 holds. Guarded against, in addition:
- a finding closed or withdrawn by a sentence, by the command `true`, or by a proof that fails for another reason;
- a proof command that harms the machine: it runs in the box only, on a copy, without network, with limits;
- a result left by a run that failed.

Not guarded against:
- a person or an agent who writes the review text after reading the branch `review-set`: the brief of that work forbids it, no script does;
- a sentence of the reviewer that is false, and a line displayed but not understood: the measure of S-4 counts them, nothing prevents them.

**Dependencies with other work.** REQ-068 and REQ-067, both on `main`. Lot 3.17 changes the box for Linux and is merged before the build. Lot 3.5 changes the same folder and comes after this one.

**Committed by hand, outside the stories**, because a story writes only under `packages/kernel`: `docs/kernel/fx-commands.md` and `docs/kernel/configuration.md`; the four logs of the probe for the tests of S-1, before its build; the review text, before the first real run of S-2: T4, the variable `MINUTES`, the file `guarantees.json` instead of the stop at step 1, `left.json` and `joined.json`, `guarantees-before.json` of a second pass, and a clone without history (today it says "the full history", and uses `git log`); the section `review` of `.factory/project.yaml`; the branch `review-set` with its cases and sheets, and a branch `review-planted/<id>` for the head of each planted case.

**Cost.** Kernel runs: 4 stories, at most 20 USD, and gates 4 to 8. The runs on the fixed set are paid apart: the trial cost 2.24 USD a case. They need an amount agreed before each measure.

Items this request cites: SEC-001, SEC-011, SEC-012, SEC-061, SEC-089, SEC-092, SEC-093, SEC-095, SEC-098, SEC-135.
