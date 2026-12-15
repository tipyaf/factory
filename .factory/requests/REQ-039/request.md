---
format: 1
id: REQ-039
type: bug
title: A restarted story is reviewed again, the fix round replays the review proofs on the reviewed tests, and the green checks read only the story's change
wave: W2
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Kernel hotfix request of ADR-0067 for the defects that parked REQ-035, REQ-027 and REQ-034 (coordination log, orchestrator DECISIONs of 2026-12-15T01:37:32Z, 01:57:09Z and 07:58Z).

- **REQ-035/S-5, a restarted story inherits the old attempt's review.** After a spec amendment the story was restarted by hand from the integration tip (coordination log 01:20Z: backup tag, worktree and story branch removed, `fx story retry --cause spec`, run again). On the new branch the run wrote a new `started` (2026-12-15T01:20:48.912Z), `red` (01:33:39.751Z) and `green` (01:36:40.944Z), then skipped the review ("review record found") and the fix round ("review closed"), because the `review` (01:14:53.303Z), `review_red` (01:17:18.270Z) and `review_fixed` (01:19:41.440Z) records of the deleted branch still count (`currentReview`, `src/story/review.ts:167-172`; `reviewClosed`, `:175-181`; `roundCommitProblems`, `src/story/land.ts:135-142`). Landing refused `STORY_BRANCH_MOVED` ("`test(REQ-035/S-5): review`" is not on `fx/REQ-035/S-5`, coordination log 01:37Z) and `fx story review` answers `REVIEW_DONE`.
- **REQ-027/S-5, review proofs that cut a test file by line range.** The three `fix` findings of the review (2026-12-15T01:32:47.092Z) prove their bugs with probes built from `sed -n 1,109p packages/kernel/test/integration/story/acceptance-fix.test.ts`. The fix round's test author then changed that file (review commit `5a0e7ea`), and every replay of the proofs after the developer's commit (`openProofs`, `src/loop/green.ts:132`) ends in a parse error: `stuck` defects `GREEN_CHECK_FAILED` "review proofs fails" at 01:47:01.766Z and, after one `fx story retry --cause kernel`, at 01:56:51.191Z. Both diagnoses (cause `test`) say the code fixes the three findings and the proofs pass when run on the test file as it was at review time.
- **REQ-034/S-1, the forbidden-pattern check reads the integration branch's changes as the story's.** The green step diffs the story worktree against the integration branch's tip (`git diff <integration branch>`, `src/loop/green.ts:53`), not against the story's merge base. `fx/REQ-034/S-1` starts from an old `main` (`41323a5`); `fx/REQ-034/integration` (`d398385`) then took `main` `829f568`, which deleted `docs/analyses/*` and `docs/bootstrap/reviews/W2-review-draft.md`. Four prose lines of those files (`adr-implementation-map.md:31`, `override-register.md:53`, `test-durations.md:64`, `W2-review-draft.md:56`) counted as added by the story and matched a forbidden pattern: `stuck` defect `GREEN_CHECK_FAILED` "forbidden patterns fails" at 2026-12-15T07:58:01.021Z, diagnosis `environment`. The reviewer's diff is built the same way (`src/loop/review.ts:69`).

## Scope
- S-1: the review, the fix round and landing read only the records of the story's current attempt, the ones from its latest `started` record on. This is what unblocks REQ-035/S-5.
- S-2: the fix round replays the review proofs on the round's commit with the component's test folder as it was when the story was reviewed (its last green commit), so a proof never depends on test files the round changed. This is what unblocks REQ-027/S-5.
- S-3: the forbidden-pattern check of the green step and the reviewer's diff read the story's change from the merge base of the story and its integration branch, so changes the integration branch made after the story started never count as the story's. This is what unblocks REQ-034/S-1.

## Out of scope
- **A spec retry that runs the red again** (the third item of the 01:57:09Z DECISION; REQ-035/S-5 at 01:06Z, REQ-037/S-2's planned amendment): no story here, see Notes. `planRun` (`src/story/run.ts:6-10`) and `fx story retry` are unchanged.
- The `fx story restart` command and the `liveSteps` view of REQ-034/S-2 (specified, not built): unchanged; S-1 is written to agree with them.
- Rewriting any line of `.factory/state/`: the old attempt's records stay in `steps.jsonl`.
- The reviewer playbook and the review-time replay of the proofs (`reviewStep`, `src/loop/review.ts:88`): unchanged.
- The open defects and the parked worktrees of REQ-027/S-5, REQ-035/S-5, REQ-037/S-2 and REQ-034/S-1: the orchestrator resumes them after the merge (ADR-0067 rules 7 and 8).

## Stories
- S-1 — A restarted story is reviewed again: the loop reads only its current attempt's records
- S-2 — The fix round replays the review proofs on the tests the review saw
- S-3 — The green checks and the review read only what the story changed, not what its integration branch changed since

## Notes
**Count of stories.** ADR-0067 rule 3 asks for one story per hotfix request. This request holds one story per defect, each unblocking one parked lot on its own, as the orchestrator's DECISION of 2026-12-15T01:57:09Z grouped them ("Kernel hotfix REQ-039 scope") and its DECISION of 07:58Z added S-3 (REQ-034 parked at S-1); precedents REQ-034 and REQ-036. One request and one PR rather than two keeps one full suite, one CI run and one merge into the parked lots' branches. The specs go to `main` through their own PR, not through `fx spec amend` on an integration branch (rule 4), the deviation already decided for REQ-034 and REQ-036.

**Why the spec retry that redoes red has no story.** A story branch holds one red commit (`checkCommitOrder`, `src/story/land.ts:43-80`), so tests derived again from an amended spec need a new branch from the integration tip, which is exactly `fx story restart` of REQ-034/S-2 (backup tag, worktree and branch removed, a `restarted` record, then `fx story run` runs the red again). An amendment commits on the integration branch (`commitAmendment`, `src/loop/amend.ts`), so after it the integration tip is no longer in the story and the restart is not refused (`RESTART_NOTHING`). Until REQ-034/S-2 lands, the hand restart REQ-035/S-5 used (backup tag, `git worktree remove`, `git branch -D`, `fx story retry --cause spec`, `fx story run`) works once S-1 has landed: it was S-1's defect, not the hand steps, that stopped it. A second mechanism in `fx story retry` would duplicate REQ-034/S-2 in other files. Under rule 3 ("the parts that do not unblock the loop wait for a lot") this item waits for REQ-034/S-2. REQ-037/S-2 resumes with an amendment and that restart.

**Overlap** (ADR-0067 rule 7), checked on 2026-12-15 with `git diff origin/main...<branch> --name-only`: `fx/REQ-027/integration` (`83ec8a7`), `fx/REQ-035/integration` (`a25ca68`) and `fx/REQ-037/integration` (`75cf0f7`, clone `factory-b037`) change none of the source files of S-1 and S-2. S-3 adds `src/loop/story-tests.ts`; `src/loop/green.ts` and `src/loop/review.ts` are shared with S-1 and S-2 on other lines. `fx/REQ-034/integration` (`d398385`) holds `main` `829f568` and no part of the fix. REQ-035 changes `src/story/steps.ts`, which this request does not touch. REQ-034/S-2 (not built) predicts `src/story/steps.ts` and `src/state/steps.ts`, not these files.

**Fail before the code.** Each AC fails on `origin/main` (`829f568`) and on the four parked integration branches, which hold no part of the fix.

**Size.** S-1: five source files, small edits, one unit AC and one integration AC, about 3 USD of build. S-2: two source files, one integration AC with two cases, about 3 USD. S-3: three source files, one small helper and two call sites, one integration AC with three cases, about 3 USD. Plus the specs gate runs. Each under the 5 USD story cap (ADR-0066).
