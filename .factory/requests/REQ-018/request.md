---
format: 1
id: REQ-018
type: improvement
title: Mutation debt, the W1 review's order
wave: W2
components: [kernel]
rules: [TST-001, TST-004, TST-005]
---
## Need
ADR-0014 asks for a mutation score of at least 80 % on each business logic file, and turns surviving mutants into test-author stories. After W1 and lot 2.0, 19 of the 58 mutated files are under 80 % (measured on `main` at `77a3e19`, see Notes). Most of their survivors are decisions proved only by integration tests, which Stryker does not run, or validation messages no unit test asserts. Decision 3 of the W1 review (`docs/bootstrap/reviews/W1.md`, section 7, and the "Mutation debt" paragraph of section 6) puts one request of test-only stories after lot 2.0, in a given order. This request takes the first part of that order; REQ-019 takes the rest and records the equivalent mutants.

## Scope
- Test-only stories (`kind: tests`, REQ-016/S-6), each proving behaviour the current code already has that a surviving mutant breaks, in the review's order: `story/green.ts` and `gate/run.ts`; `check/report.ts` and `measure/level-format.ts` (with `gate/required-items.ts`, as small); `story/fix.ts` (with the decisions after green of `story/run.ts` and `story/review.ts`); `story/review.ts`; `gate/verdict.ts` (with `gate/override.ts`, debt of REQ-016); `story/config.ts`.
- Each AC names, in the story's `Notes`, the file, line and mutant it kills.

## Out of scope
- Any change to the code: every story is `kind: tests` and lands as its red commit.
- `story/prompts.ts`: 187 unkilled mutants, 131 of them prompt wording. It needs a decision, not tests (question 1 of the specs PR).
- `story/sync.ts` (83.08 %): the W1 review listed it at 50 %; REQ-016/S-3 brought it over 80 %.
- Equivalent mutants: REQ-019/S-6 records them, after the stories of both requests have killed the mutants that share their key.
- The rest of the files under 80 % (REQ-019).

## Stories
- S-1 — The developer's helpers and prompt sections are proved
- S-2 — The gate run's decision check and checklist handling are proved
- S-3 — The coverage, level and semantic item reports are proved
- S-4 — The decisions after green are proved
- S-5 — The review file is validated field by field
- S-6 — The verdict file and the override are proved
- S-7 — The loop settings of the project file are proved

## Notes
**Measurement.** `pnpm mutation` on `main` at `77a3e19` (2026-12-12, 6 min): **80.98 %** (5,091 killed, 21 timeout, 756 survived, 446 no coverage, 1 equivalent). Files under 80 %, with survived (S) and no-coverage (NC) mutants, and where each is paid:

| File (`packages/kernel/src/`) | Score | S / NC | Main survivors | Story |
|---|---|---|---|---|
| `check/report.ts` | 0.00 | 0 / 8 | no unit test (CLI only) | REQ-018/S-3 |
| `measure/level-format.ts` | 0.00 | 0 / 11 | no unit test (CLI only) | REQ-018/S-3 |
| `story/prompts.ts` | 41.74 | 154 / 33 | prompt wording (131 `StringLiteral`) | question 1 |
| `gate/override.ts` | 58.02 | 6 / 28 | `parseReasonAndCause` untested (REQ-016/S-4) | REQ-018/S-6 |
| `story/green.ts` | 60.56 | 5 / 66 | `readProfileChecks`, `ruleCommand`, `problemLines` untested | REQ-018/S-1 |
| `gate/run.ts` | 62.07 | 36 / 19 | decision check of the specs gate, checklist mismatch | REQ-018/S-2 |
| `story/scope.ts` | 65.67 | 19 / 4 | `matchesWritable` globs (REQ-015/S-4) | REQ-019/S-3 |
| `measure/mutation.ts` | 67.55 | 35 / 26 | `readEquivalents` invalid files | REQ-019/S-1 |
| `check/coverage.ts` | 68.10 | 36 / 31 | template title scanner (REQ-016/S-5) | REQ-019/S-2 |
| `story/review.ts` | 69.74 | 60 / 32 | `readReview` messages, `readMutationSetting` | REQ-018/S-5, S-4 |
| `story/config.ts` | 71.68 | 29 / 35 | `readGateVerify`, `readTestBudget`, loop flags | REQ-018/S-7 |
| `check/forbidden.ts` | 74.55 | 22 / 6 | hunk headers, `\ No newline` | REQ-019/S-3 |
| `spec/project.ts` | 75.00 | 18 / 3 | `readComponentPaths`, level anchors | REQ-019/S-4 |
| `story/fix.ts` | 75.00 | 1 / 36 | `fixFindings` untested; #13's mutant | REQ-018/S-4 |
| `story/run.ts` | 76.11 | 15 / 12 | `nextAfterGreen`, `pauseUntil` (REQ-015/S-1) | REQ-018/S-4 |
| `gate/required-items.ts` | 76.19 | 5 / 0 | `SEMANTIC_ITEMS` | REQ-018/S-3 |
| `gate/verdict.ts` | 76.69 | 27 / 11 | `readVerdict` messages | REQ-018/S-6 |
| `story/reach.ts` | 77.68 | 20 / 5 | ESLint and compiler output parsing (REQ-015/S-5) | REQ-019/S-5 |
| `spec/playbook.ts` | 79.27 | 17 / 0 | problem messages | REQ-019/S-4 |

The full list of surviving mutants is in the specs PR. Every survivor of these files is either targeted by an AC, a candidate equivalent (REQ-019's Notes), or left with a reason in its story's `Notes`. Once both requests have landed and the equivalents are recorded, the stories' `Notes` project every file at or above 80 %, `check/forbidden.ts` lowest at about 83 %, and the whole score at about 91 % (`prompts.ts` unchanged).

**How the stories are written.** Each story is `kind: tests` (REQ-016/S-6): its tests must pass on the current code, it has no green step and no review, and it lands as its red commit; the specs gate's verifier judges it by `hold-on-current-code`. Each AC states a behaviour the current code has. Its `Notes` give the file, line and mutants the AC kills, and why no test names it yet: the survivors show that no unit test asserts it (Stryker runs the unit tests only, `vitest.mutation.config.ts`). Every example of every AC was run by hand against `main` at `77a3e19` before these specs were written. A story writes new test files only, unless its `Notes` say otherwise; no story changes a file under `src/`.

**Proof that the mutants die.** The red gate checks that the tests pass and name the ACs, not that they kill the mutants (REQ-016/S-6, out of scope). After the lot, `pnpm mutation` on the integration branch, run by hand before the PR as for REQ-017, gives the per-file scores in the PR body; a mutant an AC names that still survives is a finding of the lot PR, not a reopened story.

**Order and cost.** The stories do not depend on each other and run in their numbering order. The W1 review's order puts `story/green.ts` and `gate/run.ts` first; `story/sync.ts`, ninth in that order, is no longer under 80 %. Estimate: 7 test-author runs at 1.0 to 1.8 USD (REQ-017's simpler stories cost 0.6 to 1.0), about 10 USD with one retry in three, under the 40 USD request cap. REQ-019 follows this request; together they hold 13 stories, more than the 8 of a lot (ADR-0056), hence two requests.
