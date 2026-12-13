---
format: 1
id: REQ-024
type: improvement
title: "Lot 2.4's tests debt: mutation debt, the stale equivalent entry, the hotfix tests and the kind-tests refusals"
wave: W2
components: [kernel]
rules: [TST-001, TST-004, TST-005]
---
## Need
ADR-0014 asks for a mutation score of at least 80 % on each business logic file (`.factory/project.yaml`, `tests.mutation`). Lot 2.3 (REQ-022, PR #73, merged at `634ee4b`) added two business logic files under that score: on the integration branch at `1fe52a4`, whose content the merge carries, `story/request.ts` scores 43.48 % (50 killed of 115 mutants; 4 survived, 61 without coverage) and `story/pr-body.ts` 42.24 % (49 of 116; 14 survived, 53 without coverage). The figures are the ones PR #73's body reports and its run's report holds (`reports/mutation/mutation.json`, git-ignored, not committed; the counts and percentages were checked against both). Their behaviour is proved by integration tests, which the mutation run does not include (`vitest.mutation.config.ts` runs the unit tests only), like `story/correct.ts` in lot 2.1 — and the unit tests of REQ-022 cover the main cases only.

The same run flags one `EQUIVALENT_STALE`: the entry of `.factory/mutation/equivalent.yaml` for `gate/run.ts:102` `ArrayDeclaration`. Its mutant is `Killed` on that branch (the report shows every mutant of the line killed), so no surviving mutant matches the entry any more (`scoreMutants`, `src/measure/mutation.ts`; re-checking the matching of the 54 entries over the report flags this entry alone). PR #73's body: "The only EQUIVALENT_STALE entry is the known gate/run.ts:102, planned for lot 2.4"; lot 2.4's row plans the drop (`docs/bootstrap/03-waves.md`).

Lot 2.4's row also names the W1 hotfix tests that own no behaviour: [tests-without-ac.md](../../../docs/analyses/tests-without-ac.md) lists five test files whose 27 real titles name no AC (the fix round's gap and plan tests of hotfixes #12 and #13, the lint dispute tests of #16, and the fix round's dispute test of #21), and `env.test.ts`'s partial case keeps three `agentEnv` tests of hotfix #11 without an AC. The [W2 findings inventory](../../../docs/bootstrap/reviews/W2-findings.md) keeps "own the remaining hotfix tests (#12, #13, #16 and the `agentEnv` tests) and name their ACs" open; REQ-017 put them out of scope for the W2 review, and lot 2.4's row owns them.

And of REQ-016's five review advisories (`fx check debt REQ-016`, kept open by the inventory): three are owned by AC-named tests that landed after the advisories (verified at `bf28fe0`: `readMutationSetting` by REQ-018/S-4/AC-5, `parseReasonAndCause` by REQ-018/S-6/AC-4, `planOverride`'s cause check by REQ-018/S-6/AC-5); one needs a code change (the `CHECKLIST_MISSING` problem carries no path, CODE-002, `src/loop/amend.ts`); and one is test debt: the `STORY_KIND_TESTS` refusals of green, review and fix and the `land` next step of status for a test-only story are proved by no test (REQ-016/S-6's review, CODE-004; its second half — the kind decisions decided in io — is a code change). `docs/analyses/lot-2-4-scope.md` maps every row of its table to a story or to a reason it needs no action or waits.

## Scope
- Six of the seven stories are test-only (`kind: tests`, REQ-016/S-6), each proving behaviour the current code already has, in the REQ-018 convention: each AC names, in the story's `Notes`, the file, line and mutant it kills (S-1, S-2) or the tests it owns (S-4 to S-7). S-3 is the exception and a code story: the specs gate dropped its `kind: tests` on 2026-12-13 (its AC-1 requires editing `.factory/mutation/equivalent.yaml`, a data change a test-only story may not make).
- S-1 and S-2: unit tests for the uncovered decisions of `src/story/request.ts` and `src/story/pr-body.ts` (lot 2.3's files), at unit level of what the integration tests prove end to end.
- S-3: the stale `EQUIVALENT_STALE` entry `gate/run.ts:102 ArrayDeclaration` dropped from `.factory/mutation/equivalent.yaml`, with the test that counts the entries.
- S-4, S-5 and S-6: the hotfix tests re-titled to AC-named tests, bodies unchanged (the REQ-017 pattern): the fix round's (S-4: `fix-test-gap.test.ts`, `fix-round-plan.test.ts`, `fix-dispute.test.ts`; hotfixes #12, #13, #21), the lint dispute's (S-5: `green-lint-dispute.test.ts`, `lint-dispute.test.ts`; #16), the agent environment's (S-6: `env.test.ts`; #11).
- S-7: the `STORY_KIND_TESTS` refusals of green, review and fix and the `land` next step of status proved by integration tests (REQ-016/S-6's advisory).

## Out of scope
- Any change to the code: six stories are `kind: tests` and land as their red commit (REQ-018); S-3's one change is the data file `.factory/mutation/equivalent.yaml` (the stale entry dropped) with its test.
- The toolchain fix for `eslint .` and the temp-workspace copy taking in `.claude/worktrees/` (PR #73's W2 finding 3: in the main checkout with session worktrees, 308 lint errors, an out-of-memory crash and 2 integration failures): it is not tests debt, and it does not block the loop — the story and request worktrees are clean checkouts without the untracked session worktrees, and PR #73's checks section shows the suite and CODE-001 pass on a clean worktree. The deferral is accepted (2026-12-13): it becomes a candidate for lot 2.5 (T-48), not part of this request; `docs/analyses/lot-2-4-scope.md` keeps it with the reasons.
- The `CHECKLIST_MISSING` problem's empty path (REQ-016/S-3's advisory, CODE-002): the fix carries the known checklist path in the problem, a code change in `src/loop/amend.ts` — not tests debt. It waits for the user's call (a small request of its own or a later lot).
- The step plan by kind decided in io (REQ-016/S-6's advisory, CODE-004): moving the kind decisions of `src/cli/commands/story.ts` and `src/loop/run.ts` to a pure function is a code change; S-7 proves the behaviour they produce, the refactor waits for a lot that changes code.
- The structural survivors of `story/prompts.ts` (~56, left out of the scope table): they need a mutation run to enumerate; the lot's manual `pnpm mutation` before its PR lists them, and their stories wait for the enumeration.
- The mutation debt of lots 2.1 and 2.2's new lines (`check/test-rules.ts`, `story/amend.ts`, `story/correct.ts`, `story/template.ts` and the `templates` plumbing of `story/green.ts`): no lot of the plan covers them; a follow-up request.

## Stories
- S-1 — The attribution and request-check decisions are proved
- S-2 — The pull request body and decision are proved
- S-3 — The stale equivalent entry is dropped
- S-4 — The fix round's tests name their ACs
- S-5 — The lint dispute's tests name their ACs
- S-6 — The agent environment's tests name their ACs
- S-7 — The test-only story's refusals and its land step are proved

## Notes
Lot 2.4, the first lot run by `fx request run` (`docs/bootstrap/03-waves.md`). Lot 2.3 (REQ-022, PR #73) is merged (`634ee4b`) and lot 2.3b (REQ-023, PR #74) is merged (`bf28fe0`), so the lot's own `fx request check` passes. The seven stories are independent, so `fx request run` may run them in any order. Seven stories, within ADR-0056's three to eight.

Six stories are `kind: tests` and S-3 is a code story (the specs gate dropped its `kind: tests` on 2026-12-13: its AC requires editing `.factory/mutation/equivalent.yaml`, a data change forbidden to test-only stories; the PR body declares the change and its T-41 consequence). For the six test-only stories the ACs hold on the current code, and what fails today is the mutation report (S-1, S-2), the unowned tests' titles (S-4 to S-6) and the unproved refusals (S-7), not the code; S-3 fails the `EQUIVALENT_STALE` warning until its entry is dropped. Each story's `Notes` say how each AC holds today on `main` at `bf28fe0`; the mutation figures come from the run's report on the integration tip `1fe52a4` (git-ignored, not committed) and PR #73's body, which the report matches, and the files of this scope are unchanged since `634ee4b`. The scope rows are mapped to the stories in `docs/analyses/lot-2-4-scope.md`; the rows that wait for a later lot (the `CHECKLIST_MISSING` path fix, the kind decisions out of io, the `story/prompts.ts` survivors) are listed in the specs PR's body for the user's decision.

The mutation run is manual, as REQ-019/S-6's out of scope notes: `pnpm mutation` before the lot PR. The loop builds the stories with their own checks (unit and integration tests); no Stryker run is needed to build them. Unit tests build their records in memory; `test/unit/story/request-attribution.test.ts`, `request-check.test.ts` and `pr-body.test.ts` (REQ-022) hold the fixture patterns the new tests reuse, `test/unit/measure/equivalents.test.ts` (REQ-017/S-4, REQ-019/S-6) holds S-3's, and the re-titled tests of S-4 to S-6 keep their bodies (only their titles gain the AC ID).