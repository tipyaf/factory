---
format: 1
id: REQ-040
type: bug
title: The fix round replays a proof that names the story worktree on the replay worktree and keeps its output, test segments end after a regex literal, and landing allows the review commits of superseded rounds
wave: W2
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Kernel hotfix request of ADR-0067 for the three defects that parked REQ-035/S-5 and REQ-034/S-1 on 2026-12-15 (coordination log 10:10Z, 10:31Z and 10:38Z; orchestrator brief of 11:45Z).

- **REQ-035/S-5, a fix-round proof that names the story worktree fails on the replay worktree.** REQ-039/S-2 replays the proofs of a fix round in a detached worktree beside the story's (`<worktree>.proofs`, `replayOnReviewedTests`, `src/loop/review.ts:53`), in the story-loop sandbox, which reads that worktree and the dependencies but not the home folder (`runSandboxed`, `src/loop/sandboxed.ts:162`; `commandSandbox`, `src/story/sandbox.ts`). The reviewer's proof imports the code it checks by the story worktree's absolute path (`const K = "/Users/…/factory-b035.worktrees/REQ-035-S-5/packages/kernel"`, `factory-handoffs/REQ-035-S5-replay/proof.sh`). In the replay that path is under the hidden home folder: the import fails with `ERR_MODULE_NOT_FOUND` and the proof exits 1, whatever the code. The round stopped twice with a `stuck` defect `GREEN_CHECK_FAILED` "review proofs fails" (10:31:40.152Z, diagnosis `environment`), while the same proof exits 0 by hand on the same staged tree (`proof-run1.out`, `proof-run2.out`). Reproduced on 2026-12-15: `runSandboxed("sh -c", [proof], <other folder>, { root: factory-b035 })` exits 1 with `ERR_MODULE_NOT_FOUND`; the same proof with the path changed to a copy of the staged tree, run in that copy, exits 0 and prints `ok: true alerts: [{"alert":"hard_band","detail":"run …, turn 2, size 95000"}]`. The defect record keeps only `review proofs fails`: the diagnosis could not tell the two cases apart ("The check output shows only the exit code").
- **REQ-034/S-1, a regex literal ends a test segment early or late.** `callEnd` (`src/check/coverage.ts:77-111`) finds where an `it(`/`test(` call ends; it skips strings, templates and comments but knows no regex literal. Line 242 of `packages/kernel/test/integration/story/request-check.test.ts`, `expect(…).toMatch(/^\.factory\/state\//);`, reads `//);` as a line comment, so the first `REQ-034/S-1/AC-4` segment runs 70 lines over the tests after it. The fix round's test author added tests after it, `roundTestEdits` (`src/story/fix.ts:186`) saw that segment change and stopped the round: `defect` `review_red_failed`, `ROUND_TEST_CHANGED` "the existing test "REQ-034/S-1/AC-4 …" was changed" (10:37:33.307Z).
- **REQ-034/S-1, landing counts the review commit of a superseded round as a second review.** `fx story retry --cause …` withdrew the first review (`review_superseded`, 10:03:49.321Z, `source: retry`); REQ-036 keeps that round's commits on the story branch by design. The new round committed its own `test(REQ-034/S-1): review`, so the branch held red, green, review (`3e04f17`), `dispute 1` (`f04460a`), review (`e453c77`) and review fix (`ee3073d`), and `checkCommitOrder` (`src/story/land.ts:44-88`) refused `COMMIT_ORDER` "`e453c77` … is a second review commit" (coordination log 10:10Z; the branch is the tag `backup/REQ-034-S-1-commit-order` of the clone `factory-b034`).

## Scope
- S-1: the fix round replays a proof that names the story worktree by its absolute path with that path changed to the replay worktree's, and a `stuck` defect keeps the tail of the failed checks' output, the proofs' output included. This is what unblocks REQ-035/S-5.
- S-2: a regex literal inside a test call neither ends nor extends the call's segment; a division stays a division. This is what unblocks the fix round of REQ-034/S-1.
- S-3: the commit-order check of landing does not count the review commits of the rounds before the story's latest `review_superseded` as a second review, and stays strict after it. This is what unblocks the landing of REQ-034/S-1.

## Out of scope
- A reviewer rule against absolute paths in proofs (`playbooks/reviewer.md`): S-1 makes such proofs work; the playbook is unchanged.
- The sandbox profile and `proofEnv` (`src/story/sandbox.ts`, `src/engine/env.ts`): unchanged; the replay worktree stays the only worktree the replay reads.
- Regex literals inside a template literal's `${…}` (`expressionEnd`, `src/check/coverage.ts:43`): not met in a test file so far; unchanged.
- Rewriting any line of `.factory/state/` or any story branch: the parked branches and records stay as they are.
- The open defects and parked worktrees of REQ-035/S-5 and REQ-034/S-1: the orchestrator resumes them after the merge (ADR-0067 rules 7 and 8).

## Stories
- S-1 — The fix round replays a proof that names the story worktree on the replay worktree, and a stuck defect keeps the checks' output
- S-2 — A regex literal in a test call does not move the end of its segment
- S-3 — Landing does not count the review commits of superseded rounds as a second review

## Notes
**Count of stories.** ADR-0067 rule 3 asks for one story per hotfix request. This request holds one story per defect, each unblocking one parked step on its own, as the orchestrator's brief of 2026-12-15 11:45Z grouped them; precedents REQ-034, REQ-036 and REQ-039. One request and one PR keeps one full suite, one CI run and one merge into the parked lots' branches. The specs go to `main` through their own PR, not through `fx spec amend` (rule 4), the deviation already decided for REQ-034, REQ-036 and REQ-039.

**Root causes checked in the code.** S-1: the brief named environment differences (`TMPDIR`, `PATH`, the sandbox, quoting, the absolute path, the timeout); the cause is the absolute path of the story worktree, which the replay sandbox does not read (reproduction in Need). `TMPDIR` and `node` work in the replay: the probe wrote `$TMPDIR/probe` and ran with exit 0 once the path named the folder it ran in. S-2 and S-3: as the brief says (`testSegments` of the parked test file gives a 70-line AC-4 segment; the backup branch holds the two review commits).

**Overlap** (ADR-0067 rule 7), checked on 2026-12-15 with `git diff <merge base> <branch> --name-only`: `fx/REQ-034/integration` (`aac9e0b`, clone `factory-b034`) and `fx/REQ-035/integration` (`c677097`, clone `factory-b035`) change none of the predicted files but one: `fx/REQ-035/integration` changes `src/story/steps.ts` (new step names and context fields), where S-1 adds one field next to `problems` (merges keep both). REQ-035/S-5 itself changes `src/engine/*`, not these files. Inside this request the stories share no file: S-1 `src/loop/review.ts`, `src/loop/green.ts`, `src/loop/diagnose.ts`, `src/story/review.ts`, `src/story/steps.ts`; S-2 `src/check/coverage.ts`; S-3 `src/story/land.ts`, `src/loop/land.ts`.

**Fail before the code.** Each AC fails on `origin/main` (`4de276b`) and on the two parked integration branches, which hold no part of the fix; each story's Notes say how.

**Size.** S-1: five source files, one helper and two small edits, two integration ACs, about 3 USD of build. S-2: one source file, one unit AC with three cases and one unit AC on `roundTestEdits`, about 2 USD. S-3: two source files, one unit AC and one integration AC, about 3 USD. Plus the specs gate runs. Each under the 5 USD story cap (ADR-0066).
