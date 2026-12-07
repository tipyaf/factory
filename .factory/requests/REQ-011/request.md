---
format: 1
id: REQ-011
type: feature
title: Review step
wave: W1
components: [kernel]
rules: [CODE-002, CODE-003, CODE-004, TST-001, TST-002, TST-004, TST-005]
---
## Need
Green proves the story's tests pass; it does not prove the code survives what the tests did not imagine. Design section 01, build step 4, and ADR-0017: a reviewer, once per story, tries to break the code and proves each bug by a run; each proven bug gets a failing test by the test author and a fix by the developer, in one round, never more. Lot 1.3b, second part of lot 1.3 (split because disputes and review together exceed 8 stories).

## Scope
- Reading the review file (`docs/bootstrap/02-spec-format.md`, Agent output files).
- Replaying each finding's proof and classifying the findings.
- `fx story review`: the reviewer runs once after green.
- `fx story fix`: the fix round, test author then developer.
- Commit order, `build` gate and `fx story run` with the review.

## Out of scope
- Comparing delivered screens with mockups (no UI before W4).
- A second review or a second fix round (ADR-0017).
- Disputes during the fix round: a wrong fix-round test stops the story as `stuck`.

## Stories
- S-1 — Read the review file
- S-2 — Classify findings by their replayed proof
- S-3 — The reviewer runs once after green
- S-4 — The fix round
- S-5 — Landing and fx story run with the review

## Notes
Depends on REQ-006 to REQ-009 (the reviewer playbook is REQ-007/S-7; commit order and fingerprints already know dispute commits). `REQ-010` is skipped as an ID: it is reserved for test fixtures. New step records: `review` with `findings`, each finding with its fields and its `class` (`fix`, `advisory`, `unproven`); `review_red` with `fingerprints` of every file under the test folder; `review_fixed`. New defect kinds: `review_failed`, `review_red_failed`. The reviewer's run uses the `reviewer` agent settings (`project.yaml`, ADR-0063). Proof commands are run by the script with `sh -c` from the story worktree, with a timeout of 120 seconds.
