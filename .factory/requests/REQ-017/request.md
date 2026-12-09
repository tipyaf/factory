---
format: 1
id: REQ-017
type: improvement
title: Owning the W1 hotfix behaviours
wave: W2
components: [kernel]
rules: [TST-001, TST-002, TST-004, TST-005]
---
## Need
Seven kernel hotfixes went in outside the loop during W1 (`docs/bootstrap/reviews/W1.md`, findings 9 and 11). Three of them added behaviour that no story owns, so their tests name no acceptance criterion and break TST-001: the red gate's lint of the test files (#7), the isolation of the review's proof replays (#11), and the resumption of a fix round after its review red (#14). Three of them also named equivalent mutants (#11, #13, #16) that nobody recorded, so `pnpm mutation` counts them as survivors; of those, only #16's is on a mutated file and truly equivalent. Story 8 of the review's lot 2.0 table; decision 3 of 2026-12-09, option A of the lot 2.0 specs PR (#19).

## Scope
- One test-only story per hotfix behaviour: its ACs describe what the hotfix built, and the hotfix's existing tests are renamed so each title starts with the AC it proves.
- One test-only story that records, in `.factory/mutation/equivalent.yaml`, the equivalent mutant #16 named, with a test that keeps the entry tied to its expression; #11's mutants are on a file `pnpm mutation` does not mutate, and #13's can be killed by a test (left to the mutation-debt request).

## Out of scope
- Changing any behaviour: the stories prove the code as it is after lot 2.0.
- The agent environment of #11 (`agentEnv`): REQ-015/S-6 replaces it with an allowlist and its tests name that story's ACs.
- The tests of the other hotfixes: the review lists #7, #11 and #14 only. The tests of #12 and #13 (`fix-round-plan.test.ts`, `fix-test-gap.test.ts`) and of #16 (`lint-dispute.test.ts`, `green-lint-dispute.test.ts`) name no AC either; they are a finding for the W2 review, not stories here. #16 is covered here for its equivalent mutant only.
- The mutation-debt request of decision 3 (specified after this request).

## Stories
- S-1 — The red gate lints the red's test files
- S-2 — Proof replays run in a clean environment and their process group is killed
- S-3 — A fix round resumes after its review red
- S-4 — The equivalent mutant of the W1 hotfixes is recorded

## Notes
Runs right after lot 2.0b (REQ-016): every story is a test-only story (REQ-016/S-6). The `kind` key does not exist until REQ-016/S-6 lands (`fx spec check` refuses it as `UNKNOWN_KEY`), so these stories are written without it: once REQ-016/S-6 has landed, each story gets `kind: tests` with `fx spec amend` (REQ-016/S-3), which re-gates it under the verifier's `hold-on-current-code` rule. Until then their specs gates run under the rule of `main`.

The stories do not depend on each other. Each story's `Notes` say, for each AC, which code gives the behaviour today and why no test names the AC yet (the `hold-on-current-code` rule of REQ-016/S-6), and which existing tests the test author renames. Renaming keeps each test's body; the comment "Hotfix outside the story loop … (TST-001)" above each `describe` goes. Lot 2.0 changes some of these files (REQ-015/S-6 the agent part of `env.test.ts`, REQ-016/S-1 the fix round, REQ-016/S-4 the `--cause` of `fx story retry` in `fix-resume.test.ts`): the test author renames the tests as lot 2.0 left them.
