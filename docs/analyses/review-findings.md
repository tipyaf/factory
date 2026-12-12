# Review findings baseline

- Data as of `f99e956` (`origin/main`, 2026-12-12)
- Sources: `.factory/state/steps.jsonl` (the `review` step records with their classified findings), `.factory/state/runs.jsonl` (review run costs, effort, model); read-only code reading of `packages/kernel/src/story/review.ts` and `packages/kernel/src/loop/review.ts`.
- Purpose: the baseline for the reviewer's effort-medium trial of W2 ([W1 review](../bootstrap/reviews/W1.md), decision 4: "try the reviewer at effort medium on 10 stories and compare findings and cost"). **Data only, no recommendation.**

## Where the findings live

- The reviewer writes `.fx/review.yaml` in the story worktree — findings with `title`, `severity` (`high`/`medium`/`low`), optional `criterion` (an AC ID) and `rule`, and a `proof` (`command` + `output`): [story/review.ts:8-14](../../packages/kernel/src/story/review.ts) ("Reads the text of `.fx/review.yaml`", line 81). That file is **not committed**; only the classified findings reach the state files.
- The loop classifies every finding and appends the `review` step record with the findings to `.factory/state/steps.jsonl`: [loop/review.ts:114](../../packages/kernel/src/loop/review.ts) (`appendStep(root, { at, level, target, step: "review", findings })`).
- The classes ([story/review.ts:151-164](../../packages/kernel/src/story/review.ts), `classifyFindings`): a proof that runs the stack profile's mutation tool (`stryker`) or command (`pnpm mutation`, `.factory/profiles/node-ts.yaml`) is `advisory` whatever its replay; a proof that does not replay, times out or passes is `unproven`; a proof that fails on one of the story's criteria is `fix`; a proof that fails outside the story's criteria is `advisory`.
- **The recorded class reflects the code at review time.** REQ-016/S-1 (lot 2.0b) changed the mutation-proof rule ("A finding whose proof runs the stack profile's mutation tool or command is classed `advisory`", [CHANGELOG](../../CHANGELOG.md)): W1-era mutation-proved findings can be `fix` (REQ-012/S-1: 2 mutation proofs, both `fix`), REQ-016-era ones are `advisory` (REQ-016/S-1, S-2). The 11 mutation-proved findings below split 10 `fix` / 1 `advisory` accordingly (the one `advisory` is REQ-012/S-3's: its finding cites no criterion, and a failing replay without a story criterion classes `advisory`, [story/review.ts:161-162](../../packages/kernel/src/story/review.ts)).
- **A `review` record can come from a run whose status is `error`.** REQ-015/S-2's record (4 findings) comes from a review run cut by the subscription usage limit (the override reason of 2026-12-09T19:02Z says "reviewer run cut by the subscription 5-hour usage limit"); REQ-012/S-3's record comes from the successful run after two errors.

## Totals

**24 reviewed stories, 77 findings.** Test-only stories (`kind: tests`: REQ-017, REQ-018, REQ-019) have no review step by design and contribute no findings.

| | Findings | high / medium / low | fix / unproven / advisory | Mutation-proved | Review cost USD (all runs / success runs) | Fix-round cost USD | Stories closed | Disputes after review |
|---|---|---|---|---|---|---|---|---|
| REQ-012 (8 stories) | 22 | 0 / 14 / 8 | 16 / 0 / 6 | 7 | 7.57 / 7.47 | 3.95 | 8/8 | 0 |
| REQ-013 (4 stories) | 15 | 2 / 6 / 7 | 13 / 0 / 2 | 2 | 3.08 / 3.08 | 1.54 | 4/4 | 0 |
| REQ-015 (6 stories) | 21 | 4 / 9 / 8 | 16 / 0 / 5 | 0 | 7.39 / 5.15 | 4.23 | 6/6 | 2 |
| REQ-016 (6 stories) | 19 | 1 / 10 / 8 | 14 / 0 / 5 | 2 | 6.51 / 6.51 | 2.06 | 6/6 | 0 |
| **Total** | **77** | **7 / 39 / 31** | **59 / 0 / 18** | **11** | **24.55 / 22.21** | **11.78** | **24/24** | **2** |

- Review runs: 28 (23 success, 5 error), all at effort `high` on model `claude-opus-5-5` (`runs.jsonl` `effort` and `models` fields). Durations of the 28 review runs: median 189.0 s, p90 308.6 s, max 382.9 s. **No medium-effort review data exists yet** — every row of this baseline is `high`.
- Rules cited by the findings: CODE-004 (decisions proved by unit tests) 38, CODE-002 (problems as values) 12, CODE-003 (`--json`) 1, TST-005 (test budget) 1, no rule 25. Rule texts in `.factory/rules/`.
- Review cost is the sum of `cost_computed` over the story's `review` step runs (errors included where a run cost tokens); the fix-round cost sums its `review_red` and `review_fixed` runs.

## What happened to the findings

- **All 24 reviews closed** (`reviewClosed`, [story/review.ts:166-173](../../packages/kernel/src/story/review.ts)): every story with `fix` findings has a `review_fixed` record after its `review` record. Three stories closed without a fix round: REQ-012/S-2 and REQ-012/S-3 (advisory findings only) and REQ-015/S-6 (0 findings).
- **18 advisory findings left open**, by design (they do not block; `fx check debt` lists the advisories of a request's latest review — [PR #25](https://github.com/tipyaf/factory/pull/25) lists 5 for REQ-016). They are the start of the mutation-debt stories (REQ-016/S-1's CHANGELOG entry).
- **0 `unproven` findings** recorded in any story.
- **2 disputes**, both in REQ-015/S-4's fix round after its review record; that story also holds a `ruling_failed` defect (fixed by hotfix [PR #21](https://github.com/tipyaf/factory/pull/21)).
- Defects after a review record: `review_red_failed` ×3 (REQ-012/S-1, REQ-012/S-4, REQ-015/S-2), `stuck` ×1 (REQ-012/S-7, usage limit), `ruling_failed` ×1 (REQ-015/S-4).
- The 7 `high` findings, all class `fix`, all closed in a fix round: REQ-013/S-3 (cache tokens counted as input), REQ-013/S-4 (API key in the engine environment), REQ-015/S-1 ×2 (the `usageLimit` field broke an existing REQ-005 unit test; a diagnosis run refused by the usage limit did not pause), REQ-015/S-4 ×2 (a developer run hides out-of-scope edits via the root `.gitignore`; via `git commit` in Bash), REQ-016/S-6 (the test-only red gate accepted tests that do not pass).

## Per story

| Story | Findings | high/med/low | fix / unproven / advisory | Mutation-proved | Review runs (errors) | Review cost USD | Fix-round runs | Fix-round cost USD | Review closed | Disputes after review | Defects after review |
|---|---|---|---|---|---|---|---|---|---|---|---|
| REQ-012/S-1 | 2 | 0/1/1 | 2 / 0 / 0 | 2 | 1 (0) | 0.58 | 3 | 0.85 | yes | 0 | review_red_failed |
| REQ-012/S-2 | 2 | 0/1/1 | 0 / 0 / 2 | 0 | 1 (0) | 0.45 | 0 | 0.00 | yes | 0 | — |
| REQ-012/S-3 | 1 | 0/1/0 | 0 / 0 / 1 | 1 | 3 (2) | 1.18 | 0 | 0.00 | yes | 0 | — |
| REQ-012/S-4 | 2 | 0/2/0 | 2 / 0 / 0 | 0 | 1 (0) | 1.32 | 4 | 0.89 | yes | 0 | review_red_failed |
| REQ-012/S-5 | 5 | 0/3/2 | 3 / 0 / 2 | 0 | 1 (0) | 0.95 | 4 | 0.88 | yes | 0 | — |
| REQ-012/S-6 | 4 | 0/3/1 | 3 / 0 / 1 | 0 | 1 (0) | 1.17 | 2 | 0.64 | yes | 0 | — |
| REQ-012/S-7 | 5 | 0/2/3 | 5 / 0 / 0 | 3 | 1 (0) | 1.34 | 5 | 0.46 | yes | 0 | stuck |
| REQ-012/S-8 | 1 | 0/1/0 | 1 / 0 / 0 | 1 | 1 (0) | 0.57 | 1 | 0.24 | yes | 0 | — |
| REQ-013/S-1 | 1 | 0/1/0 | 1 / 0 / 0 | 1 | 1 (0) | 0.36 | 1 | 0.11 | yes | 0 | — |
| REQ-013/S-2 | 5 | 0/1/4 | 4 / 0 / 1 | 0 | 1 (0) | 0.84 | 2 | 0.24 | yes | 0 | — |
| REQ-013/S-3 | 4 | 1/1/2 | 4 / 0 / 0 | 0 | 1 (0) | 0.90 | 2 | 0.38 | yes | 0 | — |
| REQ-013/S-4 | 5 | 1/3/1 | 4 / 0 / 1 | 1 | 1 (0) | 0.98 | 3 | 0.81 | yes | 0 | — |
| REQ-015/S-1 | 5 | 2/2/1 | 4 / 0 / 1 | 0 | 1 (0) | 1.23 | 2 | 0.53 | yes | 0 | — |
| REQ-015/S-2 | 4 | 0/3/1 | 3 / 0 / 1 | 0 | 3 (3) | 2.23 | 5 | 0.73 | yes | 0 | review_red_failed |
| REQ-015/S-3 | 2 | 0/0/2 | 1 / 0 / 1 | 0 | 1 (0) | 1.44 | 2 | 0.23 | yes | 0 | — |
| REQ-015/S-4 | 6 | 2/3/1 | 5 / 0 / 1 | 0 | 1 (0) | 1.08 | 6 | 2.07 | yes | 2 | ruling_failed |
| REQ-015/S-5 | 4 | 0/1/3 | 3 / 0 / 1 | 0 | 1 (0) | 0.98 | 3 | 0.67 | yes | 0 | — |
| REQ-015/S-6 | 0 | 0/0/0 | 0 / 0 / 0 | 0 | 1 (0) | 0.42 | 0 | 0.00 | yes | 0 | — |
| REQ-016/S-1 | 3 | 0/1/2 | 2 / 0 / 1 | 1 | 1 (0) | 0.97 | 2 | 0.34 | yes | 0 | — |
| REQ-016/S-2 | 1 | 0/0/1 | 1 / 0 / 0 | 1 | 1 (0) | 0.42 | 1 | 0.13 | yes | 0 | — |
| REQ-016/S-3 | 4 | 0/3/1 | 3 / 0 / 1 | 0 | 1 (0) | 1.51 | 2 | 0.44 | yes | 0 | — |
| REQ-016/S-4 | 3 | 0/2/1 | 1 / 0 / 2 | 0 | 1 (0) | 0.77 | 2 | 0.24 | yes | 0 | — |
| REQ-016/S-5 | 2 | 0/0/2 | 2 / 0 / 0 | 0 | 1 (0) | 0.72 | 2 | 0.23 | yes | 0 | — |
| REQ-016/S-6 | 6 | 1/4/1 | 5 / 0 / 1 | 0 | 1 (0) | 2.13 | 2 | 0.66 | yes | 0 | — |

## Per finding

Titles shortened at 59 characters; the full titles and proofs are in the `review` records of `steps.jsonl`. "Proof: mutation run" = the proof command runs `stryker` or `pnpm mutation`.

| Story | Severity | Class | Rule | Criterion | Proof | Title (shortened) |
|---|---|---|---|---|---|---|
| REQ-012/S-1 | medium | fix | CODE-004 | REQ-012/S-1/AC-4 | mutation run | The bypass decision is not proved by unit tests: a non-land… |
| REQ-012/S-1 | low | fix | CODE-004 | REQ-012/S-1/AC-1 | mutation run | The counter's restriction to `landed` steps is not proved b… |
| REQ-012/S-2 | medium | advisory | CODE-004 | — | other command | formatLevelCheck is a pure decision under src/measure/** (b… |
| REQ-012/S-2 | low | advisory | CODE-002 | — | other command | A malformed line in a record file fails `fx level check` wi… |
| REQ-012/S-3 | medium | advisory | CODE-004 | — | mutation run | No unit test proves how readLoopConfig reads story_loop.inf… |
| REQ-012/S-4 | medium | fix | — | REQ-012/S-4/AC-2 | other command | The verifier gets no check output for red_failed, ruling_fa… |
| REQ-012/S-4 | medium | fix | CODE-004 | REQ-012/S-4/AC-3 | other command | The choice of defect kinds that get a diagnosis is in an io… |
| REQ-012/S-5 | medium | fix | CODE-004 | REQ-012/S-5/AC-1 | other command | readVerdict's validation is mostly untested: format, unknow… |
| REQ-012/S-5 | medium | advisory | CODE-004 | — | other command | verdictPrompt has no unit test: dropping the items, the sto… |
| REQ-012/S-5 | medium | fix | CODE-004 | REQ-012/S-5/AC-3 | other command | The gate's wiring is untested for two behaviours: the verif… |
| REQ-012/S-5 | low | advisory | CODE-004 | — | other command | readGateVerify, a pure decision in src/story, has no unit t… |
| REQ-012/S-5 | low | fix | CODE-002 | REQ-012/S-5/AC-2 | other command | A VERIFIER_REFUSED problem has an empty path but still clai… |
| REQ-012/S-6 | medium | fix | CODE-002 | REQ-012/S-6/AC-3 | other command | A valid question stops green but leaves `.fx/dispute.yaml` … |
| REQ-012/S-6 | medium | fix | — | REQ-012/S-6/AC-3 | other command | A `.fx/question.yaml` left by a run that ended on an infras… |
| REQ-012/S-6 | medium | advisory | CODE-004 | — | other command | No test covers the red-step question wiring: removing `hand… |
| REQ-012/S-6 | low | fix | — | REQ-012/S-6/AC-3 | other command | In the red step an invalid question is sent back as red-gat… |
| REQ-012/S-7 | medium | fix | CODE-004 | REQ-012/S-7/AC-1 | mutation run | Test gap: no test proves that answers never clear a non-que… |
| REQ-012/S-7 | medium | fix | CODE-004 | REQ-012/S-7/AC-4 | mutation run | Test gap: the pure decision checkAnswerable (QUESTION_UNKNO… |
| REQ-012/S-7 | low | fix | — | REQ-012/S-7/AC-3 | other command | Two concurrent `fx question answer Q-1` both succeed and re… |
| REQ-012/S-7 | low | fix | — | REQ-012/S-7/AC-2 | other command | `fx inbox` prints an item over several lines when the quest… |
| REQ-012/S-7 | low | fix | CODE-004 | REQ-012/S-7/AC-1 | mutation run | Test gap: answersOf drops the answer's `at` unnoticed; repl… |
| REQ-012/S-8 | medium | fix | CODE-004 | REQ-012/S-8/AC-2 | mutation run | answeredQuestions, a pure decision under src/story/** (busi… |
| REQ-013/S-1 | medium | fix | CODE-004 | REQ-013/S-1/AC-1 | mutation run | No test proves that a mismatch alone makes `ok` false: the … |
| REQ-013/S-2 | medium | fix | CODE-004 | REQ-013/S-2/AC-3 | other command | No test covers a usage without output_tokens: a readEngineU… |
| REQ-013/S-2 | low | fix | — | REQ-013/S-2/AC-2 | other command | A cache count that is present but not a number (for example… |
| REQ-013/S-2 | low | fix | CODE-002 | REQ-013/S-2/AC-3 | other command | No test covers `usage: null`: a readEngineUsage whose recor… |
| REQ-013/S-2 | low | fix | CODE-002 | REQ-013/S-2/AC-3 | other command | No test covers an engine error whose `result` is not a text… |
| REQ-013/S-2 | low | advisory | TST-005 | — | other command | AC-1 has two happy-case tests (a literal result and the rea… |
| REQ-013/S-3 | high | fix | — | REQ-013/S-3/AC-2 | other command | runProbe reports the library's total input tokens as `input… |
| REQ-013/S-3 | medium | fix | — | REQ-013/S-3/AC-2 | other command | When the model's add call carries a `null` input, the probe… |
| REQ-013/S-3 | low | fix | — | REQ-013/S-3/AC-2 | other command | The tool call scenario passes when the result holds several… |
| REQ-013/S-3 | low | fix | CODE-004 | REQ-013/S-3/AC-2 | other command | Test gap: no test gives the model provider metadata, so the… |
| REQ-013/S-4 | high | fix | — | REQ-013/S-4/AC-1 | other command | The engine command runs with the API key: when `engine.comm… |
| REQ-013/S-4 | medium | fix | — | REQ-013/S-4/AC-3 | other command | Through `pnpm --filter spike probe`, a relative `--config` … |
| REQ-013/S-4 | medium | advisory | CODE-003 | — | other command | `pnpm --filter spike probe --json`, the story's command, do… |
| REQ-013/S-4 | medium | fix | CODE-004 | REQ-013/S-4/AC-2 | mutation run | The report table's header labels and engine name are not pr… |
| REQ-013/S-4 | low | fix | — | REQ-013/S-4/AC-2 | other command | A `|` in the model name is not escaped, so the engine row g… |
| REQ-015/S-1 | high | fix | CODE-004 | REQ-015/S-1/AC-1 | other command | The new usageLimit field breaks the existing REQ-005/S-1/AC… |
| REQ-015/S-1 | high | fix | — | REQ-015/S-1/AC-3 | other command | A diagnosis run refused by the usage limit does not pause t… |
| REQ-015/S-1 | medium | fix | CODE-002 | REQ-015/S-1/AC-1 | other command | parseRunOutput throws RangeError on an out-of-range resetsA… |
| REQ-015/S-1 | medium | fix | CODE-004 | REQ-015/S-1/AC-1 | other command | Test gap: no unit test covers a refusal read from the resul… |
| REQ-015/S-1 | low | advisory | CODE-004 | — | other command | Test gap: the pure decision pauseUntil (5 hours after at wh… |
| REQ-015/S-2 | medium | fix | — | REQ-015/S-2/AC-2 | other command | A red test that imports the missing predicted file dynamica… |
| REQ-015/S-2 | medium | fix | CODE-002 | REQ-015/S-2/AC-2 | other command | The type check passes silently when tsc does not run |
| REQ-015/S-2 | medium | fix | CODE-004 | REQ-015/S-2/AC-2 | other command | The "imports a predicted file" decision of redTypeCheck is … |
| REQ-015/S-2 | low | advisory | CODE-002 | — | other command | RED_TYPECHECK problems carry line 1 instead of the diagnost… |
| REQ-015/S-3 | low | fix | CODE-002 | REQ-015/S-3/AC-3 | other command | fx check impacted silently reports 0 impacted test files fo… |
| REQ-015/S-3 | low | advisory | CODE-004 | — | other command | No test proves that the build gate at landing fails story-t… |
| REQ-015/S-4 | high | fix | — | REQ-015/S-4/AC-2 | other command | A developer run that also edits the root .gitignore hides i… |
| REQ-015/S-4 | high | fix | — | REQ-015/S-4/AC-2 | other command | A developer run that commits its own change (git commit in … |
| REQ-015/S-4 | medium | fix | — | REQ-015/S-4/AC-2 | other command | A staged rename (git mv) out of the writable paths into src… |
| REQ-015/S-4 | medium | fix | — | REQ-015/S-4/AC-1 | other command | A file under a dot-folder of src/** is treated as out of sc… |
| REQ-015/S-4 | medium | fix | — | REQ-015/S-4/AC-2 | other command | A developer run that writes the shared git exclude file kee… |
| REQ-015/S-4 | low | advisory | CODE-004 | — | other command | No test proves the verifier's diagnosis run is restored; re… |
| REQ-015/S-5 | medium | fix | CODE-004 | REQ-015/S-5/AC-3 | other command | reachDispute blames the previous AC test for a line that li… |
| REQ-015/S-5 | low | fix | — | REQ-015/S-5/AC-3 | other command | The dispute evidence leaves out the output line for ESLint … |
| REQ-015/S-5 | low | fix | — | REQ-015/S-5/AC-2 | other command | locateFailures reads a timestamp such as `12:30:01 build fa… |
| REQ-015/S-5 | low | advisory | CODE-004 | — | other command | The new pure decision reachDispute has no unit test: its di… |
| REQ-016/S-1 | medium | fix | CODE-004 | REQ-016/S-1/AC-1 | mutation run | No integration test proves the review step's mutation wirin… |
| REQ-016/S-1 | low | advisory | CODE-004 | — | other command | readMutationSetting, a pure decision in src/story (business… |
| REQ-016/S-1 | low | fix | CODE-002 | REQ-016/S-1/AC-4 | other command | fx check debt accepts any folder name of .factory/requests,… |
| REQ-016/S-2 | low | fix | CODE-004 | REQ-016/S-2/AC-1 | mutation run | The core fail-before-code instruction of verdictPrompt is n… |
| REQ-016/S-3 | medium | fix | CODE-004 | REQ-016/S-3/AC-5 | other command | The fx state sync decision of which files to write back aft… |
| REQ-016/S-3 | medium | fix | CODE-004 | REQ-016/S-3/AC-4 | other command | The new pure decision `syncDirty` (src/story/sync.ts) has n… |
| REQ-016/S-3 | medium | fix | CODE-004 | REQ-016/S-3/AC-2 | other command | The pure decisions `amendedFiles` and `checkAmendInput` (sr… |
| REQ-016/S-3 | low | advisory | CODE-002 | — | other command | fx spec amend reports a missing specs checklist as `CHECKLI… |
| REQ-016/S-4 | medium | fix | CODE-002 | REQ-016/S-4/AC-2 | other command | The DEFECT_OPEN message still tells the human to run `fx st… |
| REQ-016/S-4 | medium | advisory | CODE-004 | — | other command | planOverride's cause check has no unit test: removing the O… |
| REQ-016/S-4 | low | advisory | CODE-004 | — | other command | parseReasonAndCause, a pure decision in src/gate/override.t… |
| REQ-016/S-5 | low | fix | — | REQ-016/S-5/AC-3 | other command | testTitles now returns the template argument of a regex `.t… |
| REQ-016/S-5 | low | fix | — | REQ-016/S-5/AC-3 | other command | A template title whose interpolation holds a nested templat… |
| REQ-016/S-6 | high | fix | — | REQ-016/S-6/AC-2 | other command | The red gate of a test-only story accepts story tests that … |
| REQ-016/S-6 | medium | fix | CODE-004 | REQ-016/S-6/AC-2 | other command | No test kills the mutant that keeps the missing-predicted-m… |
| REQ-016/S-6 | medium | fix | CODE-004 | REQ-016/S-6/AC-3 | other command | No test kills the mutant that lets a test-only red commit c… |
| REQ-016/S-6 | medium | fix | CODE-004 | REQ-016/S-6/AC-4 | other command | No test checks that a test-only story's test author is deni… |
| REQ-016/S-6 | medium | advisory | CODE-004 | — | other command | The STORY_KIND_TESTS refusals of green, review and fix and … |
| REQ-016/S-6 | low | fix | — | REQ-016/S-6/AC-4 | other command | The test-author playbook still forbids writing outside the … |

## Limits and records

1. **The W1 review counts 3 more findings than the records hold.** [W1 review](../bootstrap/reviews/W1.md) section 2.3 reports "Findings | 40: 31 `fix`, 9 `advisory`, 0 `unproven`" for the 12 stories of lots 1.4 and 1.5 (REQ-012, REQ-013). The step records at `d1a568b` (the head W1 reviewed) and at `f99e956` hold **37 findings for those same 12 stories (29 fix, 8 advisory), identical per story**. The 3-finding difference is not in the state files; this document reports the records. (QUESTION T-1 Q1 in the coordination log.)
2. A `review` record can come from a run with status `error` (REQ-015/S-2; see "Where the findings live"). Review costs above count every run of the story's review step, errors included.
3. `.fx/review.yaml` is not committed; findings dropped by validation (e.g. a `REVIEW_INVALID` read, like REQ-015/S-2's first attempt) leave no trace in the records.
4. Outcomes are recorded per story, not per finding: "fixed in the fix round" reads as class `fix` plus a `review_fixed` record after the `review` record (`reviewClosed`). Disputes are counted per story after the review record.
5. Effort: only `high` exists in the data (28/28 review runs). The medium trial of W2 has no rows of its own yet.

## Appendix: commands

Run from the repository root at `f99e956`. The script is kept in `/tmp` (not committed); recreate it with this heredoc, then run `node /tmp/review-baseline.mjs`. It prints the per-story, per-request, overall and per-finding figures of this document.

```bash
cat > /tmp/review-baseline.mjs <<'EOF'
// Review findings baseline for docs/analyses/review-findings.md. Run from repo root.
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(`.factory/state/${f}.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const steps = read("steps");
const runs = read("runs");

// Stack profile mutation setting (.factory/profiles/node-ts.yaml): tool stryker, command "pnpm mutation".
const MUTATION_TOOL = "stryker";
const MUTATION_COMMAND = "pnpm mutation";
const isMutationProof = (command) => command.includes(MUTATION_COMMAND) || new RegExp(`\\b${MUTATION_TOOL}\\b`).test(command);

const byTarget = new Map();
for (const s of steps) { if (!byTarget.has(s.target)) byTarget.set(s.target, []); byTarget.get(s.target).push(s); }
const runsByTarget = new Map();
for (const r of runs) { if (!runsByTarget.has(r.target)) runsByTarget.set(r.target, []); runsByTarget.get(r.target).push(r); }

const reviewed = [];
for (const [target, ss] of byTarget) {
  const reviews = ss.filter((s) => s.step === "review");
  if (reviews.length === 0) continue;
  const review = reviews[reviews.length - 1];
  const idx = ss.indexOf(review);
  const after = ss.slice(idx + 1);
  const findings = review.findings ?? [];
  const fixFindings = findings.filter((f) => f.class === "fix");
  const closed = fixFindings.length === 0 || after.some((s) => s.step === "review_fixed");
  const disputes = after.filter((s) => s.step === "dispute").length;
  const defects = after.filter((s) => s.step === "defect").map((s) => s.kind);
  const storyRuns = runsByTarget.get(target) ?? [];
  const reviewRuns = storyRuns.filter((r) => r.step === "review");
  const fixRuns = storyRuns.filter((r) => r.step === "review_red" || r.step === "review_fixed");
  const sum = (rs) => rs.reduce((a, r) => a + (r.cost_computed ?? 0), 0);
  reviewed.push({
    target, at: review.at, findings, fixCount: fixFindings.length, closed, disputes, defects,
    reviewRuns, reviewCostAll: sum(reviewRuns), reviewCostOk: sum(reviewRuns.filter((r) => r.status === "success")),
    fixRuns: fixRuns.length, fixCost: sum(fixRuns),
    efforts: [...new Set(reviewRuns.map((r) => r.effort ?? "-"))],
    models: [...new Set(reviewRuns.flatMap((r) => Object.keys(r.models)))],
  });
}

const fmt = (x, d = 2) => x.toFixed(d);
console.log(`reviewed stories: ${reviewed.length}`);
const allFindings = reviewed.flatMap((s) => s.findings.map((f) => ({ ...f, target: s.target })));
console.log(`findings: ${allFindings.length}`);

// Per story.
console.log("\n## per story");
for (const s of reviewed.sort((a, b) => a.target.localeCompare(b.target))) {
  const sev = { high: 0, medium: 0, low: 0 };
  const cls = { fix: 0, unproven: 0, advisory: 0 };
  let mut = 0;
  for (const f of s.findings) { sev[f.severity]++; cls[f.class]++; if (isMutationProof(f.proof.command)) mut++; }
  console.log(`${s.target}\tfindings=${s.findings.length} sev=${sev.high}/${sev.medium}/${sev.low} class=fix:${cls.fix}/unproven:${cls.unproven}/adv:${cls.advisory} mutationProofs=${mut} closed=${s.closed ? "yes" : "NO"} disputes=${s.disputes} defectsAfter=${JSON.stringify(s.defects)} reviewRuns=${s.reviewRuns.length}(${s.reviewRuns.filter((r) => r.status === "error").length} err) reviewCost=${fmt(s.reviewCostAll)} (ok ${fmt(s.reviewCostOk)}) fixRuns=${s.fixRuns} fixCost=${fmt(s.fixCost)} effort=${s.efforts.join(",")} model=${s.models.join(",")}`);
}

// Per request and overall.
const byReq = new Map();
for (const s of reviewed) {
  const req = s.target.split("/")[0];
  if (!byReq.has(req)) byReq.set(req, []);
  byReq.get(req).push(s);
}
console.log("\n## per request");
for (const [req, ss] of [...byReq].sort()) {
  const f = ss.flatMap((s) => s.findings);
  const sev = { high: 0, medium: 0, low: 0 };
  const cls = { fix: 0, unproven: 0, advisory: 0 };
  let mut = 0;
  for (const x of f) { sev[x.severity]++; cls[x.class]++; if (isMutationProof(x.proof.command)) mut++; }
  console.log(`${req}\tstories=${ss.length} (reviewed) findings=${f.length} sev=${sev.high}/${sev.medium}/${sev.low} class=fix:${cls.fix}/unproven:${cls.unproven}/adv:${cls.advisory} mutationProofs=${mut} reviewCost=${fmt(ss.reduce((a, s) => a + s.reviewCostAll, 0))} fixCost=${fmt(ss.reduce((a, s) => a + s.fixCost, 0))} closed=${ss.filter((s) => s.closed).length}/${ss.length} disputes=${ss.reduce((a, s) => a + s.disputes, 0)}`);
}
const sev = { high: 0, medium: 0, low: 0 };
const cls = { fix: 0, unproven: 0, advisory: 0 };
let mut = 0;
const rules = {};
for (const f of allFindings) { sev[f.severity]++; cls[f.class]++; if (isMutationProof(f.proof.command)) mut++; const r = f.rule ?? "none"; rules[r] = (rules[r] ?? 0) + 1; }
console.log(`\nOVERALL\tfindings=${allFindings.length} sev=${sev.high}/${sev.medium}/${sev.low} class=fix:${cls.fix}/unproven:${cls.unproven}/adv:${cls.advisory} mutationProofs=${mut}`);
console.log(`rules: ${JSON.stringify(rules)}`);
console.log(`reviewCost total=${fmt(reviewed.reduce((a, s) => a + s.reviewCostAll, 0))} (ok runs only ${fmt(reviewed.reduce((a, s) => a + s.reviewCostOk, 0))}), fixCost total=${fmt(reviewed.reduce((a, s) => a + s.fixCost, 0))}`);
console.log(`efforts across review runs: ${JSON.stringify([...new Set(reviewed.flatMap((s) => s.reviewRuns.map((r) => r.effort ?? "-")))])}`);
console.log(`review runs total=${reviewed.reduce((a, s) => a + s.reviewRuns.length, 0)} (error ${reviewed.reduce((a, s) => a + s.reviewRuns.filter((r) => r.status === "error").length, 0)})`);

// Review runs without a review record (errors) and vice versa.
const targetsWithRuns = new Set(runs.filter((r) => r.step === "review").map((r) => r.target));
const targetsWithRecords = new Set(reviewed.map((s) => s.target));
console.log(`\nreview-run targets: ${targetsWithRuns.size}; review-record targets: ${targetsWithRecords.size}`);
for (const t of [...targetsWithRuns].sort()) {
  const rs = runs.filter((r) => r.step === "review" && r.target === t);
  if (!targetsWithRecords.has(t)) console.log(`  run without record: ${t} (${rs.map((r) => r.status).join(",")})`);
  if (rs.some((r) => r.status === "error")) console.log(`  ${t}: ${rs.length} review runs, statuses ${rs.map((r) => r.status).join(",")}, has record: ${targetsWithRecords.has(t)}`);
}

// Per-finding detail (for the document).
console.log("\n## per finding");
for (const s of reviewed.sort((a, b) => a.target.localeCompare(b.target))) {
  for (const f of s.findings) {
    console.log(`${s.target}\t${f.severity}\t${f.class}\t${f.rule ?? "-"}\t${f.criterion ?? "-"}\t${isMutationProof(f.proof.command) ? "mutation" : "other"}\t${f.title.slice(0, 70)}`);
  }
}
EOF
node /tmp/review-baseline.mjs
```

The W1-comparison figure (finding 1 of "Limits and records") and the review-run durations:

```bash
git show d1a568b:.factory/state/steps.jsonl | jq -r 'select(.step=="review" and has("findings")) | .findings[] | .class' | sort | uniq -c
# 29 fix, 8 advisory for the 12 stories of REQ-012 and REQ-013, at d1a568b and unchanged now.
jq -r 'select(.step=="review") | .duration_ms' .factory/state/runs.jsonl | sort -n
# 28 values; median 189.0 s, p90 308.6 s, max 382.9 s (linear interpolation).
```