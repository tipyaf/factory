---
format: 1
id: REQ-058
type: improvement
title: Tests on the fragile scheduler, loop and guard files before lot 3.5
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Lot 3.4: improvement 9 of the [W2 review](../../../docs/bootstrap/reviews/W2.md#7-rulings-and-decisions) (test-only stories on the fragile files, no new feature there before), row C-MUT of the [W2 debt list](../../../docs/bootstrap/reviews/W2-debt.md). Lot 3.5 adds features to the scheduler and the story loop: a run without a person has to stop where the tests say it stops.

**Why the scores are low** (read on `main` at `50b14973`, and the mutation run on `a493f1cb`, killed / total mutants):
- Stryker runs the unit tests only (`vitest.mutation.config.ts`). A behaviour proved by an integration test counts as not covered.
- `.factory/project.yaml` declares `src/loop/**` as input and output: the loop files are never mutated and have no score.
- `story/schedule-lines.ts` (0 / 162) and `story/schedule-format.ts` (0 / 118) have no unit test; the integration tests of `fx schedule` run them.
- `check/box-guard.ts` (42 / 115) and `story/red-check.ts` (12 / 79) have unit tests for part of their exports only.
- Row D-67: `loop/review.ts` removes `.fx/proofs` on four exits; a test checks one.
- Row D-67: the exits of `loop/review.ts` on a failed run (lines 135-136) and on a usage pause (lines 140-141) are run by no integration test of the review and the fix round.

**Run by no `fx` process of the related integration tests** (V8 coverage, 2026-12-23; some are run inside the test process, see the Risks of the architecture):
- scheduler lines: the output of a blocked unit, `parseCommandEntry`, the waits `failed` and `merge`, the `deviations` block of `fx schedule plan`;
- fix round: the refusal for changed tests in `loop/fix.ts` (lines 164-165; since REQ-056 one test runs these lines, with a record that cannot be checked, none with a changed test) and the closing `review closed on resume` (lines 175-178);
- box guard: a risk record that is not JSON.

## Scope
Three stories of kind tests, chosen by the risk for lot 3.5. No source file changes.
- S-1: the lines the scheduler prints and reads (`story/schedule-lines.ts`, `story/schedule-format.ts`).
- S-2: the exits of the review and of the fix round (`loop/review.ts`, `loop/fix.ts`).
- S-3: which risk record the box guard reads and accepts, what `fx red-check` accepts and when its stop hook runs the pre-check (`check/box-guard.ts`, `story/red-check.ts`). Which commands the guard stops is already proved by REQ-051/S-4/AC-1: no story adds a test for it.

Target for each mutated file taken: 80 % of its mutants killed (ADR-0014), reached through criteria that name a behaviour, at most 3 tests per criterion (ADR-0012). No test is added only to raise a score.

## Out of scope
- Every other file of row C-MUT: `story/correct.ts`, `story/green.ts`, `story/amend.ts`, `story/prompts.ts`, `check/test-rules.ts`, `story/schedule-guard.ts`; they stay in C-MUT.
- `measure/`, `spec/`, `check/box-ci.ts`, `check/box-host.ts`.
- Fixing a defect that a mutant reveals: it is recorded here and fixed by another request.
- The test configuration of Stryker: integration tests stay outside it.

## Stories
- S-1 — Tests on the lines the scheduler prints and reads
- S-2 — Tests on the exits of the review and of the fix round
- S-3 — Tests on the decisions of the box guard and of the red stop hook

## Notes
**Design step skipped**: this request changes no screen.

**Security** (SEC-150 of the [checklist](../../../docs/analyses/security-checklist-w3-w5.md)): this request touches SEC-150 only. It adds tests and changes no source file, so no protection changes. S-3 proves decisions of the box guard (ADR-0071); what that guard does not protect against stays as ADR-0071 states.

No security item: this request adds tests only and changes no source file, so no protection changes.

**Order**: the build starts after REQ-056 is merged. REQ-056 changes `loop/fix.ts`: no criterion here reads the form of a `red`, `review_red` or `ruling` record.
