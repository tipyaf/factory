# Register of overrides and hand corrections

Every gate override recorded in [`.factory/state/overrides.jsonl`](../../.factory/state/overrides.jsonl) and every hand correction a lot PR body declares, with counts per wave, per cause and per kind, and what `fx level check` counts today. Data only, no recommendation.

**As of** `4db0685` (`origin/main`, 2026-12-12 23:52 UTC); all dates in this file are UTC. Sources: `overrides.jsonl` at `4db0685` (20 records); the bodies of PRs [#3](https://github.com/tipyaf/factory/pull/3) to [#65](https://github.com/tipyaf/factory/pull/65) (searched for "hand", "override", "squash", "by hand"); `packages/kernel/src` at `4db0685`.

**Scope note.** The task scoped the PR search to #3 to #60; `origin/main` advanced to `4db0685` (PR #65, lot 2.2) while the task ran. PR #65 adds 2 override records and 1 declared hand correction (`49cbb93`), so it is included to keep the register complete. PRs #61 to #64 are docs PRs and declare no override or hand correction.

**Method.** Reason quotes are excerpts of the recorded reason or PR sentence, at most 25 words; `…` marks text left out (the full text is in the cited source). Cause is the record's `cause` field (added by REQ-016/S-4) or an explicit declaration in a PR body; "not recorded" means neither. Wave mapping follows [03-waves.md](../bootstrap/03-waves.md): W1 = lots 1.0 to 1.5; lot 2.0 sits in the W2 section "Before W2's lots"; lots 2.1 and 2.2 are W2's lots.

## 1. Gate overrides (`.factory/state/overrides.jsonl` at `4db0685`, 20 records)

All 20 records: level `L1`, stage `build`, `by` `yannickb`. Line numbers are the lines of `overrides.jsonl` at `4db0685`.

| # | Date | Request/story | Kind | Cause | Reason (quoted, ≤25 words) | Source |
|---|---|---|---|---|---|---|
| 1 | 2026-12-07 | REQ-006/S-5 | override | not recorded | "W0 tests unit/story/green.test.ts REQ-004/S-5/AC-1 and AC-4 broken by S-5 … fixed by hand in 7fd1f47 (user choice A)" | [overrides.jsonl line 1](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 2 | 2026-12-07 | REQ-006/S-6 | override | not recorded | "W0 test integration/story/run.test.ts REQ-004/S-7/AC-1 broken by S-6 (state commit after land, missed by the S-6 spec), fixed by hand in 7fd1f47 (user choice A)" | [overrides.jsonl line 2](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 3 | 2026-12-07 | REQ-014/S-2 | override | not recorded | "kernel permission bug (relative rules lost after cd), fixed by hotfix PR #4, user choice A" | [overrides.jsonl line 3](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 4 | 2026-12-07 | REQ-008/S-3 | override | not recorded | "red test failed lint (unused const), unlintable at red, developer cannot edit tests; reset and rerun from red, user choice A" | [overrides.jsonl line 4](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 5 | 2026-12-08 | REQ-008/S-3 | override | not recorded | "red test failed lint again (restrict-plus-operands), unlintable at red; … reset and rerun from red, user choice A hotfix lint" | [overrides.jsonl line 5](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 6 | 2026-12-08 | REQ-008/S-7 | override | not recorded | "red test failed lint (no-unsafe-return), unlintable at red; red gate lint hotfix PR #7 merged; reset and rerun from red, user choice A hotfix lint" | [overrides.jsonl line 6](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 7 | 2026-12-08 | REQ-008/S-8 | override | not recorded | "W0 test integration/toolchain/mutation.test.ts REQ-001/S-3/AC-1 and AC-2 broken by S-8 … setup fixed by hand in 5aaff0d (user choice A)" | [overrides.jsonl line 7](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 8 | 2026-12-08 | REQ-009/S-1 | override | not recorded | "red test type error TS4111 (noPropertyAccessFromIndexSignature) at dispute.test.ts:15; red gate does not typecheck tests; … reset and rerun from red, orchestrator choice A" | [overrides.jsonl line 8](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 9 | 2026-12-08 | REQ-012/S-1 | override | not recorded | "review_red_failed: test-gap findings could not pass the fix round (REQ-011 design gap); hotfix PR #12 merged; orchestrator choice A" | [overrides.jsonl line 9](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 10 | 2026-12-08 | REQ-012/S-3 | override | not recorded | "review_failed: subscription usage limit (API 429) during review; infrastructure, not the story; orchestrator decision" | [overrides.jsonl line 10](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 11 | 2026-12-08 | REQ-012/S-4 | override | not recorded | "review_red_failed: fix-round red gate judged pre-existing tests + replay before commit (REQ-011/PR #12 defects); hotfix PR #13 merged; orchestrator choice A" | [overrides.jsonl line 11](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 12 | 2026-12-09 | REQ-012/S-7 | override | not recorded | "stuck: developer runs killed by the usage limit; … hotfix PR #14 merged; orchestrator choice A" | [overrides.jsonl line 12](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 13 | 2026-12-09 | REQ-013/S-2 | override | not recorded | "stuck: red test lint error visible only after green (typed lint, module missing at red); … hotfix PR #16 merged; orchestrator choice D" | [overrides.jsonl line 13](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 14 | 2026-12-09 | REQ-015/S-2 | override | not recorded | "reviewer run cut by the subscription 5-hour usage limit (W1 finding 4, fixed by REQ-015/S-1 once merged); no code or spec problem" | [overrides.jsonl line 14](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 15 | 2026-12-11 | REQ-015/S-2 | override | not recorded | "review_red runs refused by the subscription weekly usage limit (429 usage_limit_reached, 0 tokens); W1 finding 4, fixed by REQ-015/S-1 once merged" | [overrides.jsonl line 15](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 16 | 2026-12-11 | REQ-015/S-4 | override | not recorded | "ruling of a fix-round dispute refused by the full red gate (kernel defect, hotfix PR #21)" | [overrides.jsonl line 16](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 17 | 2026-12-12 | REQ-020/S-2 | override | spec | "S-2 Notes amended (fx spec amend): existing readers of node-ts.yaml listed; rerun red so test author updates them" | [overrides.jsonl line 17](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 18 | 2026-12-12 | REQ-020/S-2 | override | kernel | "commit-order: the re-red after retry --cause spec (Notes amendment fa8efbf) leaves a second red commit (f8616f2, f83d781); … kernel gap, land does not accept a re-red" | [overrides.jsonl line 18](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 19 | 2026-12-12 | REQ-021/S-2 | override | test | "review fix round: the test author edited existing it blocks, so roundResults counted no new test (PROOF_STILL_FAILS); … rerun with new it titles naming REQ-021/S-2/AC-2" | [overrides.jsonl line 19](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |
| 20 | 2026-12-12 | REQ-021/S-2 | override | spec | "spec Notes amended: fix round must add new it cases with new titles" | [overrides.jsonl line 20](https://github.com/tipyaf/factory/blob/4db0685/.factory/state/overrides.jsonl) |

Cross-checks: the W1 review ([PR #18](https://github.com/tipyaf/factory/pull/18)) reports "13 on 12 stories" at the end of W1, which is lines 1 to 13 (REQ-008/S-3 appears twice); [PR #32](https://github.com/tipyaf/factory/pull/32) reports "16 overrides (13 after fail, 3 after pass, all build, none carrying a `cause` field)" at `4c0cd67`, which is lines 1 to 16 (lines 1, 2 and 7 have `previous_result: "pass"`; the `cause` field was added by REQ-016/S-4 after them).

## 2. Hand corrections declared in lot PR bodies (11)

Each row is a correction a lot PR body declares: a hand commit, a squash, or a spec amendment committed by hand. The four W1 amendment rows (H3, H4, H6, H7) predate `fx spec amend` (it lands in lot 2.0b, [03-waves.md](../bootstrap/03-waves.md) line 66): `amendments.jsonl` at `4db0685` holds 7 records, all 2026-12-12, none from W1. The W1 review ([PR #18](https://github.com/tipyaf/factory/pull/18)) aggregates the four commits as "Plus 6 ACs amended by hand" (itemized in section 5). None is an override record; none was recorded with `fx story correct` (the command exists only from lot 2.1: [PR #60](https://github.com/tipyaf/factory/pull/60), [PR #65](https://github.com/tipyaf/factory/pull/65)).

| # | Date | Request/story | Kind | Cause | Reason (quoted, ≤25 words) | Source |
|---|---|---|---|---|---|---|
| H1 | 2026-12-07 | REQ-006/S-5, S-6 (W0 tests; commit `7fd1f47`) | hand commit | not recorded | "The user chose to fix them by hand and to record overrides" | [PR #3](https://github.com/tipyaf/factory/pull/3); pairs with override records 1 to 2 |
| H2 | 2026-12-07 | REQ-014/S-2 (kernel permission bug; hotfix PR #4) | hand commit | not recorded | "Hand fix outside the story loop, approved by the user at L1 (lot 1.0b, option A)" | [PR #4](https://github.com/tipyaf/factory/pull/4); pairs with override record 3 (reason names "kernel permission bug") |
| H3 | 2026-12-07 | REQ-007/S-4, S-5 AC-1 (commit `dd5646f`) | amendment by hand | not recorded | "Their tests would have passed before any code, so the red gate (`RED_NOT_FAILING`) would have refused both stories" | [PR #6](https://github.com/tipyaf/factory/pull/6) ("Commit `dd5646f`, by hand, with the specs gate records") |
| H4 | 2026-12-07 | REQ-008/S-3 AC-2 (commit `9808b4b`) | amendment by hand | not recorded | ""At the budget … reports no `RED_OVER_BUDGET`" could not fail before code: `checkRed` never reported it" | [PR #8](https://github.com/tipyaf/factory/pull/8); "Overrides and spec amendments (L1 corrections, all decided by the user)", item 1: "committed in `9808b4b`" |
| H5 | 2026-12-08 | REQ-008/S-8 (W0 mutation test; commit `5aaff0d`) | hand commit | not recorded | "The test setup was fixed by hand in `5aaff0d` (assertions unchanged)" | [PR #8](https://github.com/tipyaf/factory/pull/8); pairs with override record 7 |
| H6 | 2026-12-08 | REQ-009/S-3 AC-2 (commit `975c222`) | amendment by hand | not recorded | "AC-2 as written passed before any code — … so its red test would have failed the red gate with `RED_NOT_FAILING`" | [PR #9](https://github.com/tipyaf/factory/pull/9); "Spec amendments" item 1: "(commit 975c222, orchestrator choice A)" |
| H7 | 2026-12-08 | REQ-012/S-4, S-5 AC-4 (commit `942f237`) | amendment by hand | not recorded | "S-4 and S-5 had an AC-4 that could not fail before code … folded into AC-3, AC-4 removed, later ACs renumbered" | [PR #15](https://github.com/tipyaf/factory/pull/15); "Spec amendments": "Orchestrator choice A: folded into AC-3 … (commit 942f237)" |
| H8 | 2026-12-12 | REQ-016/S-6 (check-tests false positive; commit `5146475`) | hand commit | kernel | "`scripts/check-tests.ts` read the text `describe.skip(` inside a fixture string of `red-kind.test.ts` (S-6 review test) as a skipped test and failed `pnpm test`" | [PR #25](https://github.com/tipyaf/factory/pull/25); cause declared in [PR #42](https://github.com/tipyaf/factory/pull/42) ("both with cause `kernel`"); PR #25's own table: "Tooling false positive; test semantics unchanged" |
| H9 | 2026-12-12 | REQ-017/S-4 (mutation sandbox; commit `a055322`) | hand commit | kernel | "`pnpm mutation` stopped at Stryker's initial test run. In the sandbox, Stryker instruments `dispute.ts`" | [PR #26](https://github.com/tipyaf/factory/pull/26); cause declared in [PR #42](https://github.com/tipyaf/factory/pull/42); PR #26's own table: "tooling: mutation sandbox instruments source read by the test" |
| H10 | 2026-12-12 | REQ-020/S-2 (two red commits `f8616f2`, `f83d781` squashed into `f208da9`) | squash | not recorded | "the two red commits `f8616f2` and `f83d781` were squashed into `f208da9`" | [PR #60](https://github.com/tipyaf/factory/pull/60); pairs with override record 18 (cause `kernel`); "Not recorded with `fx story correct`: the command exists only from this lot" |
| H11 | 2026-12-12 | REQ-021 lot (`equivalent.yaml` entries of `story/config.ts`; commit `49cbb93`) | hand commit | not recorded | "the two `equivalent.yaml` entries of `story/config.ts` that S-3 shifted move from line 120 to 124 and from 144 to 152" | [PR #65](https://github.com/tipyaf/factory/pull/65); "the correction is on the lot, not on a story" |

## 3. Counts

Totals: **20 overrides** (section 1) + **11 hand corrections** (section 2) = **31 rows**.

### Per wave

| Wave | Lot(s) | Overrides | Hand corrections | Total |
|---|---|---|---|---|
| W1 | 1.0 to 1.5 (PRs #3 to #17) | 13 (lines 1 to 13) | 7 (H1 to H7) | 20 |
| W2, before W2's lots | 2.0 (PRs #22 to #31) | 3 (lines 14 to 16) | 2 (H8, H9) | 5 |
| W2's lots | 2.1 to 2.2 (PRs #60, #65) | 4 (lines 17 to 20) | 2 (H10, H11) | 6 |
| **Total** | | **20** | **11** | **31** |

### Per cause

| Cause | Overrides | Hand corrections | Total |
|---|---|---|---|
| `spec` | 2 (lines 17, 20) | 0 | 2 |
| `test` | 1 (line 19) | 0 | 1 |
| `kernel` | 1 (line 18) | 2 (H8, H9) | 3 |
| not recorded | 16 (lines 1 to 16) | 9 (H1 to H7, H10, H11) | 25 |
| **Total** | **20** | **11** | **31** |

### Per kind

| Kind | Overrides | Hand corrections | Total |
|---|---|---|---|
| override | 20 | 0 | 20 |
| hand commit | 0 | 6 (H1, H2, H5, H8, H9, H11) | 6 |
| amendment by hand | 0 | 4 (H3, H4, H6, H7) | 4 |
| squash | 0 | 1 (H10) | 1 |
| **Total** | **20** | **11** | **31** |

## 4. What `fx level check` counts today

Read at `4db0685` (the rule, not a run; `fx` was not run for this file):

- `packages/kernel/src/measure/level.ts:4-5` — the comment "Consecutive stories without a human correction needed to leave L1 (ADR-0052)" (line 4) on `L1_THRESHOLD = 10` (line 5).
- `packages/kernel/src/measure/level.ts:53` — the human corrections counted are the union of `overrides.jsonl` and `corrections.jsonl` records with `level === "L1"` (`[...input.overrides, ...(input.corrections ?? [])]`).
- `packages/kernel/src/measure/level.ts:54` — every target with such a record is in the `corrected` set.
- `packages/kernel/src/measure/level.ts:56-60` — the counted events, sorted by time: the L1 `landed` steps whose target is not test-only, plus every human-correction record.
- `packages/kernel/src/measure/level.ts:62-65` — the count walks the events (line 64: `count = event.landed && !corrected.has(event.target) ? count + 1 : 0;`): a landing whose target is not in `corrected` increments the count; every other event — a correction record (override or correction), or a landing whose target is in `corrected` — resets the count to 0.
- `packages/kernel/src/measure/level.ts:66-67` — test-only landings (`kind: tests`, read from each landed target's story file by `testOnlyTargets` at `packages/kernel/src/cli/commands/level.ts:20-31`) neither add to nor reset the count; they are reported separately as `testsOnly`. Promotion needs `count >= 10`.
- `packages/kernel/src/measure/level.ts:36-46` — `findBypasses`: every landing with no passing `build` gate at or before it, at any level (reported alongside the count).
- The CLI reads the files at `packages/kernel/src/cli/commands/level.ts:54-61`: `steps.jsonl` (line 54), `gates.jsonl` (line 58), `overrides.jsonl` (line 59), `corrections.jsonl` (line 60), test-only targets (line 61). The record shapes: `OverrideRecord` at `packages/kernel/src/state/records.ts:34-44` (`cause?: OverrideCause` optional, line 43) and `CorrectionRecord` at `packages/kernel/src/state/records.ts:47-55` (`cause: OverrideCause` required, line 53).

At `4db0685`, `.factory/state/corrections.jsonl` **does not exist** (the file was added with `fx story correct` in lot 2.1, [PR #60](https://github.com/tipyaf/factory/pull/60); no correction was ever recorded with it: PR #60 and PR #65 each state their hand correction was "Not recorded with `fx story correct`"). So the only correction records `fx level check` counts today are the **20 overrides** of section 1; the 11 hand corrections of section 2 are invisible to it.

Recorded statements of the count (not runs of `fx` for this file): [PR #22](https://github.com/tipyaf/factory/pull/22) `fx level check`: "L1 → L2: 2/10 consecutive stories without human correction — not met" (lot 2.0a); [PR #25](https://github.com/tipyaf/factory/pull/25): "8/10 … not met. The hand correction of S-6 is not an override record, so it is not counted"; [PR #26](https://github.com/tipyaf/factory/pull/26): "L1 → L2: 12/10 consecutive stories without human correction — met". "**Criterion met by the script, not promoted**: promotion to L2 is the user's decision, outside this lot", and "It does not count the hand corrections of lot 2.0b (`5146475`) and of this lot (`a055322`), because they are not override records"; [03-waves.md:73](../bootstrap/03-waves.md): "`fx level check` says 12/10, but promotion is decided at the W2 review, once it counts hand corrections and treats test-only stories deliberately, REQ-020/S-6".

## 5. Hand steps declared in lot PR bodies that are not corrections (not counted above)

Listed for completeness; each is a hand step, not a correction of code, a test or a spec:

- [PR #3](https://github.com/tipyaf/factory/pull/3): state records "Committed by hand with each landing as `state(REQ-006/S-n): records`" (bookkeeping of the lot that introduces the state commit, ADR-0062).
- [PR #5](https://github.com/tipyaf/factory/pull/5): "Nothing was committed by hand except the merge of `main` into the integration branch" (merge management, not a correction).
- [PR #8](https://github.com/tipyaf/factory/pull/8): under "Other hand steps (no override)": `main` merged into the integration branch (`5393d44`, PR #7) before the S-3 and S-7 reruns (merge management, not a correction).
- [PR #14](https://github.com/tipyaf/factory/pull/14) and [PR #15](https://github.com/tipyaf/factory/pull/15): merge conflicts in `packages/kernel/src/loop/fix.ts` "Resolved by hand" (merge management, twice in PR #15: "both merges of main into this branch").
- [PR #17](https://github.com/tipyaf/factory/pull/17): "Setup (hand commit `48aa294`)" — the `spike` component set up by hand before its stories (setup, not a correction).
- [PR #20](https://github.com/tipyaf/factory/pull/20): `main`'s records "fast-forwarded by hand" after a `STATE_DIVERGED` (record sync, not a correction).
- [PR #22](https://github.com/tipyaf/factory/pull/22): "the S-4 cost cap raised to 7 USD with the user's approval, then restored" (config, "outside the override records"); "one stop by hand (S-5)" (a usage-limit pause, no override, [PR #25](https://github.com/tipyaf/factory/pull/25): "it paused S-5 once, with no override").
- [PR #31](https://github.com/tipyaf/factory/pull/31): the REQ-017/S-4 amendment text "had to be re-committed by hand" (`b51dec5`) because `fx spec amend` committed on the old integration branch (the amendment itself was made by `fx spec amend`, a kernel command).
- [PR #60](https://github.com/tipyaf/factory/pull/60): amendment `fa8efbf` via `fx spec amend REQ-020/S-2` (kernel command; it is override record 17, counted in section 1).
- [PR #65](https://github.com/tipyaf/factory/pull/65): the REQ-021/S-2 cost cap raised to 6 in `7538c01` (2026-12-12T23:30:04Z, `cost_caps.story` 5 → 6 in [`.factory/project.yaml`](../../.factory/project.yaml), with the user's approval « Oui, monte à 6 ») and set back to 5 in `9d255e4` (23:31:26Z, after S-2 landed, before S-3 started) — a configuration change per [ADR-0066:14](../decisions/ADR-0066-configurable-cost-caps.md) ("Reaching a cap is not a defect and needs no override. A human raises the cap in `project.yaml` (a configuration change, in a commit), or stops the story."), not a correction of a gate result: the `fx level check` count is unchanged under any reading ([l2-readiness.md](l2-readiness.md) §4). Note added 2026-12-13 per the orchestrator's OQ3 answer (T-39); it is a §5 note, not a register row — sections 1 to 3 keep their counts (20 overrides + 11 hand corrections = 31 rows).
- [PR #18](https://github.com/tipyaf/factory/pull/18) (W1 review) aggregates: "Plus 6 ACs amended by hand (they held before any code)" — all 6 are amendment rows of section 2, each declared in its lot PR: REQ-007/S-4 AC-1 and S-5 AC-1 (commit `dd5646f`, row H3, [PR #6](https://github.com/tipyaf/factory/pull/6)), REQ-008/S-3 AC-2 (`9808b4b`, row H4, [PR #8](https://github.com/tipyaf/factory/pull/8)), REQ-009/S-3 AC-2 (`975c222`, row H6, [PR #9](https://github.com/tipyaf/factory/pull/9)), REQ-012/S-4 AC-4 and S-5 AC-4 (`942f237`, row H7, [PR #15](https://github.com/tipyaf/factory/pull/15)); 2 + 1 + 1 + 2 = 6 ACs.