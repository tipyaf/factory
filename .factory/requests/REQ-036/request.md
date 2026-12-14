---
format: 1
id: REQ-036
type: bug
title: A spec retry or a spec amendment supersedes the story's review, and the loop reviews it again
wave: W2
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Kernel hotfix request of ADR-0067 for **FIX-103** (coordination log, 2026-12-14T23:49Z and the orchestrator's DECISION of 23:50:21Z), met while building REQ-034.

REQ-034/S-1 is stopped. Its review (`steps.jsonl`, `review` record of 2026-12-14T23:35:44.990Z) holds one `fix` finding whose proof exits 0 only if `stateOnlyCommit` accepts an append to a tip without its final line feed; AC-1 of that story requires the opposite. The developer asked question Q-1, the answer took AC-1's side, `fx spec amend REQ-034/S-1` added AC-1 case (f) and re-gated S-1 and S-2 (`amendments.jsonl`), and `fx story retry REQ-034/S-1 --cause spec` ran twice. Every later `fx story run` still skips the review ("review record found"), and the fix round replays the old proof and stops with a `stuck` defect `GREEN_CHECK_FAILED` "review proofs fails" (`defect` records of 23:43:06.959Z and 23:48:43.357Z; the verifier's diagnosis names the cause `spec`, then `test`). The kernel has no record that withdraws a review:
- the review runs only while the target has no `review` record at all (`hasStep`, `src/loop/review.ts:61`, `src/loop/run.ts:83`, `src/story/run.ts:40`);
- the fix round and its closing rule read the target's latest `review` record whatever came after it (`fixFindings`, `src/story/fix.ts:9-14`; `reviewClosed`, `src/story/review.ts:167-173`; `planFixRound`, `src/story/fix.ts:129-136`);
- `fx spec amend` writes an amendment and specs gate records only (`amendSpec`, `src/loop/amend.ts:101-144`), and `fx story retry --cause spec` an override and an overridden gate record only (`planRetry`, `src/story/retry.ts:24-41`; `retryStory`, `src/loop/run.ts:129-146`).

## Scope
- S-1: a new append-only step record `review_superseded` withdraws the target's current review. The review then runs again, the fix round reads only the current review, and `fx story retry <target> --cause spec` writes the record when the target has a current review. This is what unblocks REQ-034/S-1.
- S-2: `fx spec amend` writes the same record for each story it re-gates that has a current review and has not landed, in the same commit as its amendment.

## Out of scope
- Editing, deleting or rewriting any line of `steps.jsonl`: the superseded review stays in the file, and so do its findings and the fix round records that followed it.
- Taking back the commits of a superseded review's fix round (`test(<target>): review`, dispute commits): they stay on the story branch. Their tests passed the red gate or a ruling, and the integrity check still holds them.
- The `advisory` findings of the request's debt (`advisoryFindings`, `src/check/debt.ts:11-20`) and the round commit check of landing (`roundCommitProblems`, `src/story/land.ts:135-142`): unchanged. A superseded review that is followed by a new one is no longer the latest; a story cannot land without a current review.
- `fx story retry` with any cause other than `spec`, `fx gate override`, and the `fx story restart` command of REQ-034/S-2 (not built): unchanged.
- The uncommitted change in the REQ-034/S-1 worktree: the person decides what to do with it before the next run (see Notes).

## Stories
- S-1 — A spec retry supersedes the story's review, and the loop reviews it again
- S-2 — A spec amendment supersedes the reviews of the stories it re-gates

## Notes
**Count of stories.** ADR-0067 rule 3 asks for one story per hotfix request, and ADR-0056 asks for 3 to 8 stories per lot; the hotfix lane overrides the lot size (ADR-0067). This request has two stories, an exception authorised by the orchestrator's brief for FIX-103 (2026-12-15, "1 to 2 stories"): S-1 alone unblocks REQ-034/S-1 (its amendment is already recorded, so only the retry path can supersede its review), and S-2 closes the same hole for the next amendment. The specs go to `main` through their own PR, not through `fx spec amend` on an integration branch (ADR-0067 rule 4): the same deviation as REQ-034, decided by the orchestrator for the hotfix lane.

**How REQ-034/S-1 resumes** once this request has landed on `main`, `main` has been merged into `fx/REQ-034/integration` (ADR-0067 rule 7) and the main checkout runs the new kernel: `fx story retry REQ-034/S-1 --reason "<text naming REQ-036 and its PR>" --cause spec` clears the open `stuck` defect and appends `review_superseded`; `fx story run REQ-034/S-1` then reviews the story against the amended spec (AC-1 case f included). The REQ-034/S-1 worktree holds a staged change to `packages/kernel/src/story/state-commit.ts` that no commit holds; the reviewer reads `git diff fx/REQ-034/integration` in the worktree (`src/loop/review.ts:67`), which includes it. The orchestrator decides before that run whether it stays.

**Overlap** (ADR-0067 rule 7): `src/story/steps.ts` is also predicted by REQ-034/S-2 (the `restarted` step and `liveSteps`) and by earlier requests; a merge keeps both lines. REQ-034/S-2's live view hides a `review_superseded` record written before a `restarted` one, which is consistent: a restart drops the whole old attempt. No other file of this request is predicted by REQ-034 or REQ-035.

**Size.** S-1: about 3.5 USD of build (eight source files, small edits, three unit ACs and one integration AC); S-2: about 2.5 USD (three files, one unit AC, one integration AC); plus the specs gate runs. Both under the 5 USD story cap (ADR-0066).
