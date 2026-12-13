# Scope list of lot 2.4 (tests debt), consolidated

- Data as of `origin/main` commit `350aa77` (2026-12-12), verified with `git rev-parse --short origin/main`. Every `file:line` and every record below was read at that commit; every figure comes from a command in the [appendix](#appendix--commands).
- Purpose: lot 2.4's row ([03-waves.md](../bootstrap/03-waves.md)) names its sources; this document consolidates them into one table of concrete items, each with its source. Input for lot 2.4's specs. Data only: no story split, no recommendation. The REQ-024 specs are written (2026-12-13, expanded per the orchestrator's fix of 2026-12-13): the story split, the rows that need no action, the deferred candidate and the rows that wait for a later lot are in [the stories of REQ-024](#the-stories-of-req-024-2026-12-13) below; the table stays the data base.
- The structural survivors of `story/prompts.ts` (~56) are left out of this table: they need `pnpm mutation`, which this task forbids (one line, per the task).

## The table

| # | Item | Source | State at `350aa77` |
|---|---|---|---|
| a1 | `fix-test-gap.test.ts` — 5 real test titles: "closes a gap-only round with the tests alone…" (:57), "judges only the new test of an edited test file…" (:72), "closes a mixed round: the gap by its tests, the bug by the developer…" (:84), "takes back a failed round's commit and records it…" (:103), "lands a reviewed story whose review was closed by tests alone" (:123) | added by hotfix PR #12 (`672a291`, REQ-012/S-1), changed by PR #13 (`b022b02`, REQ-012/S-4); listed in [tests-without-ac.md](tests-without-ac.md) | none of the 5 titles names an AC today |
| a2 | `fix-round-plan.test.ts` — 7 real test titles (:14, :28, :37, :48, :53, :63, :82) | added by hotfix PR #13 (`b022b02`); listed in [tests-without-ac.md](tests-without-ac.md) | none of the 7 titles names an AC today |
| a3 | `green-lint-dispute.test.ts` — 2 real test titles (:49, :71) | added by hotfix PR #16 (`685eff1`, REQ-013/S-2); listed in [tests-without-ac.md](tests-without-ac.md) | neither title names an AC today |
| a4 | `lint-dispute.test.ts` — 12 real test titles (:46, :54, :61, :65, :70, :77, :88, :93, :100, :108, :113, :119) | added by hotfix PR #16 (`685eff1`); listed in [tests-without-ac.md](tests-without-ac.md) | none of the 12 titles names an AC today |
| a5 | PR #12's unit test file `test/unit/story/fix-test-gap.test.ts` | PR #13's diff deletes it (+0/−44) | does not exist at `350aa77` |
| b1 | `agentEnv` allowlist: `PATH`, `HOME`, `TMPDIR`, `LANG`, `TERM`, `USER`, `LOGNAME`, `SHELL`, `TZ`, `CI` ([env.ts:5-16](../../packages/kernel/src/engine/env.ts)), `LC_*` ([env.ts:19](../../packages/kernel/src/engine/env.ts)), `CLAUDE_CONFIG_DIR` ([env.ts:31](../../packages/kernel/src/engine/env.ts)), `FX_*` ([env.ts:32](../../packages/kernel/src/engine/env.ts)) | [packages/kernel/src/engine/env.ts](../../packages/kernel/src/engine/env.ts) | the allowlist itself is pinned by AC-named tests: `REQ-015/S-6/AC-1` at [env.test.ts:23](../../packages/kernel/test/unit/engine/env.test.ts) and [:46](../../packages/kernel/test/unit/engine/env.test.ts) (every allowlisted name kept, look-alikes dropped) |
| b2 | `proofEnv` allowlist (same `PROOF_VARIABLES` + `LC_*`) | [env.ts:22-28](../../packages/kernel/src/engine/env.ts) | pinned by `REQ-017/S-2/AC-1` at [env.test.ts:94](../../packages/kernel/test/unit/engine/env.test.ts) (keeps), `REQ-017/S-2/AC-2` at [:98](../../packages/kernel/test/unit/engine/env.test.ts) (drops others) and [:114](../../packages/kernel/test/unit/engine/env.test.ts) (drops a variable without a value) |
| b3 | The three "agent environment" tests: "drops the credentials and the variables without a value" ([env.test.ts:6](../../packages/kernel/test/unit/engine/env.test.ts)), "leaves the given environment unchanged" (:11), "gives an empty environment when none is given" (:17) | hotfix PR #11 (`ed12bfe`); the file's own comment at [env.test.ts:4](../../packages/kernel/test/unit/engine/env.test.ts): "no AC owns the agent environment yet (TST-001)"; [tests-without-ac.md](tests-without-ac.md) "The partial case"; REQ-017's request.md lists agentEnv out of scope | none of the 3 titles names an AC; lot 2.4's row owns `agentEnv`'s allowlist by AC-named tests |
| c1 | REQ-016 review advisory (low, CODE-004): "readMutationSetting, a pure decision in src/story (business_logic, mutated), has no unit test…" | REQ-016/S-1 review step, 2026-12-11T22:53:13Z, `.factory/state/steps.jsonl` at `350aa77`; code: [story/review.ts](../../packages/kernel/src/story/review.ts) | `story/review.ts` has no commit since that review |
| c2 | REQ-016 review advisory (low, CODE-002): "fx spec amend reports a missing specs checklist as `CHECKLIST_MISSING` with an empty file (`"path":""`), although the checklist path is known (`outcome.missing`)…" | REQ-016/S-3 review step, 2026-12-11T23:11:52Z; code: [loop/amend.ts:87](../../packages/kernel/src/loop/amend.ts) | `loop/amend.ts` changed since: `f0b9cbd` (REQ-016/S-3 review fix) — but only the acceptance condition (the `amendAccepted` import and line 90); the pointed-at line 87 is unchanged |
| c3 | REQ-016 review advisory (medium, CODE-004): "planOverride's cause check has no unit test: removing the OVERRIDE_CAUSE push from planOverride leaves every unit test… green" | REQ-016/S-4 review step, 2026-12-11T23:22:38Z; code: [gate/override.ts](../../packages/kernel/src/gate/override.ts) | `gate/override.ts` has no commit since that review |
| c4 | REQ-016 review advisory (low, CODE-004): "parseReasonAndCause, a pure decision in src/gate/override.ts (mutated folder), has no unit test…" | REQ-016/S-4 review step, 2026-12-11T23:22:38Z; code: [gate/override.ts](../../packages/kernel/src/gate/override.ts) | `gate/override.ts` has no commit since that review |
| c5 | REQ-016 review advisory (medium, CODE-004): "The STORY_KIND_TESTS refusals of green, review and fix and the `land` next step of status are proved by no test, and the step plan by kind is decided in io (src/loop, src/cli)…" | REQ-016/S-6 review step, 2026-12-12T01:59:27Z; code: [loop/story-tests.ts](../../packages/kernel/src/loop/story-tests.ts), [cli/commands/story.ts](../../packages/kernel/src/cli/commands/story.ts) | neither file has a commit since that review |
| d1 | The five files of [tests-without-ac.md](tests-without-ac.md) (fixture-aware reading): `fix-dispute.test.ts` (1 title, :36), `fix-test-gap.test.ts` (5), `green-lint-dispute.test.ts` (2), `fix-round-plan.test.ts` (7), `lint-dispute.test.ts` (12) — 27 real titles | the file's table, at its commit `f99e956` | recount at `350aa77`: all 27 titles still exist and still name no AC; `git log f99e956..origin/main` over the six files (with `env.test.ts`) is empty — 0 changed since that file's commit |
| d2 | The partial case of [tests-without-ac.md](tests-without-ac.md): the 3 "agent environment" tests of `env.test.ts` (row b3) | the file's section "The partial case" | still 3 titles without an AC at `350aa77` (same commit check as d1) |
| e1 | `equivalent.yaml` entry `gate/run.ts:101` `ArrayDeclaration` ("The extra text names no file, and fingerprints skip files that do not exist.") | [.factory/mutation/equivalent.yaml](../../.factory/mutation/equivalent.yaml) lines 45-49 | [gate/run.ts:101](../../packages/kernel/src/gate/run.ts) still holds an array declaration: `const anchors: string[] = [];` |
| e2 | `equivalent.yaml` entry `gate/run.ts:102` `ArrayDeclaration` ("Without a checklist, a text item has no anchor and is skipped.") — the entry lot 2.4's row calls stale and drops | [.factory/mutation/equivalent.yaml](../../.factory/mutation/equivalent.yaml) lines 50-54; lot 2.4 row [03-waves.md:80](../bootstrap/03-waves.md) | [gate/run.ts:102](../../packages/kernel/src/gate/run.ts) still holds an array literal: `for (const item of checklist?.items ?? []) {` — the `?? []` fallback the entry's reason describes. The `EQUIVALENT_STALE` flag means "no surviving mutant matches <mutator> at line <line>" ([measure/mutation.ts:114](../../packages/kernel/src/measure/mutation.ts)), not that the line moved; confirming it needs `pnpm mutation`, which is forbidden here |

## The stories of REQ-024 (2026-12-13)

The specs are written (`.factory/requests/REQ-024/`, specs PR #77 to `main`, expanded per the orchestrator's fix of 2026-12-13): lot 2.4's tests debt. Lot 2.3 (REQ-022, PR #73) is merged (`634ee4b`, 2026-12-13) and lot 2.3b (REQ-023, PR #74) is merged (`bf28fe0`). The table above stays the data base; every row is covered by a story, needs no action, or waits for a later lot — the last two groups are listed below and in the specs PR's body for the user's decision. The figures were verified on `main` at `bf28fe0`: the run's report `reports/mutation/mutation.json` (git-ignored, not committed) was on PR #73's integration tip `1fe52a4` — identical to the merge for the files of this scope, unchanged since `634ee4b` — and PR #73's body matches the report; the `EQUIVALENT_STALE` matching of the 54 entries was re-checked read-only over the report.

| Story | Table rows | What it does |
|---|---|---|
| S-1 | — (T-44 candidate) | Mutation NoCoverage of `story/request.ts` — 43.48 % (50 killed of 115 mutants, 4 survived, 61 without coverage): unit tests for its uncovered decisions; kills its 65 survivors |
| S-2 | — (T-44 candidate) | Mutation NoCoverage of `story/pr-body.ts` — 42.24 % (49 of 116, 14 survived, 53 without coverage): unit tests for `prBody`'s exact body lines and `prDecision`; kills its 67 survivors |
| S-3 | e2 | The stale `EQUIVALENT_STALE` entry `gate/run.ts:102 ArrayDeclaration` dropped (54 become 53); the `EXPECTED` row and the count test of `equivalents.test.ts` follow; e1 (line 101) stays — its `ArrayDeclaration` mutant is still `Survived` in the report |
| S-4 | a1, a2, d1 (`fix-test-gap`, `fix-round-plan`, `fix-dispute`) | The fix round's tests re-titled to AC-named tests, bodies unchanged (hotfixes #12, #13, #21): 13 titles over 3 files |
| S-5 | a3, a4, d1 (`green-lint-dispute`, `lint-dispute`) | The lint dispute's tests re-titled to AC-named tests, bodies unchanged (hotfix #16): 14 titles over 2 files |
| S-6 | b3, d2 (`env.test.ts`) | The agent environment's tests re-titled to AC-named tests, bodies unchanged (hotfix #11): 3 titles; the owning story's call [tests-without-ac.md](tests-without-ac.md) leaves open — the three stay, re-titled |
| S-7 | c5 (test part) | The `STORY_KIND_TESTS` refusals of green, review and fix and the `land` next step of status proved by integration tests (REQ-016/S-6's advisory) |

Why the stories fit the lot: lot 2.4's row is tests debt, `kind: tests` ([03-waves.md](../bootstrap/03-waves.md)); `src/story/**` is business logic under ADR-0014's 80 % (`.factory/project.yaml`), and every story adds tests only, in the REQ-018 convention (each AC names the mutants it kills — S-1, S-2 — or the tests it owns — S-3 to S-7, in the REQ-017 pattern). PR #73's body explains the survivors: the behaviour is proved by integration tests, which the mutation run does not include.

**Rows that need no action** (verified at `bf28fe0`):

- a5: PR #12's unit test file was deleted by PR #13 (`b022b02`); it does not exist at the snapshot and not today — nothing to own.
- b1: `agentEnv`'s allowlist is owned by AC-named tests: REQ-015/S-6/AC-1 (`env.test.ts`, the two AC-named tests).
- b2: `proofEnv`'s allowlist is owned: REQ-017/S-2/AC-1 and AC-2 (`env.test.ts`).
- c1: `readMutationSetting` is owned by an AC-named test that landed after the advisory: REQ-018/S-4/AC-5 ("reads a mutation setting only from two non-blank texts", `after-green.test.ts`, red `3b52d29`, an ancestor of `350aa77`); its positive case kills the advisory's "always returns undefined" mutant.
- c3: `planOverride`'s cause check: REQ-018/S-6/AC-5 ("an invalid cause is refused even with a record and a long reason", `override-args.test.ts`, red `a85eb3b`, an ancestor of `350aa77`); removing the `OVERRIDE_CAUSE` push fails it.
- c4: `parseReasonAndCause`: REQ-018/S-6/AC-4 (either order; "any other arguments give nothing" includes five arguments, killing the `args.length !== 4` → `< 4` mutant).
- e1: the entry `gate/run.ts:101` stays: its `ArrayDeclaration` mutant is still `Survived` in the report of `1fe52a4` — nothing to drop.

**Rows that wait for a later lot** (the user's decision; the specs PR's body lists them):

- c2 (`CHECKLIST_MISSING` with an empty path, CODE-002): a code change in `src/loop/amend.ts` — the problem must carry the known checklist path; not tests debt, `kind: tests` cannot deliver it.
- c5's second half (the step plan by kind decided in io, CODE-004): moving the kind decisions of `src/cli/commands/story.ts` (`CODE_ONLY`) and `src/loop/run.ts` to a pure function is a code change; S-7 proves the behaviour they produce, the refactor waits for a lot that changes code.
- The structural survivors of `story/prompts.ts` (~56, left out of the table): they need a mutation run to enumerate; the lot's manual `pnpm mutation` before its PR lists them, and their stories wait for the enumeration.

**Deferred — the toolchain fix** (`eslint .` and the temp-workspace copy ignoring `.claude/worktrees/**`; PR #73's W2 finding 3, lot 2.3's 308 lint errors, an out-of-memory crash and 2 integration failures): not a story of REQ-024; the deferral is accepted (2026-12-13) and it becomes a candidate for lot 2.5 (T-48). Reasons: (1) lot 2.4's row is tests debt, `kind: tests` — the fix changes toolchain configuration (`eslint.config.js`'s ignores and `temp-workspace.ts`'s copy), not tests; (2) it does not block the loop — the story and request worktrees are clean checkouts without the untracked session worktrees, and PR #73's checks section shows the suite and CODE-001 (`pnpm typecheck && pnpm lint`) pass on a clean worktree; the failures happen in the main checkout with the session worktrees present. (The hotfix lane of [ADR-0067](../decisions/ADR-0067-kernel-hotfix-lane.md) fits kernel defects that block the loop; this one does not.)

The [W2 findings inventory](../bootstrap/reviews/W2-findings.md) keeps the hotfix ownership and the advisory items open; REQ-024's S-4 to S-7 own the tests and the proved refusals they name, and the inventory's rows close when the stories land. The inventory also keeps open the mutation debt of lots 2.1 and 2.2's new lines (`check/test-rules.ts`, `story/amend.ts`, `story/correct.ts`, `story/template.ts` and the `templates` plumbing of `story/green.ts`): no lot of the plan covers them; a follow-up request.

## Appendix — commands

Run from the repository root at `350aa77` (helper scripts kept in `/tmp`, never committed; node 26 via `nvm use` for the CLI-free scripts below — none of them runs `fx` or `pnpm mutation`):

```bash
git rev-parse --short origin/main                          # 350aa77
# (a) test titles of the hotfix files, with line numbers
grep -n 'it("' packages/kernel/test/integration/story/fix-test-gap.test.ts \
               packages/kernel/test/integration/story/green-lint-dispute.test.ts \
               packages/kernel/test/integration/story/fix-dispute.test.ts \
               packages/kernel/test/unit/story/fix-round-plan.test.ts \
               packages/kernel/test/unit/story/lint-dispute.test.ts
# (b) the allowlist and its tests
grep -n "" packages/kernel/src/engine/env.ts               # PROOF_VARIABLES, LOCALE_PREFIX, AGENT_VARIABLES, FACTORY_PREFIX
grep -n 'it("\|describe("' packages/kernel/test/unit/engine/env.test.ts
# (c) REQ-016 advisory findings (class === "advisory", review steps only)
node -e 'const fs=require("fs");const s=fs.readFileSync(".factory/state/steps.jsonl","utf8").split("\n").filter(Boolean).map(JSON.parse);let n=0;for(const r of s){if(r.step!=="review"||!r.target?.startsWith("REQ-016/"))continue;for(const f of r.findings||[]){if(f.class==="advisory"){n++;console.log(n,r.target,r.at,f.severity,f.rule,f.title)}}}console.log("TOTAL",n)'   # TOTAL 5
# whether each pointed-at file changed since its review
git log --oneline --since="2026-12-11T22:53:13Z" -- packages/kernel/src/story/review.ts          # empty
git log --oneline --since="2026-12-11T23:11:52Z" -- packages/kernel/src/loop/amend.ts            # f0b9cbd
git log --oneline --since="2026-12-11T23:22:38Z" -- packages/kernel/src/gate/override.ts         # empty
git log --oneline --since="2026-12-12T01:59:27Z" -- packages/kernel/src/loop/story-tests.ts packages/kernel/src/cli/commands/story.ts   # empty
git show f0b9cbd -- packages/kernel/src/loop/amend.ts                                             # the acceptance condition only; line 87 unchanged
# (d) recount: the six test files unchanged since tests-without-ac.md's commit
git log --oneline f99e956..origin/main -- packages/kernel/test/integration/story/fix-dispute.test.ts packages/kernel/test/integration/story/fix-test-gap.test.ts packages/kernel/test/integration/story/green-lint-dispute.test.ts packages/kernel/test/unit/story/fix-round-plan.test.ts packages/kernel/test/unit/story/lint-dispute.test.ts packages/kernel/test/unit/engine/env.test.ts   # empty
# (e) the equivalent.yaml entries and the current run.ts lines
grep -n -A6 "gate/run.ts" .factory/mutation/equivalent.yaml
sed -n '101,102p' packages/kernel/src/gate/run.ts
grep -n "EQUIVALENT_STALE" packages/kernel/src/measure/mutation.ts                                # measure/mutation.ts:114
```
