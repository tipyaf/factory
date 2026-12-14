---
format: 1
id: REQ-029
type: bug
title: A fix round counts an assertion added to an existing test
wave: W2
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Kernel hotfix of ADR-0067 for the defect logged as FIX-58 in `factory-coord.md` (2026-12-14T05:04Z), met by REQ-026/S-2.

The fix round of a story (`fx story fix`) asks the test author for tests that prove the review's findings. `roundResults` (`packages/kernel/src/story/fix.ts:20-27`) keeps, in each test file the round changed, only the tests whose **title** is not in that file at the story branch's last commit. A test author that proves a finding by adding an assertion to an existing test, which keeps its title, produces a round whose tests are all dropped: `fixRoundPlan` (`story/fix.ts:64-87`) then sees no failing test naming the finding's criterion and fails the round with `PROOF_STILL_FAILS`, although the gap is real and the new assertion fails on the current code. REQ-026/S-2 stopped twice that way (coordination log 05:01Z and 05:03Z, defect `review_red_failed`, round's cause `test`): the reviewer's regression case for AC-4 was added to an existing passing test. The story was finished by a recorded hand correction (decision 05:04Z; `fx story correct --cause kernel --commit 04a9c04`, landed 05:14Z) and lot 2.6's chain went on; the defect itself is still in `main`, so the next review of this kind stops a story again.

## Scope
- A fix round counts a test of a changed test file when its title is new **or** when its body is not the same text as the body of a test of that title at the story branch's last commit. The decision is made on the source text of each test call, by a function of `src/check/coverage.ts` beside `testTitles`.
- A test of an edited file whose body did not change is still not judged (REQ-024/S-4/AC-6): a failing or passing old test is not the round's.
- Nothing else changes in the round: which files are looked at (the test files this run changed under the component's `test/` folder), what the red gate refuses, how a finding is closed or sent to the developer, and what `test_tampering` compares.

## Out of scope
- The test author deleting or weakening an existing test inside a fix round. Today nothing detects it either: `test_tampering` compares the test files with the latest `red`, `review_red` or accepted `ruling` record, and the round's own `review_red` record is taken after the author's edits (`loop/fix.ts:175-176`). This request does not widen that gap (a changed test is now judged, not ignored: a weakened one passes and so cannot send a finding to the developer, as a new passing test does not today) and does not close it; closing it would add a before and after comparison of the round's test files, a story of its own.
- Telling the test author, in `playbooks/prompts/fix-red.md`, that it may add an assertion to an existing test: the author already does, which is how the defect was met.
- A finding's own files: a finding has no file (`Finding`, `story/review.ts:8-14`: title, severity, criterion, rule, proof). The round is already scoped to the test files changed in the worktree, so a test of an untouched file is never a candidate.
- Test titles built with `test.each` or an interpolation that does not start with an AC id: `testTitles` already leaves them out, and they stay counted as new, as today.

## Stories
- S-1 — A fix round counts a test whose body changed

## Notes
One story, the hotfix lane of ADR-0067 (rule 3: one story; rule 2: type `bug`, component `kernel`). Evidence of the defect: the defect records of REQ-026/S-2 (`review_red`, `PROOF_STILL_FAILS`, twice) and the fail-before-code of S-1's ACs, each shown against `main`.

Rule 7 (the stopped lot takes `main`): the predicted files of S-1 (`src/story/fix.ts`, `src/loop/fix.ts`, `src/check/coverage.ts`) are in no file of `git diff main...fx/REQ-026/integration --name-only` (40 files, checked 2026-12-14 at the integration tip): the merge of `main` into REQ-026's integration branch has no source conflict to expect. The lot's own S-2 is landed; the lot is not waiting on this hotfix, which stops the next story that meets the defect.

Size: one code story, about 2.4 USD (`docs/bootstrap/03-waves.md`, estimate of a code story), under the 5 USD of the brief; three integration-level and two unit-level ACs.

Integration tests drive `fx story fix` with `withStoryRepo`, `fakeClaude` and the helpers of `packages/kernel/test/support/story-repo.ts`; the fixture story is `REQ-010/S-1`, reserved for fixtures.
