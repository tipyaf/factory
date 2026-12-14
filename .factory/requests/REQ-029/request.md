---
format: 1
id: REQ-029
type: bug
title: A fix round counts an assertion added to an existing test, and keeps existing tests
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
- Nothing else changes in S-1's round: which files are looked at (the test files this run changed under the component's `test/` folder), what the red gate refuses, how a finding is closed or sent to the developer, and what `test_tampering` compares.
- S-2, the guard that goes with it (FIX-62): the fix round's test author can no longer delete an existing test file or test, nor change an existing test that does not fail and name a finding's criterion (`ROUND_TEST_REMOVED`, `ROUND_TEST_CHANGED`, before the round's commit and its `review_red` record); a moved test file is a deleted one, a commit made by the author is undone so that the baseline is the tip before its pass, and the existing tests a round did change, with the support files it touched (changes outside the test calls, which are not refused), are recorded in that record and listed in the request's pull request body.
- S-3, the branch check that makes S-2's baseline and the landing hold (FIX-70): an agent that switches or detaches `HEAD` in the worktree no longer moves a round's commits off the story branch unseen; the story lands only when its worktree is on its branch and the branch holds the round's commit (`STORY_BRANCH_MOVED`), and a developer or fix-round author step stops with the defect `branch_moved`. This also closes the developer step's own hole.

## Out of scope
- The test author deleting or weakening an existing test inside a fix round: S-2 (before it, nothing detected it: `test_tampering` compares the test files with the latest `red`, `review_red` or accepted `ruling` record, and the round's own `review_red` record is taken after the author's edits, `loop/fix.ts:175-176`). S-1 alone does not widen the gap: a changed test is judged, not ignored.
- An assertion added **outside** the text of the `it(`/`test(` call it tests (a shared helper, a `beforeEach`, a top-level table or constant): the call's text is unchanged, so the test is still dropped and the round still stops with `PROOF_STILL_FAILS`, exactly as today. The author adds a new test, or the assertion inside the call.
- Telling the test author, in `playbooks/prompts/fix-red.md`, that it may add an assertion to an existing test: the author already does, which is how the defect was met.
- A finding's own files: a finding has no file (`Finding`, `story/review.ts:8-14`: title, severity, criterion, rule, proof). The round is already scoped to the test files changed in the worktree, so a test of an untouched file is never a candidate.
- Test titles built with `test.each` or an interpolation that does not start with an AC id: `testTitles` already leaves them out, and they stay counted as new, as today.

## Stories
- S-1 — A fix round counts a test whose body changed
- S-2 — A fix round keeps the existing tests, and shows what it changed
- S-3 — The story lands only from its own branch, with the round's commits

## Notes
Three stories, S-2 after S-1 and S-3 after S-2: the hotfix lane of ADR-0067 asks for one story (rule 3), and S-2 is the guard of the loophole the hotfix would otherwise leave (FIX-62, the verifier's finding on #102), asked for by the orchestrator on 2026-12-14. Type `bug`, component `kernel` (rule 2). Evidence of the defect: the defect records of REQ-026/S-2 (`review_red`, `PROOF_STILL_FAILS`, twice) and the fail-before-code of S-1's ACs, each shown against `main`.

Rule 7 (the stopped lot takes `main`), checked on 2026-12-14 against `git diff origin/main...fx/REQ-026/integration --name-only` (64 files since S-3 landed): one overlap, `packages/kernel/src/loop/fix.ts` (0ddd77e, `feat(REQ-026/S-3): green`, line 80: `redLint(...)` gets `context.root`). S-1 changes the `roundResults` call at line 74 and S-2 adds to the gate's returned problems at line 83 and to the author's loop (lines 155-176), in the same file: a scratch merge of S-1's change into the integration branch auto-merges (verifier, #102), S-2's lines are closer to line 80, so a textual conflict is possible; if it happens it is resolved by hand keeping both sides' lines, with no new code (rule 7). The three other kernel files of S-1 and the files of S-2 (`story/steps.ts`, `story/pr-body.ts`, `loop/request-pr.ts`) are in no file of that diff. `story/steps.ts` is also changed by REQ-028/S-5 (`StepRecord` gains `files?`, not built yet): both add a field to the same interface, so the merge may need both lines kept. Re-check at the integration tip before the build: REQ-026's S-6 to S-8 are still running.

Size: S-1 about 2.4 USD (`docs/bootstrap/03-waves.md`, estimate of a code story); S-2 about 4 USD (five files, nine ACs), under 5 USD; S-3 about 3 USD (six files, five ACs).

Integration tests drive `fx story fix` with `withStoryRepo`, `fakeClaude` and the helpers of `packages/kernel/test/support/story-repo.ts`; the fixture story is `REQ-010/S-1`, reserved for fixtures.
