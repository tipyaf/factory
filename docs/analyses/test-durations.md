# Test durations

- Data as of `f99e956` (`origin/main`, 2026-12-12); the two runs happened 2026-12-12T14:04Z to 14:08Z in the worktree `/Users/yannickb/Dev/factory-local-7` (branch `local/test-durations`), Node v26.14.0 (`.nvmrc`), pnpm 10.32.1, vitest 5.1.2.
- Context: lot 2.0b reported that "the integration runs hit 180 s timeouts only, 39 to 41 tests, while macOS background services held the load average at 70 to 220" ([PR #25](https://github.com/tipyaf/factory/pull/25)). This document measures the suite twice under today's load; it does not propose thresholds.

## How the runs were made

The project's own commands (`package.json`: `"test": "node scripts/check-tests.ts && vitest run && vitest run -c vitest.integration.config.ts"`), run from the repository root, twice, sequentially:

1. `node scripts/check-tests.ts` — exit 0 before each run; not timed (it is a check, not a suite).
2. `pnpm exec vitest run --reporter=json --outputFile=/tmp/t{n}-unit.json` — the unit suite with the project config (`vitest.config.ts`).
3. `pnpm exec vitest run -c vitest.integration.config.ts --reporter=json --outputFile=/tmp/t{n}-integration.json` — the integration suite with the project config.

Timeouts, from the configs and the installed vitest:

- Unit (`vitest.config.ts`): no `testTimeout` — the vitest 5.1.2 default applies, **5 000 ms** (checked in the installed package: `resolved.testTimeout ??= resolved.browser.enabled ? 15e3 : 5e3`).
- Integration (`vitest.integration.config.ts`): `testTimeout: 180_000` ms, `hookTimeout: 60_000` ms.

## Totals

| Run | Suite | Files | Tests | Suite wall | Sum of test durations | Test duration median / p90 / max | Failed |
|---|---|---|---|---|---|---|---|
| 1 | unit | 109 | 503 | 2.3 s | 1.4 s | 0.00 s / 0.01 s / 0.11 s | 0 |
| 1 | integration | 79 | 240 | 132.8 s | 1 291.3 s | 2.03 s / 13.54 s / 28.72 s | 0 |
| 2 | unit | 109 | 503 | 1.2 s | 1.1 s | 0.00 s / 0.01 s / 0.09 s | 0 |
| 2 | integration | 79 | 240 | 107.0 s | 1 152.2 s | 1.45 s / 13.33 s / 31.18 s | 0 |

- **Total time per run** (the two vitest invocations, wall from the JSON reports): run 1 **135.1 s**, run 2 **108.2 s**. The shell-measured walls (including vitest start-up) were 3 s + 134 s and 1 s + 108 s.
- Every test passed in both runs (743 tests per run: 503 unit + 240 integration).
- The integration suite wall (132.8 s / 107.0 s) is far below the sum of its test durations (1 291.3 s / 1 152.2 s): vitest runs the test files in parallel workers.
- The run-to-run difference (135.1 s vs 108.2 s) is within the spread of the slowest files (e.g. `toolchain/workspace.test.ts` 40.3 s vs 71.2 s); the machine was busy (next section).

## Machine load

`uptime` around the runs (1-minute load average, machine local time = UTC+1):

| Moment | Load averages (1 / 5 / 15 min) |
|---|---|
| Run 1, before (15:04 local = 14:04Z) | 5.28 / 3.96 / 5.09 |
| Run 1, after (15:06 = 14:06Z) | 55.32 / 27.33 / 14.48 |
| Run 2, before (15:06) | 55.32 / 27.33 / 14.48 |
| Run 2, after (15:08 = 14:08Z) | 123.64 / 61.72 / 29.55 |

Caveats, stated plainly: load averages are trailing metrics, so the values "after" a run include the run's own vitest workers and child processes; and other work ran on the machine at the same time (the orchestrator's sessions, and a second task of this queue in another worktree). The numbers are what `uptime` printed; they are not attributable to the test runs alone. No test timed out at these loads.

## The 30 slowest tests

Durations in ms, both runs; sorted by the slower of the two. Full titles.
| File | Suite | Run 1 (ms) | Run 2 (ms) | Test (full title) |
|---|---|---|---|---|
| `integration/story/fix-resume.test.ts` | integration | 27799 | 31176 | fix round resume (hotfix after REQ-012/S-7) REQ-017/S-3/AC-3 resumes after a stuck developer without the test author, and lands with one review commit |
| `integration/story/green-lint-dispute.test.ts` | integration | 28724 | 27694 | green opens a dispute when only the linter rejects a story test keeps the failure with the developer while the code has linter messages too |
| `integration/story/usage-limit.test.ts` | integration | 28347 | 26553 | REQ-015/S-1 usage-limit pause REQ-015/S-1/AC-4 fx story run waits while the story is paused, then resumes |
| `integration/story/fix-test-gap.test.ts` | integration | 25246 | 15458 | fix round: tests and proofs (hotfixes after REQ-012/S-1 and S-4) closes a gap-only round with the tests alone, once the committed tests make the proof succeed |
| `integration/story/green-question.test.ts` | integration | 23550 | 14573 | REQ-012/S-6 a blocking question stops the story REQ-012/S-6/AC-3 a stale question from a crashed run is dropped and an invalid question fails the question file check |
| `integration/story/green-lint-dispute.test.ts` | integration | 20476 | 23017 | green opens a dispute when only the linter rejects a story test disputes the test without another developer run, and lands once the test author fixed it |
| `integration/story/scope.test.ts` | integration | 22316 | 12958 | REQ-015/S-4 changes outside the writable paths are restored REQ-015/S-4/AC-2 a developer run that writes outside its paths is taken back and fails |
| `integration/toolchain/workspace.test.ts` | integration | 7281 | 21736 | REQ-001/S-1 workspace with strict TypeScript and lint REQ-001/S-1/AC-4 the delivered workspace passes type check and lint |
| `integration/story/fix-dispute.test.ts` | integration | 21155 | 19613 | a dispute of the fix round's developer (hotfix during REQ-015/S-4) is ruled with the code in place, and the fix round resumes and lands |
| `integration/story/land.test.ts` | integration | 19738 | 13669 | REQ-004/S-6 commit order check and landing REQ-004/S-6/AC-1 a clean story lands on the integration branch |
| `integration/story/fix-test-gap.test.ts` | integration | 16770 | 19010 | fix round: tests and proofs (hotfixes after REQ-012/S-1 and S-4) closes a mixed round: the gap by its tests, the bug by the developer, each by its proof |
| `integration/story/green-impacted.test.ts` | integration | 18318 | 15805 | REQ-015/S-3 impacted tests at green REQ-015/S-3/AC-2 a broken existing test fails the developer run |
| `integration/story/run-review.test.ts` | integration | 18130 | 15578 | REQ-011/S-5 fx story run with the review REQ-011/S-5/AC-3 a reviewed story runs the review and the fix, then lands |
| `integration/toolchain/workspace.test.ts` | integration | 13529 | 17878 | REQ-001/S-1 workspace with strict TypeScript and lint REQ-001/S-1/AC-3 lint rejects an eslint-disable comment |
| `integration/story/diagnosis.test.ts` | integration | 17571 | 14769 | REQ-012/S-4 a stuck story carries its diagnosis REQ-012/S-4/AC-3 the diagnosis lands on the stuck defect and in the status, and only with story_loop.diagnose |
| `integration/toolchain/workspace.test.ts` | integration | 5607 | 17187 | REQ-001/S-1 workspace with strict TypeScript and lint REQ-001/S-1/AC-3 lint rejects a type suppression comment |
| `integration/story/fix-test-gap.test.ts` | integration | 17063 | 13935 | fix round: tests and proofs (hotfixes after REQ-012/S-1 and S-4) lands a reviewed story whose review was closed by tests alone |
| `integration/story/run-dispute.test.ts` | integration | 14096 | 16821 | REQ-009/S-6 fx story run goes through disputes REQ-009/S-6/AC-2 an accepted dispute lands with the red, dispute and green commits in order |
| `integration/story/green-reach.test.ts` | integration | 16794 | 10048 | REQ-015/S-5 a failure out of the developer's reach stops the step REQ-015/S-5/AC-3 a type error in a story test opens a dispute after one developer run |
| `integration/story/fix-round.test.ts` | integration | 15978 | 13784 | REQ-011/S-4 fx story fix REQ-011/S-4/AC-3 a fix round commits a red and a fix |
| `integration/story/red-types.test.ts` | integration | 13658 | 15612 | REQ-015/S-2 red type check of the test files REQ-015/S-2/AC-3 the fix round refuses a type error in its test |
| `integration/story/red-existing.test.ts` | integration | 15584 | 12555 | REQ-006/S-8 existing tests changed at red REQ-006/S-8/AC-3 a broken existing test blocks green |
| `integration/story/fix-test-gap.test.ts` | integration | 15085 | 14551 | fix round: tests and proofs (hotfixes after REQ-012/S-1 and S-4) judges only the new test of an edited test file, then the developer fixes the bug and its proof closes it |
| `integration/story/fix-resume.test.ts` | integration | 14842 | 14200 | fix round resume (hotfix after REQ-012/S-7) REQ-017/S-3/AC-4 takes back a review commit that was never recorded, then runs a fresh round |
| `integration/story/green.test.ts` | integration | 14783 | 14248 | REQ-004/S-5 green step REQ-004/S-5/AC-2 stuck after max_green_runs runs |
| `integration/story/green-checks.test.ts` | integration | 14776 | 12619 | REQ-008/S-6 build checks at green REQ-008/S-6/AC-3 a failing profile rule blocks green |
| `integration/story/green-checks.test.ts` | integration | 14289 | 12309 | REQ-008/S-6 build checks at green REQ-008/S-6/AC-4 a file outside business_logic and io blocks green |
| `integration/story/scope.test.ts` | integration | 11197 | 13543 | REQ-015/S-4 changes outside the writable paths are restored REQ-015/S-4/AC-2 a developer run that commits or renames out of its paths through git is taken back |
| `integration/story/run-answers.test.ts` | integration | 13411 | 10884 | REQ-012/S-8 the answer reaches the developer REQ-012/S-8/AC-2 a story stopped by Q-1, once answered, lands and the developer's prompt holds the answer |
| `integration/story/fix-round.test.ts` | integration | 13360 | 10844 | REQ-011/S-4 fx story fix REQ-011/S-4/AC-4 a fix-round test that already passes is refused |

## Tests above half of their timeout

**None.** Unit threshold 2 500 ms (half of the 5 000 ms default): the slowest unit test is 0.11 s, and no unit test exceeds 1 s in either run. Integration threshold 90 000 ms (half of the 180 000 ms `testTimeout`): the slowest integration test is 31.18 s (`fix-resume.test.ts`, REQ-017/S-3/AC-3), 17× below the threshold; 147 of the 240 integration tests exceed 1 s. The 60 000 ms `hookTimeout` of the integration config was not reached either (no test failed, and the JSON reporter holds no hook durations).

## Time per test file

Wall time of each test file (`endTime − startTime` of its JSON entry), both runs, slowest first. The 188 files are the whole suite.

| File | Suite | Run 1 wall | Run 2 wall | Tests (run 1 / run 2) |
|---|---|---|---|---|
| `integration/story/fix-test-gap.test.ts` | integration | 87.1 s | 74.1 s | 5 / 5 |
| `integration/toolchain/workspace.test.ts` | integration | 40.3 s | 71.2 s | 5 / 5 |
| `integration/story/red-types.test.ts` | integration | 55.0 s | 48.2 s | 6 / 6 |
| `integration/story/scope.test.ts` | integration | 53.9 s | 46.8 s | 4 / 4 |
| `integration/story/run-dispute.test.ts` | integration | 50.5 s | 53.5 s | 4 / 4 |
| `integration/story/usage-limit.test.ts` | integration | 53.5 s | 44.8 s | 4 / 4 |
| `integration/story/green-lint-dispute.test.ts` | integration | 49.2 s | 50.7 s | 2 / 2 |
| `integration/story/land.test.ts` | integration | 48.1 s | 44.5 s | 4 / 4 |
| `integration/story/fix-resume.test.ts` | integration | 42.6 s | 45.4 s | 2 / 2 |
| `integration/story/green.test.ts` | integration | 43.9 s | 45.4 s | 4 / 4 |
| `integration/story/green-reach.test.ts` | integration | 44.1 s | 35.3 s | 4 / 4 |
| `integration/story/green-dispute.test.ts` | integration | 43.7 s | 35.7 s | 5 / 5 |
| `integration/story/green-checks.test.ts` | integration | 40.5 s | 37.2 s | 3 / 3 |
| `integration/story/fix-round.test.ts` | integration | 37.5 s | 32.5 s | 3 / 3 |
| `integration/story/red.test.ts` | integration | 37.5 s | 26.8 s | 6 / 6 |
| `integration/story/green-question.test.ts` | integration | 37.1 s | 22.9 s | 3 / 3 |
| `integration/story/run.test.ts` | integration | 36.0 s | 32.2 s | 4 / 4 |
| `integration/story/review-step.test.ts` | integration | 31.6 s | 26.5 s | 4 / 4 |
| `integration/story/green-impacted.test.ts` | integration | 30.9 s | 26.8 s | 2 / 2 |
| `integration/story/run-review.test.ts` | integration | 28.9 s | 25.5 s | 2 / 2 |
| `integration/story/arbitrate.test.ts` | integration | 28.3 s | 15.2 s | 4 / 4 |
| `integration/story/run-answers.test.ts` | integration | 25.7 s | 22.0 s | 2 / 2 |
| `integration/story/fix-budget.test.ts` | integration | 24.8 s | 20.8 s | 2 / 2 |
| `integration/story/diagnosis.test.ts` | integration | 23.3 s | 19.4 s | 2 / 2 |
| `integration/story/land-state.test.ts` | integration | 23.3 s | 21.6 s | 2 / 2 |
| `integration/story/run-clock.test.ts` | integration | 21.5 s | 18.5 s | 2 / 2 |
| `integration/story/fix-dispute.test.ts` | integration | 21.2 s | 19.6 s | 1 / 1 |
| `integration/story/cost-caps.test.ts` | integration | 16.7 s | 13.9 s | 4 / 4 |
| `integration/story/red-existing.test.ts` | integration | 15.6 s | 12.6 s | 1 / 1 |
| `integration/story/integrity.test.ts` | integration | 12.6 s | 11.7 s | 4 / 4 |
| `integration/toolchain/mutation.test.ts` | integration | 11.8 s | 9.6 s | 2 / 2 |
| `integration/story/question-answer.test.ts` | integration | 11.5 s | 4.5 s | 5 / 5 |
| `integration/story/agent-settings.test.ts` | integration | 11.0 s | 10.0 s | 2 / 2 |
| `integration/toolchain/test-runner.test.ts` | integration | 10.7 s | 9.9 s | 6 / 6 |
| `integration/story/red-lint.test.ts` | integration | 10.3 s | 8.6 s | 2 / 2 |
| `integration/story/subscription-login.test.ts` | integration | 8.4 s | 9.8 s | 1 / 1 |
| `integration/story/review-mutation.test.ts` | integration | 9.6 s | 8.0 s | 1 / 1 |
| `integration/story/playbook-body.test.ts` | integration | 8.7 s | 7.5 s | 1 / 1 |
| `integration/gate/gate-command.test.ts` | integration | 8.5 s | 3.3 s | 10 / 10 |
| `integration/story/infra-retry.test.ts` | integration | 8.3 s | 8.3 s | 2 / 2 |
| `integration/story/green-writable.test.ts` | integration | 7.9 s | 7.5 s | 1 / 1 |
| `integration/gate/override.test.ts` | integration | 7.5 s | 3.1 s | 6 / 6 |
| `integration/story/run-kind-tests.test.ts` | integration | 6.5 s | 5.8 s | 1 / 1 |
| `integration/story/retry.test.ts` | integration | 6.4 s | 5.6 s | 4 / 4 |
| `integration/gate/verifier.test.ts` | integration | 6.3 s | 4.9 s | 3 / 3 |
| `integration/measure/runs-report.test.ts` | integration | 5.6 s | 2.4 s | 5 / 5 |
| `integration/story/sync-amended.test.ts` | integration | 4.9 s | 4.7 s | 3 / 3 |
| `integration/story/start.test.ts` | integration | 4.8 s | 4.8 s | 4 / 4 |
| `integration/story/red-budget.test.ts` | integration | 4.5 s | 4.5 s | 1 / 1 |
| `integration/story/red-prompt-facts.test.ts` | integration | 4.5 s | 3.1 s | 1 / 1 |
| `integration/story/agent-env.test.ts` | integration | 4.5 s | 3.1 s | 1 / 1 |
| `integration/cli/check-impacted.test.ts` | integration | 3.7 s | 3.9 s | 4 / 4 |
| `integration/story/amend.test.ts` | integration | 3.5 s | 3.5 s | 3 / 3 |
| `integration/cli/check-coverage.test.ts` | integration | 3.0 s | 1.4 s | 7 / 7 |
| `integration/story/sync.test.ts` | integration | 2.7 s | 2.6 s | 2 / 2 |
| `packages/spike/test/integration/probe-cli.test.ts` | integration | 1.6 s | 2.0 s | 4 / 4 |
| `integration/cli/spec-check.test.ts` | integration | 2.0 s | 1.8 s | 6 / 6 |
| `integration/engine/run-agent.test.ts` | integration | 1.5 s | 1.6 s | 2 / 2 |
| `integration/cli/fx.test.ts` | integration | 1.2 s | 1.0 s | 2 / 2 |
| `integration/measure/level-check.test.ts` | integration | 1.2 s | 1.0 s | 5 / 5 |
| `integration/cli/check-debt.test.ts` | integration | 1.1 s | 0.7 s | 2 / 2 |
| `integration/story/review-replay-isolation.test.ts` | integration | 1.0 s | 1.0 s | 5 / 5 |
| `integration/engine/run-agent-requested.test.ts` | integration | 0.8 s | 0.8 s | 1 / 1 |
| `integration/gate/decision-unit.test.ts` | integration | 0.3 s | 0.3 s | 1 / 1 |
| `integration/measure/runs-report-requested.test.ts` | integration | 0.2 s | 0.2 s | 1 / 1 |
| `integration/cli/spec-check-playbooks.test.ts` | integration | 0.1 s | 0.2 s | 1 / 1 |
| `integration/story/review-replay.test.ts` | integration | 0.2 s | 0.1 s | 1 / 1 |
| `packages/spike/test/unit/providers/probe.test.ts` | unit | 0.1 s | 0.1 s | 5 / 5 |
| `integration/measure/record.test.ts` | integration | 0.1 s | 0.1 s | 3 / 3 |
| `unit/gate/run-decisions.test.ts` | unit | 0.1 s | 0.0 s | 6 / 6 |
| `unit/gate/run.test.ts` | unit | 0.1 s | 0.1 s | 6 / 6 |
| `unit/story/playbook-body.test.ts` | unit | 0.1 s | 0.0 s | 4 / 4 |
| `unit/spec/playbook.test.ts` | unit | 0.1 s | 0.0 s | 7 / 7 |
| `integration/spec/test-author-playbook.test.ts` | integration | 0.1 s | 0.1 s | 5 / 5 |
| `unit/spec/story.test.ts` | unit | 0.1 s | 0.0 s | 8 / 8 |
| `unit/story/fix-prompt.test.ts` | unit | 0.0 s | 0.1 s | 2 / 2 |
| `integration/spec/spec-writer-impacted.test.ts` | integration | 0.0 s | 0.0 s | 1 / 1 |
| `unit/measure/equivalents.test.ts` | unit | 0.0 s | 0.0 s | 4 / 4 |
| `unit/story/land.test.ts` | unit | 0.0 s | 0.0 s | 11 / 11 |
| `unit/story/config-read.test.ts` | unit | 0.0 s | 0.0 s | 9 / 9 |
| `unit/story/review-prompt.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/spec/references.test.ts` | unit | 0.0 s | 0.0 s | 12 / 12 |
| `unit/measure/pricing.test.ts` | unit | 0.0 s | 0.0 s | 6 / 6 |
| `unit/gate/verdict.test.ts` | unit | 0.0 s | 0.0 s | 6 / 6 |
| `unit/story/dispute.test.ts` | unit | 0.0 s | 0.0 s | 5 / 5 |
| `integration/gate/fingerprint.test.ts` | integration | 0.0 s | 0.0 s | 2 / 2 |
| `unit/spec/acceptance.test.ts` | unit | 0.0 s | 0.0 s | 13 / 13 |
| `unit/spec/check.test.ts` | unit | 0.0 s | 0.0 s | 6 / 6 |
| `unit/story/answered-questions.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/gate/checklist.test.ts` | unit | 0.0 s | 0.0 s | 10 / 10 |
| `integration/spec/spec-writer-playbook.test.ts` | integration | 0.0 s | 0.0 s | 4 / 4 |
| `unit/spec/request.test.ts` | unit | 0.0 s | 0.0 s | 12 / 12 |
| `integration/spec/reviewer-playbook.test.ts` | integration | 0.0 s | 0.0 s | 4 / 4 |
| `unit/story/review-file.test.ts` | unit | 0.0 s | 0.0 s | 6 / 6 |
| `unit/measure/level.test.ts` | unit | 0.0 s | 0.0 s | 9 / 9 |
| `unit/measure/equivalents-file.test.ts` | unit | 0.0 s | 0.0 s | 6 / 6 |
| `unit/story/diagnosis.test.ts` | unit | 0.0 s | 0.0 s | 7 / 7 |
| `unit/story/review.test.ts` | unit | 0.0 s | 0.0 s | 5 / 5 |
| `unit/gate/anchor.test.ts` | unit | 0.0 s | 0.0 s | 7 / 7 |
| `unit/check/decisions.test.ts` | unit | 0.0 s | 0.0 s | 7 / 7 |
| `unit/spec/read.test.ts` | unit | 0.0 s | 0.0 s | 8 / 8 |
| `unit/check/forbidden-hunks.test.ts` | unit | 0.0 s | 0.0 s | 4 / 4 |
| `unit/story/after-green.test.ts` | unit | 0.0 s | 0.0 s | 13 / 13 |
| `unit/story/workspace.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `integration/spec/developer-playbook.test.ts` | integration | 0.0 s | 0.0 s | 5 / 5 |
| `unit/story/inbox.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `integration/spec/playbooks.test.ts` | integration | 0.0 s | 0.0 s | 2 / 2 |
| `unit/spec/story-kind.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/story/verdict-prompt-kind.test.ts` | unit | 0.0 s | 0.0 s | 1 / 1 |
| `unit/measure/mutation.test.ts` | unit | 0.0 s | 0.0 s | 7 / 7 |
| `unit/story/question.test.ts` | unit | 0.0 s | 0.0 s | 4 / 4 |
| `unit/spec/project-read.test.ts` | unit | 0.0 s | 0.0 s | 4 / 4 |
| `unit/engine/env.test.ts` | unit | 0.0 s | 0.0 s | 9 / 9 |
| `integration/spec/verifier-playbook.test.ts` | integration | 0.0 s | 0.0 s | 1 / 1 |
| `unit/story/dispute-records.test.ts` | unit | 0.0 s | 0.0 s | 5 / 5 |
| `unit/gate/override.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/gate/verdict-file.test.ts` | unit | 0.0 s | 0.0 s | 5 / 5 |
| `unit/measure/claude-code-output.test.ts` | unit | 0.0 s | 0.0 s | 8 / 8 |
| `unit/story/green.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/spec/playbook-messages.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `integration/spec/reviewer-playbook-mutation.test.ts` | integration | 0.0 s | 0.0 s | 1 / 1 |
| `integration/spec/fail-before-code-playbooks.test.ts` | integration | 0.0 s | 0.0 s | 2 / 2 |
| `unit/measure/usage-limit.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/story/cost-caps.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/story/run.test.ts` | unit | 0.0 s | 0.0 s | 5 / 5 |
| `unit/measure/report.test.ts` | unit | 0.0 s | 0.0 s | 5 / 5 |
| `unit/gate/decisions.test.ts` | unit | 0.0 s | 0.0 s | 5 / 5 |
| `unit/story/prompt-facts.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/story/agent-settings.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/cli/run-cli.test.ts` | unit | 0.0 s | 0.0 s | 5 / 5 |
| `unit/story/land-kind.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/story/red-kind.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/check/forbidden.test.ts` | unit | 0.0 s | 0.0 s | 7 / 7 |
| `unit/story/lint-dispute.test.ts` | unit | 0.0 s | 0.0 s | 12 / 12 |
| `integration/spec/test-author-playbook-kind.test.ts` | integration | 0.0 s | 0.0 s | 1 / 1 |
| `packages/spike/test/unit/compare/usage.test.ts` | unit | 0.0 s | 0.0 s | 5 / 5 |
| `unit/story/amend-input.test.ts` | unit | 0.0 s | 0.0 s | 5 / 5 |
| `unit/story/reach.test.ts` | unit | 0.0 s | 0.0 s | 7 / 7 |
| `unit/measure/caps.test.ts` | unit | 0.0 s | 0.0 s | 6 / 6 |
| `unit/story/sync-dirty.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/story/red.test.ts` | unit | 0.0 s | 0.0 s | 5 / 5 |
| `unit/story/fix-round-plan.test.ts` | unit | 0.0 s | 0.0 s | 7 / 7 |
| `packages/spike/test/unit/compare/engine-usage.test.ts` | unit | 0.0 s | 0.0 s | 11 / 11 |
| `unit/measure/record.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/gate/fingerprint.test.ts` | unit | 0.0 s | 0.0 s | 6 / 6 |
| `unit/gate/override-args.test.ts` | unit | 0.0 s | 0.0 s | 4 / 4 |
| `unit/story/verdict-prompt.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/story/red-budget.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/engine/claude-code.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/story/green-ruling.test.ts` | unit | 0.0 s | 0.0 s | 1 / 1 |
| `unit/story/paused.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `packages/spike/test/unit/compare/report.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/check/coverage.test.ts` | unit | 0.0 s | 0.0 s | 11 / 11 |
| `unit/story/answers.test.ts` | unit | 0.0 s | 0.0 s | 1 / 1 |
| `unit/engine/invocation-settings.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/story/impacted.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/story/amend.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/measure/record-requested.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/story/retry.test.ts` | unit | 0.0 s | 0.0 s | 4 / 4 |
| `packages/spike/test/unit/compare/scenarios.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/story/red-lint.test.ts` | unit | 0.0 s | 0.0 s | 4 / 4 |
| `packages/spike/test/unit/compare/engine-env.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/check/template-titles.test.ts` | unit | 0.0 s | 0.0 s | 6 / 6 |
| `unit/story/review-closed.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/measure/level-format.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/engine/invocation-env.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/check/debt.test.ts` | unit | 0.0 s | 0.0 s | 1 / 1 |
| `unit/story/scope.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/story/review-classify.test.ts` | unit | 0.0 s | 0.0 s | 4 / 4 |
| `unit/story/red-types.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/story/sync.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/story/arbitrate.test.ts` | unit | 0.0 s | 0.0 s | 4 / 4 |
| `unit/story/writable-globs.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/story/answerable.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/story/sync-restored.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/story/integrity.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/story/green-writable.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/story/red-story-files.test.ts` | unit | 0.0 s | 0.0 s | 4 / 4 |
| `unit/story/retry-policy.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/story/failure-places.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/story/green-helpers.test.ts` | unit | 0.0 s | 0.0 s | 7 / 7 |
| `unit/story/fix-round-start.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/story/review-mutation.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/story/fix-fingerprints.test.ts` | unit | 0.0 s | 0.0 s | 3 / 3 |
| `unit/check/report.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/story/state-commit.test.ts` | unit | 0.0 s | 0.0 s | 2 / 2 |
| `unit/story/sync-extended.test.ts` | unit | 0.0 s | 0.0 s | 1 / 1 |
| `unit/gate/required-items.test.ts` | unit | 0.0 s | 0.0 s | 1 / 1 |

## Limits

1. The JSON reporter holds no hook durations, so hook times (the 60 000 ms `hookTimeout` of the integration config) are not measured; only test durations are.
2. `node scripts/check-tests.ts` ran before each run (exit 0) but was not timed.
3. The two runs are the whole data: a median/p90 over two samples is a spread indicator, not a distribution.
4. The load averages are trailing and shared with other activity on the machine (above); no test timed out at these loads, and the lot 2.0b timeouts happened under heavier load (70 to 220).
5. Durations are vitest's own per-test and per-file measurements from the JSON reports; the suite walls are computed from the file entries (`min startTime` to `max endTime`).

## Appendix: commands

Run from the repository root at `f99e956` (Node 26 per `.nvmrc`, pnpm 10). The run script and the analysis script are kept in `/tmp` (not committed).

The runs (sequential, the two vitest invocations of `package.json`'s test script with the JSON reporter):

```bash
node scripts/check-tests.ts
pnpm exec vitest run --reporter=json --outputFile=/tmp/t1-unit.json
pnpm exec vitest run -c vitest.integration.config.ts --reporter=json --outputFile=/tmp/t1-integration.json
# (same with t2 for the second run; uptime before and after each run)
```

The analysis (totals, slowest files and tests, timeout check); recreate it with this heredoc, then run it:

```bash
cat > /tmp/test-durations-analysis.mjs <<'EOF'
// Test durations analysis for docs/analyses/test-durations.md.
// Reads the four vitest JSON reports in /tmp. Run: node /tmp/test-durations-analysis.mjs
import { readFileSync } from "node:fs";

const load = (p) => JSON.parse(readFileSync(p, "utf8"));
const runs = {
  run1: { unit: load("/tmp/t1-unit.json"), integration: load("/tmp/t1-integration.json") },
  run2: { unit: load("/tmp/t2-unit.json"), integration: load("/tmp/t2-integration.json") },
};

const pct = (values, q) => {
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
};

// Suite-level: total wall from the JSON (min startTime to max endTime over files) + file count + test count.
for (const [run, suites] of Object.entries(runs)) {
  for (const [suite, data] of Object.entries(suites)) {
    const starts = data.testResults.map((f) => f.startTime);
    const ends = data.testResults.map((f) => f.endTime);
    const tests = data.testResults.flatMap((f) => f.assertionResults);
    const durations = tests.map((t) => t.duration ?? 0);
    console.log(`${run} ${suite}: files=${data.testResults.length} tests=${tests.length} suiteWall=${((Math.max(...ends) - Math.min(...starts)) / 1000).toFixed(1)}s testDurSum=${(durations.reduce((a, b) => a + b, 0) / 1000).toFixed(1)}s testDur med/p90/max=${(pct(durations, 0.5) / 1000).toFixed(2)}s/${(pct(durations, 0.9) / 1000).toFixed(2)}s/${(Math.max(...durations) / 1000).toFixed(2)}s failed=${tests.filter((t) => t.status !== "passed").length}`);
  }
}

// Per test file: wall (endTime - startTime) per run.
const files = new Map();
for (const [run, suites] of Object.entries(runs)) {
  for (const [suite, data] of Object.entries(suites)) {
    for (const f of data.testResults) {
      const key = f.name.replace("/Users/yannickb/Dev/factory-local-7/", "");
      if (!files.has(key)) files.set(key, { suite, run1: null, run2: null, tests1: 0, tests2: 0 });
      const e = files.get(key);
      e[run] = (f.endTime - f.startTime) / 1000;
      e[`tests${run.slice(-1)}`] = f.assertionResults.length;
    }
  }
}
console.log("\n## 25 slowest test files (wall, run1 / run2)");
for (const [name, e] of [...files].sort((a, b) => Math.max(b[1].run1 ?? 0, b[1].run2 ?? 0) - Math.max(a[1].run1 ?? 0, a[1].run2 ?? 0)).slice(0, 25)) {
  console.log(`${name}\t${e.suite}\t${(e.run1 ?? 0).toFixed(1)}s / ${(e.run2 ?? 0).toFixed(1)}s\ttests ${e.tests1}/${e.tests2}`);
}

// 30 slowest tests: join by file + fullName.
const tests = new Map();
for (const [run, suites] of Object.entries(runs)) {
  for (const [suite, data] of Object.entries(suites)) {
    for (const f of data.testResults) {
      const file = f.name.replace("/Users/yannickb/Dev/factory-local-7/", "");
      for (const t of f.assertionResults) {
        const key = `${file}::${t.fullName}`;
        if (!tests.has(key)) tests.set(key, { file, suite, title: t.fullName, run1: null, run2: null });
        tests.get(key)[run] = t.duration ?? 0;
      }
    }
  }
}
console.log("\n## 30 slowest tests (duration ms, run1 / run2)");
for (const t of [...tests.values()].sort((a, b) => Math.max(b.run1 ?? 0, b.run2 ?? 0) - Math.max(a.run1 ?? 0, a.run2 ?? 0)).slice(0, 30)) {
  console.log(`${t.file}\t${t.suite}\t${(t.run1 ?? 0).toFixed(0)} / ${(t.run2 ?? 0).toFixed(0)}\t${t.title.slice(0, 90)}`);
}

// Tests above half of their timeout.
console.log("\n## tests above half of their timeout (unit 2500 ms of the 5000 ms default; integration 90000 ms of 180000 ms)");
let count = 0;
for (const t of tests.values()) {
  const limit = t.suite === "unit" ? 2500 : 90000;
  if ((t.run1 ?? 0) > limit || (t.run2 ?? 0) > limit) {
    count++;
    console.log(`${t.file}\t${t.suite}\t${(t.run1 ?? 0).toFixed(0)} / ${(t.run2 ?? 0).toFixed(0)} ms\t${t.title.slice(0, 90)}`);
  }
}
console.log(`count: ${count}`);
// Highest observed per suite for context.
for (const suite of ["unit", "integration"]) {
  const ds = [...tests.values()].filter((t) => t.suite === suite).map((t) => Math.max(t.run1 ?? 0, t.run2 ?? 0));
  console.log(`${suite}: max observed ${(Math.max(...ds) / 1000).toFixed(2)} s; tests above 1 s: ${ds.filter((d) => d > 1000).length}`);
}
EOF
node /tmp/test-durations-analysis.mjs
```

The timeouts and the vitest default:

```bash
cat vitest.config.ts            # no testTimeout: the vitest default applies
cat vitest.integration.config.ts  # testTimeout: 180_000, hookTimeout: 60_000
grep -rn "testTimeout ??=" node_modules/vitest/dist/chunks/  # the default: 5e3 (5000 ms)
uptime                            # the load lines above, as printed
```
