---
format: 1
id: REQ-020
type: improvement
title: Kernel follow-ups from lot 2.0, checks, records and the level count
wave: W2
components: [kernel]
rules: [CODE-001, CODE-002, CODE-003, CODE-004, TST-001, TST-002, TST-003, TST-004, TST-005]
---
## Need
Lot 2.0 and the mutation debt (REQ-015 to REQ-019) left findings that make every later W2 lot dearer or riskier (`docs/bootstrap/reviews/W2-findings.md`, PR #31). The loop's gates do not run the repository's own test rules, so a test that breaks `pnpm test` or `pnpm mutation` lands and is found only on the lot's branch or after the merge, and the test rules script reads fixture text as a skipped test (two hand corrections, `5146475` and `a055322`). The records the loop writes in the main checkout diverge from the records other worktrees commit, and `fx spec amend` commits on a merged request's old branch and records files of earlier amendments. And `fx level check`, which decides the promotion to L2, cannot see hand corrections and counts test-only stories as if they had been built.

## Scope
- `scripts/check-tests.ts` ignores matches inside string literals.
- The red gate and the fix round's red gate run the stack profile's test checks; the factory's profile names `scripts/check-tests.ts`.
- `pnpm mutation --dry-run` runs Stryker's initial test run only; CI runs it on every pull request.
- `fx state sync` merges records files that both sides extended, so no record is left to a hand reconciliation.
- `fx spec amend`: the branch of the lot that needs the amendment, the files of this amendment only, and its record in its own commit.
- `fx story correct` records a hand correction; `fx level check` counts it, and treats test-only stories apart.

## Out of scope
- A mutation proof in the red gate that tells a mutant-killing test from one that only passes (W2-findings, PR #28 finding 7): mutation stays per request (ADR-0014), in the acceptance stage of W5.
- Running Stryker's initial test run inside the story loop: at red the story's tests fail by design, which fails Stryker's initial run; the request run of lot 2.3 runs it once per request with the full suite.
- Moving the records out of the main checkout: they move to the database in W3 (ADR-0009, ADR-0062).
- Promotion to L2 itself: decided at the W2 review (user, 2026-12-12).

## Stories
- S-1 — check-tests ignores string literals
- S-2 — The red gates run the profile's test checks
- S-3 — Stryker's initial test run on every pull request
- S-4 — fx state sync merges extended records
- S-5 — fx spec amend on the lot's branch
- S-6 — Hand corrections and test-only stories in the level count

## Notes
Lot 2.1, the first lot of W2 and the first code lot after lot 2.0b. Its stories run under the reviewer's trial at effort medium (W1 review, decision 4; `.factory/project.yaml` from the W2 specs PR): the first ten reviewed stories from REQ-020/S-1 on are compared with the reviewer at effort high in lots 2.0a and 2.0b (ADR-0047).

Integration tests build their repositories with `withStoryRepo`, `fakeClaude`, `redDone`, `greenDone`, `jsonLines` and `appendLine` of `packages/kernel/test/support/story-repo.ts`, and copies of the repository with `withTempWorkspace` of `packages/kernel/test/support/temp-workspace.ts`; fixture stories use `REQ-010`, which is reserved. A destination request of `fx spec amend --on` in a fixture uses `REQ-999`, which names no AC anywhere.

Fail-before-code: each story's `Notes` say how each AC fails on `main` at `f26fb27`. Existing tests whose expectations a story changes are listed under "Existing tests to update".

After this lot is merged, the orchestrator records the two hand corrections of lot 2.0 with `fx story correct` (S-6): `REQ-016/S-6` (`5146475`) and `REQ-017/S-4` (`a055322`), both with cause `kernel`: each worked around a defect of the factory's own tooling (the test rules script, S-1; the mutation sandbox, S-3), not of the story.
