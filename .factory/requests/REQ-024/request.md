---
format: 1
id: REQ-024
type: improvement
title: Mutation debt of lot 2.3's request files, and the stale equivalent entry
wave: W2
components: [kernel]
rules: [TST-001, TST-004, TST-005]
---
## Need
ADR-0014 asks for a mutation score of at least 80 % on each business logic file (`.factory/project.yaml`, `tests.mutation`). Lot 2.3 (REQ-022, PR #73, merged at `634ee4b`) added two business logic files under that score: on the integration branch at `1fe52a4`, whose content the merge carries, `story/request.ts` scores 43.48 % (50 killed of 115 mutants; 4 survived, 61 without coverage) and `story/pr-body.ts` 42.24 % (49 of 116; 14 survived, 53 without coverage). The figures are the ones PR #73's body reports and its run's report holds (`reports/mutation/mutation.json`, git-ignored, not committed; the counts and percentages were checked against both). Their behaviour is proved by integration tests, which the mutation run does not include (`vitest.mutation.config.ts` runs the unit tests only), like `story/correct.ts` in lot 2.1 — and the unit tests of REQ-022 cover the main cases only.

The same run flags one `EQUIVALENT_STALE`: the entry of `.factory/mutation/equivalent.yaml` for `gate/run.ts:102` `ArrayDeclaration`. Its mutant is `Killed` on that branch (the report shows every mutant of the line killed), so no surviving mutant matches the entry any more (`scoreMutants`, `src/measure/mutation.ts`; re-checking the matching of the 54 entries over the report flags this entry alone). PR #73's body: "The only EQUIVALENT_STALE entry is the known gate/run.ts:102, planned for lot 2.4"; lot 2.4's row plans the drop (`docs/bootstrap/03-waves.md`).

## Scope
- Test-only stories (`kind: tests`, REQ-016/S-6), each proving behaviour the current code already has that a surviving mutant breaks, in the REQ-018 convention: each AC names, in the story's `Notes`, the file, line and mutant it kills.
- S-1 and S-2: unit tests for the uncovered decisions of `src/story/request.ts` and `src/story/pr-body.ts` (lot 2.3's files), at unit level of what the integration tests prove end to end.
- S-3: the stale `EQUIVALENT_STALE` entry `gate/run.ts:102 ArrayDeclaration` dropped from `.factory/mutation/equivalent.yaml`, with the test that counts the entries.

## Out of scope
- Any change to the code: every story is `kind: tests` and lands as its red commit (REQ-018).
- The toolchain fix for `eslint .` and the temp-workspace copy taking in `.claude/worktrees/` (PR #73's W2 finding 3: in the main checkout with session worktrees, 308 lint errors, an out-of-memory crash and 2 integration failures): it is not tests debt, and it does not block the loop — the story and request worktrees are clean checkouts without the untracked session worktrees, and PR #73's checks section shows the suite and CODE-001 pass on a clean worktree. Deferred, with the reason, in `docs/analyses/lot-2-4-scope.md`.
- The lot's other planned sources (the hotfix ownership tests, REQ-016's five review advisories, the `story/prompts.ts` structural survivors): not this request's first stories; `docs/analyses/lot-2-4-scope.md` keeps them until their specs are written.

## Stories
- S-1 — The attribution and request-check decisions are proved
- S-2 — The pull request body and decision are proved
- S-3 — The stale equivalent entry is dropped

## Notes
Lot 2.4's first stories: lot 2.3 (REQ-022, PR #73) is merged (`634ee4b`); the build waits for lot 2.3b (REQ-023, PR #74) to merge, so the lot's own `fx request check` passes. S-1 and S-2 test the code REQ-022 adds, and S-3 drops an entry the integration branch's mutation run flags. The three stories are independent, so `fx request run` (the lot is its first run, `docs/bootstrap/03-waves.md`) may run them in any order. Three stories, at the low end of ADR-0056's three to eight.

All three stories are `kind: tests`: the ACs hold on the current code, and what fails today is the mutation report (S-1, S-2) and the `EQUIVALENT_STALE` warning (S-3), not the code. Each story's `Notes` say how each AC holds today on `main` at `634ee4b`; the figures come from the run's report on the integration tip `1fe52a4` (git-ignored, not committed) and PR #73's body, which the report matches.

The mutation run is manual, as REQ-019/S-6's out of scope notes: `pnpm mutation` before the lot PR. The loop builds the stories with their own checks (unit and integration tests); no Stryker run is needed to build them. Unit tests build their records in memory; `test/unit/story/request-attribution.test.ts`, `request-check.test.ts` and `pr-body.test.ts` (REQ-022) hold the fixture patterns the new tests reuse, and `test/unit/measure/equivalents.test.ts` (REQ-017/S-4, REQ-019/S-6) holds S-3's.