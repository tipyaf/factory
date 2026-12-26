---
format: 1
id: REQ-069
type: feature
title: Use of the new review of a pull request, at the merge and for its correction
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
**DRAFT, 2026-12-24: no gate has run. Read it again with the result of the measure of REQ-070 before any payment.** Third part of UN-38 and of lot 3.15. REQ-068 gives a review with a computed verdict and its records, REQ-070 its automatic run, its proofs and its measure. This request lets the factory use them: the merge asks for the record, a new developer run corrects a refused pull request, and a GO is not lost each time `main` is joined.

## Scope
- A GO is kept when only `main` was joined, when a script of `main` proves it.
- The merge can ask for a record of the new review in place of today's report. This part stays closed until a threshold is decided and reached.
- A new developer run corrects the findings of a refused pull request, never the reviewer.

## Out of scope
- The value of the threshold: a decision of the user, on `main` before the measure of REQ-070.
- Automatic merge, and a service that starts the reviews by itself (lot 3.10).
- Posting a finding on GitHub: never (R-PR-3).

## Stories
- S-1 — Keep a GO when only `main` was joined, state records included, proved by script
- S-2 — Let the merge ask for the record of a review, closed until the threshold is decided and reached
- S-3 — Correct a refused pull request with a new developer run

## Notes
**Design step skipped**: this request changes no screen.

**Depends on** REQ-068 and REQ-070 on `main`, PR #218, and for S-2 the result of the measure. If the threshold is not reached, S-2 is not built; S-1 and S-3 may be, and the user decides.

**Rulings of the orchestrator**, 2026-12-24: *R-PR-2*: a GO is kept when only `main` was joined, without conflict, and a script proves that the change is identical. Extended the same day, because the state records conflict at almost each join: a conflict in the append-only files `.factory/state/*.jsonl` alone keeps the GO too, when a script of `main` proves that each holds exactly the lines of both sides, in their order, and that every other path is the automatic merge. Anything else, or a proof that cannot be made, drops the GO.

**How the new record replaces today's report.** `scripts/merge.ts` (PR #218) refuses a pull request without `verify-pr-<number>.md`, whose first line is `VERDICT GO <full head sha>`. S-2 adds a kernel command that answers for a pull request and a head, from the kept records, with the kernel of `main`. While the gate is closed, the command says so, and the script asks for today's report as before. Once it is open, a GO or a DECIDED-BY-USER of that exact head, or a GO kept after a join of `main` (R-PR-2), takes the place of the report. No file with the name of today's report is ever written by the new review, so one can never pass for the other.

**Threat model.** Those of REQ-068 and REQ-070 hold. Added: an entry `kept` written by hand, a proof made by the copy of the kernel in the pull request, a file of git attributes that hides a conflict, a measure on a few easy cases that opens the gate, a correction that changes its own tests or files outside the findings.

**Committed by hand, outside the stories**: the change of `scripts/merge.ts`, in a second pull request after the merge of S-2; `docs/kernel/fx-commands.md` and `docs/kernel/configuration.md`.

**Cost.** 3 stories, at most 18 USD, gates 1 to 2.
