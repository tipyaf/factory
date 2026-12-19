---
format: 1
id: REQ-046
type: bug
title: Kernel hotfix of the fix-round test budget - budget in the prompt, a clear stop when it is full, repair of a broken test, person host files and the diagnosis of agent tests
wave: W2
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Kernel hotfix request of ADR-0067 for the defect class that blocked six W2 stories in two days: a review fix round that cannot fit its tests in the story's test budget. Each case cost a spec amend, a re-gate of the story and of every later story (about 2 to 3 USD) and a retry; REQ-045 (lot 2.15) is parked on S-1 until this request merges (coordination log 2026-12-19 10:17Z). The standing ruling "test-budget deadlock: amend max_tests_per_ac 4 and retry" (`factory-handoffs/standing-rulings.md`) works around it by hand; this request removes the cause, with the same quality bar (fail-before tests, no gate weakened).

Evidence: the `defect` records of `.factory/state/steps.jsonl` in the build clones `factory-b031`, `factory-b032`, `factory-b044`, `factory-b045` and the coordination log 2026-12-18 20:46Z to 2026-12-19 10:17Z.

- **The fix round's test author does not know the budget: 6 cases.** REQ-031/S-3 (20:46Z), REQ-044/S-3 (21:19Z) and REQ-032/S-3 (10:01Z) stopped `RED_AC_UNCOVERED`: the finding's criterion already had 3 titles, the budget, and the round wrote none for it. REQ-044/S-4 (23:49Z) stopped `PROOF_STILL_FAILS` for the same reason, REQ-032/S-1 (09:18Z) `RED_AC_UNCOVERED`, REQ-045/S-1 (09:51Z, 10:16Z) `RED_OVER_BUDGET` twice: the second time the round added titles (AC-4 6, AC-3 5, budget 4) instead of repairing the one broken AC-3 test. `fixRedPrompt` (`src/story/prompts.ts:210-221`) and `playbooks/prompts/fix-red.md` give no budget and no count of the titles already committed, while `playbooks/test-author.md` says "Never write more tests per AC than the budget given in the prompt". The red gate of the round (`src/loop/fix.ts:47-89`) then refuses `RED_OVER_BUDGET` over all the story's test files, or `RED_AC_UNCOVERED` when no changed file names the finding's criterion (`src/story/red.ts:75-88`), after two paid attempts, and the defect does not say that the only way out is a spec amend.
- **A broken test cannot be repaired by the round.** `roundTestEdits` lets an existing test change only when it fails after the change (`mayChange`, `src/story/fix.ts:176-179`). REQ-045/S-1: the fix round of run 2 committed `test/integration/toolchain/linux-sandbox-probe-platform.test.ts:18`, a test that cannot pass (it expects the whole macOS list plus one file: 129 problems). Repairing it makes it pass, which is `ROUND_TEST_CHANGED`; the round of run 4 added titles instead, over the budget.
- **A person's commit of a host test trips the integrity check.** Host tests (`test/integration/host/`) are written by a person, never by an agent: every agent run in a worktree has the host folders read-only and protected (`src/engine/claude-code-run.ts:235-238`). Yet `checkIntegrity` (`src/loop/integrity.ts:26-32`) compares every file under `test/`, host files included, with the fingerprints of the latest `red` or `review_red` record. REQ-045/S-1 (10:06Z): the person commit that restored the `describe.runIf` form of `host/linux-sandbox-probe.test.ts` on the story branch would give `TEST_CHANGED` at the next `resumeRound` (`src/loop/fix.ts:129`) or developer run (`src/loop/green.ts:108`); the builder had to pay a new review (`fx story retry --new-review`) to get fresh fingerprints.
- **The diagnosis missed an agent test that can never pass.** REQ-045/S-1 run 3 (10:06Z): the fix round stopped `GREEN_CHECK_FAILED`; the diagnosis said "cause test: only a person can change the host file" and missed that the round's own test at `linux-sandbox-probe-platform.test.ts:18` could not pass for any code. `playbooks/prompts/diagnosis.md` asks for a cause and a recommendation, with no rule on failing tests.

## Scope
- S-1: the fix round's prompt gives the test budget and, for each finding's criterion, the count of titles already committed, and says what to do when it is full.
- S-2: a round refused because a criterion is full at the story branch tip records `FIX_BUDGET_FULL`, which names the criterion, the counts and `fx spec amend`.
- S-3: the round may repair an existing test that failed before the round, names a finding's criterion and whose file that finding's proof runs, even when it passes after the repair; any other changed test stays refused.
- S-4: the integrity check compares host test files with the story branch's last commit, not with the red fingerprints: a person's commit passes, an uncommitted change or deletion still does not.
- S-5: the diagnosis prompt asks to check every assertion of each failing test an agent wrote.

## Out of scope
- FIX-CANDIDATE (5), a test wrapped in `if (...) { it(...) }` that evades `DISABLED_TEST`/TST-003 (coordination log 09:34Z): a change of the test-rules check (`src/check/test-rules.ts`), which `fx/REQ-045/S-1` changes now; it blocks no build. Proposed for W3.
- Raising the default budget (3) or letting the round add one title over the budget: the budget stays a spec decision (ADR-0012); S-2 makes the stop clear and cheap to act on.
- Stopping the round before its second attempt: the second attempt gets the refusal and may change a failing test (S-1, S-3).
- Rewriting any line of `.factory/state/`, any parked branch, or the REQ-045 S-1 branch.

## Stories
- S-1 — The fix round's prompt gives the test budget and the titles already used
- S-2 — A fix round stopped by a full test budget says to amend the spec
- S-3 — The fix round may repair an existing test that failed before the round
- S-4 — A person's commit of a host test does not trip the integrity check
- S-5 — The diagnosis checks every assertion of a failing agent test

## Notes
**Count of stories.** ADR-0067 rule 3 asks for one story per hotfix request. This request holds one story per cause of the same class, as the orchestrator's brief of 2026-12-19 10:35Z asks (3 to 5), precedents REQ-040 and REQ-041. The specs go to `main` through their own PR (rule 4).

**Dependencies.** S-2 and S-3 depend on S-1, and S-3 on S-2: all three change `src/loop/fix.ts`, S-2 and S-3 change `src/story/fix.ts`, and S-3 changes `playbooks/prompts/fix-red.md` after S-1. S-4 and S-5 depend on none. Every story sets `test_budget: { max_tests_per_ac: 4 }` (standing ruling value): this build runs on the kernel it fixes, so a full budget would hit the very deadlock it removes.

**Overlap** (ADR-0067 rule 7), checked on 2026-12-19 with `git diff <merge base> <branch> --name-only` on `packages/kernel/src` and `packages/kernel/playbooks`: `fx/REQ-032/integration` (`a8fa2d4`, clone `factory-b032`, build running) changes `src/story/prompts.ts` in other functions (design verdict) than `fixRedPrompt`, which S-1 changes: a merge keeps both sides. `fx/REQ-045/S-1` (clone `factory-b045`, parked) changes none of the files of this request; once this request is on `main`, REQ-045 merges it into its integration branch before its retry. Inside this request: S-1 `playbooks/prompts/fix-red.md`, `src/story/prompts.ts`, `src/loop/fix.ts`; S-2 `src/story/fix.ts`, `src/loop/fix.ts`; S-3 `src/story/fix.ts`, `src/loop/fix.ts`, `playbooks/prompts/fix-red.md`; S-4 `src/loop/integrity.ts`, `src/story/integrity.ts`; S-5 `playbooks/prompts/diagnosis.md`.

**Fail before the code.** Each AC fails on `origin/main` (`c3aa883`); each story's Notes say how. Every story has at least one integration test through `fx story fix` with the fake agent of `test/support/story-repo.ts`, except S-5 (a prompt template, unit level as for REQ-041/S-5).

**Size.** Each story about 1.5 to 3 USD of build, under the story cap.
