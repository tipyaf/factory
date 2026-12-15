---
format: 1
id: REQ-041
type: bug
title: Kernel hotfix of the recurring blocker classes - dispute files, stuck reviews, story cost cap, it.each titles and fix-round tests
wave: W2
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Kernel hotfix request of ADR-0067 for the kernel defect classes that blocked W2 builds again and again (proposal P-28, approved by the user on 2026-12-15). The W2 timing analysis of 2026-12-15 measured 238 h elapsed for 18 h of agent work: 60 h of the 85 h of build time was waiting on blocked stories, and red was retried in 28 % of the stories. Standing rulings R1, R2, R3 and R5 (`factory-handoffs/standing-rulings.md`) work around four of these classes by hand; this request removes them, with the same quality bar (fail-before tests, no gate weakened).

Evidence: the `defect` records of `.factory/state/steps.jsonl` on `origin/main`, every `fx/*/integration` branch and the build clones `factory-b0nn`, from 2026-12-13 on, and the coordination log.

- **Invalid developer dispute files: 8 `stuck` defects "dispute file fails" on 5 stories** (REQ-026/S-6, REQ-027/S-3, REQ-035/S-5, REQ-037/S-3, REQ-039/S-2). `readKeys` (`src/story/dispute.ts:40-75`) drops the YAML parser's error and says only "the file is not a YAML mapping", with no line; a `criterion` written as the AC ID followed by words is refused; on an attempt with an invalid dispute file the green checks are not run (`src/loop/green.ts:120`), so the developer sees nothing else; the `stuck` defect then names `GREEN_CHECK_FAILED` "dispute file fails", not what was wrong; `playbooks/developer.md` lists the keys with no example. Observed causes: a `criterion` that was a sentence, and text that did not parse (coordination log 2026-12-15 01:00Z, 08:44Z, 12:23Z).
- **A review that cannot be replayed has no way out: 9 `stuck` defects "review proofs fails" on 5 stories** (REQ-022/S-2, REQ-027/S-5, REQ-030/S-6, REQ-034/S-1, REQ-035/S-5; REQ-039 and REQ-040 fixed two causes). REQ-030/S-6 (coordination log 20:23Z-20:57Z): the reviewer left `.fx/proofs/arch-checklist-missing.test.ts` and `.fx/proofs/vitest.config.ts` in the story worktree; `.fx` is in the worktree's git exclude (`src/loop/start.ts:67-72`), so `discardLeftovers` (`git clean -fd`) never removes them, ESLint lints them (`eslint.config.js` does not ignore `.fx/**`) and the green check stopped `CHECK_OUT_OF_REACH`; the replay worktree has no `.fx`, so the proof failed there. The code handled the finding, but only `fx story retry --cause spec` withdraws a review (`src/story/retry.ts:38`), which records a false cause; with any other cause the review stays current and `fx story review` answers `REVIEW_DONE`. REQ-027/S-5: proofs cut a test file with `sed -n 1,109p`, broken once the fix commit moved its lines (01:47Z).
- **The story cost cap counts the specs gate and earlier attempts** (REQ-028 12:21Z, REQ-035/S-5 01:21Z, REQ-034/S-1 10:11Z and 15:15Z, standing ruling R1). `checkCostCaps` (`src/measure/caps.ts:26-37`) sums every run of the target: the specs-gate verifier runs (`step: "verify"`, `src/cli/commands/gate.ts:163`) and the runs of attempts before a restart. REQ-028/S-6 had 5.71 USD of specs gating against a story cap of 5 before its build started; its re-gate was refused `VERDICT_INVALID`.
- **`it.each` titles are not read: 3 `RED_AC_UNCOVERED` refusals of REQ-035/S-7** (15:51Z, 16:01Z; story parked). `namesCriterion` (`src/story/red.ts:41-42`) and `CALL` (`src/check/coverage.ts:19`) want `(` right after `it`/`test`, so `it.each([...])("REQ-035/S-7/AC-2 …", …)` names no criterion, although the runner's titles do.
- **Fix rounds refuse edits of existing tests that no prompt forbids: 6 `review_red_failed` defects `ROUND_TEST_REMOVED`/`ROUND_TEST_CHANGED` on 4 stories** (REQ-030/S-3 twice, REQ-037/S-2 twice, REQ-034/S-1 twice). `roundTestEdits` (`src/story/fix.ts:187-236`) refuses a renamed, merged or edited test; `playbooks/prompts/fix-red.md` does not say so, and `playbooks/test-author.md:25` tells the author to update existing tests. REQ-030/S-3: the round merged the two committed AC-1 tests into one with a new title, twice (17:44Z).

## Scope
- S-1: an invalid dispute file is reported with the parser's line and column, a criterion that starts with the AC ID is accepted, the other green checks still run on that attempt, the `stuck` defect names `DISPUTE_INVALID`, and the developer playbook shows a valid example.
- S-2: `fx story retry --new-review` withdraws the current review with a recorded reason for any cause; the reviewer's scratch under `.fx/proofs` is removed and never linted; the reviewer playbook asks for self-contained proofs without line ranges.
- S-3: the story cost cap counts the build runs of the story's current attempt; the request cap still counts everything.
- S-4: `it.each`/`test.each` titles name criteria for the red gate, the coverage check and test segments.
- S-5: the fix round's test author is told that existing tests stay as they are, and the refusals say what to do instead.

## Out of scope
- Spec retry that does not redo red (`src/story/run.ts:6-9`, candidate 5 of the brief): `fx story restart` (REQ-034/S-2) re-runs red on a fresh branch once `fx spec amend` has moved the integration tip; no story here.
- Land `MERGE_CONFLICT` on union-type additions and leftovers of interrupted runs (candidate 7): 2 occurrences, handled by standing rulings R3 and R4; an automatic merge of source conflicts is a design change, not a hotfix. Proposed for a later request.
- Redacting the home folder in defect `output` and `diagnosis` (candidate 8, verify-#125 LOW-5): blocks nothing. Proposed for a later request.
- The specs-gate verifier cost (candidate 9): since 2026-12-15 12:00Z the verifier is 9 % of the spend (8.4 of 95 USD, runs of `origin/main`, the integration branches and the build clones), under the 20 % criterion C4 of the decision watch; before it was 48 %. No story.
- Rewriting any line of `.factory/state/` or any parked branch.

## Stories
- S-1 — An invalid dispute file says where it is wrong, and does not hide the other checks
- S-2 — A stuck review can be withdrawn with a recorded reason, and the reviewer's scratch never reaches the checks
- S-3 — The story cost cap counts the build runs of the story's current attempt
- S-4 — it.each and test.each titles name acceptance criteria
- S-5 — The fix round's test author keeps the existing tests and is told why

## Notes
**Count of stories.** ADR-0067 rule 3 asks for one story per hotfix request. This request holds one story per defect class, as the orchestrator's brief of 2026-12-15 21:35Z asks (4 to 6 classes), precedents REQ-034, REQ-036, REQ-039 and REQ-040. The stories share no source file and depend on none of the others. The specs go to `main` through their own PR (rule 4), as for REQ-039 and REQ-040.

**Ranking.** By `defect` records since 2026-12-13: dispute file 8, review proofs 9 (5 of them before REQ-039/REQ-040), fix-round test edits 6, `it.each` 3; cost caps by coordination-log blocks (4) and standing ruling R1. Dropped: see Out of scope.

**Overlap** (ADR-0067 rule 7), checked on 2026-12-15 with `git diff <merge base> <branch> --name-only`: `fx/REQ-030/integration` (`47a43a0`, clone `factory-b030`, not pushed) changes `src/measure/caps.ts` lines 27-29 (request spend counts the request-level target; a request-level target is not checked against the story cap), next to the line S-3 changes: a merge needs a hand resolution that keeps both. It also changes `src/story/steps.ts` and `src/story/prompts.ts`, which no story of this request changes (S-2 writes the existing `review_superseded` record with the existing source `retry`; S-5 changes the `fix-red.md` template, not `prompts.ts`). REQ-038 (`scripts/`, `.github/workflows/ci.yml`) changes none of these files. Inside this request: S-1 `src/story/dispute.ts`, `src/loop/green.ts`, `src/story/green.ts`, `playbooks/developer.md`; S-2 `src/story/retry.ts`, `src/loop/run.ts`, `src/cli/commands/story.ts`, `src/loop/review.ts`, `src/loop/discard.ts`, `eslint.config.js`, `playbooks/reviewer.md`; S-3 `src/measure/caps.ts`, `src/engine/claude-code-run.ts`, `src/loop/restart.ts`; S-4 `src/check/coverage.ts`, `src/story/red.ts`; S-5 `playbooks/prompts/fix-red.md`, `src/story/fix.ts`.

**Fail before the code.** Each AC fails on `origin/main` (`d44d3ac`); each story's Notes say how.

**Size.** Each story about 2 to 4 USD of build, under the 5 USD story cap (ADR-0066).
