# Scope analysis of lot 2.5 (stuck detection and record gaps)

- Data as of `origin/main` commit `4d49a60` (2026-12-13), verified with `git rev-parse --short origin/main`. Every `file:line` and every record below was read at that commit; every figure comes from a command in the [appendix](#appendix--commands). State records are read from main with `git show origin/main:.factory/state/<file>.jsonl`, never from a working tree, where the next lots run and write their records.
- Purpose: lot 2.5's row ([03-waves.md](../bootstrap/03-waves.md) line 82) names its scope; this document consolidates it into one table of concrete candidates, each with its source, groups them into story candidates, and states which [W2-findings.md](../bootstrap/reviews/W2-findings.md) `open` rows lot 2.5 covers and which are out of it. Input for lot 2.5's specs.
- **DRAFT**: lots 2.3b (REQ-023) and 2.4 (REQ-024) are not landed at `4d49a60` — REQ-023 holds only its two specs-gate verify runs on main (both `success`) and no build runs, and lot 2.4's request is not numbered on main yet. Everything that depends on their outcome is flagged *pending lot 2.3b/2.4*; their results are not guessed here.
- Companions: [stuck-detection-data.md](stuck-detection-data.md) holds the measured records the thresholds are calibrated from; [stuck-sources.md](stuck-sources.md) what the design docs and ADRs already fix about stuck detection and record gaps; [run-costs.md](run-costs.md) the cost shape of the same run records. This document adds no measurement beyond the record counts in its table and appendix.

## The table

| # | Problem | Source | Proposed story title | Kind | Files | State at `4d49a60` |
|---|---|---|---|---|---|---|
| c1 | Stuck-detection thresholds are unfixed: the design leaves the iteration count undefined, ADR-0028 fixes the method (deviation from the recent median, computed by script) without values, and the kernel today flags stuck only by an attempt cap | [03-waves.md:82](../bootstrap/03-waves.md); [W2-findings.md:40](../bootstrap/reviews/W2-findings.md) (PR #42); [stuck-sources.md](stuck-sources.md) gap 1; [ADR-0028](../decisions/ADR-0028-alert-thresholds-from-history.md); [stuck-detection-data.md](stuck-detection-data.md) | Calibrate per-step stuck-detection thresholds from the W1 and lot 2.0 records, by the ADR-0028 method | code | `loop/red.ts`, `loop/green.ts`, `loop/fix.ts`, `loop/review.ts`, `loop/arbitrate.ts` (the hooks), a new threshold module, `.factory/project.yaml` | The stuck flag is an attempt cap only: `ATTEMPTS = 2` at [red.ts:25](../../packages/kernel/src/loop/red.ts), [fix.ts:30](../../packages/kernel/src/loop/fix.ts), [review.ts:25](../../packages/kernel/src/loop/review.ts), [arbitrate.ts:25](../../packages/kernel/src/loop/arbitrate.ts); green runs to `max_green_runs` = 2 ([project.yaml:34](../../.factory/project.yaml), default 3 at [config.ts:73](../../packages/kernel/src/story/config.ts)) and writes the `stuck` defect at [green.ts:139](../../packages/kernel/src/loop/green.ts) and [:237](../../packages/kernel/src/loop/green.ts). No duration, turns or median-deviation threshold exists. The records hold 9 `stuck` defects on 8 targets — W1's seven plus REQ-020/S-2 (lot 2.1) and REQ-022/S-2 (lot 2.3) |
| c2 | `runs.jsonl` records no reason for any error run: the causes quoted in the analyses come from override reasons and PR bodies, not from the run records | [W2-findings.md:40](../bootstrap/reviews/W2-findings.md); [stuck-detection-data.md](stuck-detection-data.md) "Records I could not interpret" 1; [run-costs.md](run-costs.md) Limits | Record the error reason of a failed run in `runs.jsonl` | code | `engine/claude-code.ts`, `measure/claude-code-output.ts`, `measure/record.ts`, `state/runs.ts` | 428 run records, 26 `error`, 0 of them carrying any reason field (the extra keys are `run_id`, `level`, `engine`, `engine_version`, `requested_model`, `effort`, `cost_reported`, `raw_ref`). The 26 split in 16 token-less refusals (381–549 ms) and 10 partial runs (0.04–1.24 USD). The raw stdout each run holds by `raw_ref` is under `.factory/state/raw/`, which [.gitignore:5](../../.gitignore) keeps out of the repo; the parser already detects a usage-limit refusal ([claude-code-output.ts:104-105](../../packages/kernel/src/measure/claude-code-output.ts)) and the record keeps none of it |
| c3 | `steps.jsonl` holds no `verify` records: specs-gate verifier runs appear only in `runs.jsonl` and `gates.jsonl`, so per-story accounting ignores specs-gate time entirely | [W2-findings.md:40](../bootstrap/reviews/W2-findings.md); [stuck-detection-data.md](stuck-detection-data.md) "Records I could not interpret" 3; [stuck-sources.md](stuck-sources.md) gap 3 | Record a `verify` step for every specs-gate verifier run | code | `cli/commands/gate.ts`, `story/steps.ts` (`StepName`), `state/steps.ts` | 71 `verify` runs on main (62 `success`, 9 `error`), 0 `verify` records among the 506 step records; `StepName` ([story/steps.ts:5](../../packages/kernel/src/story/steps.ts)) holds no `verify`. The verifier is run at [gate.ts:112](../../packages/kernel/src/cli/commands/gate.ts), [:130](../../packages/kernel/src/cli/commands/gate.ts) (`step: "verify"`) and [:155](../../packages/kernel/src/cli/commands/gate.ts) |
| c4 | `discard` records hold no reason, only the discarded `paths`: what was thrown away and why is unreadable from the records | [W2-findings.md:40](../bootstrap/reviews/W2-findings.md); [stuck-detection-data.md](stuck-detection-data.md) "Records I could not interpret" 5 | Record the reason of every discard | code | `loop/discard.ts`, `loop/fix.ts`, `story/steps.ts` | 14 `discard` records on 11 stories, every one with the keys `at`, `level`, `target`, `step`, `paths` — no reason (the `StepRecord` type's discard field is `paths` only, [story/steps.ts:19-20](../../packages/kernel/src/story/steps.ts)). Written at [discard.ts:12](../../packages/kernel/src/loop/discard.ts) (interrupted-run leftovers) and [fix.ts:98](../../packages/kernel/src/loop/fix.ts) (a failed round's review commit taken back) — both callers know the context |
| c5 | The actor of a record is not recorded: every override's `by` is the same git user and step records hold no actor, so the records do not tell whether the user or the orchestrator acted | [W2-findings.md:40](../bootstrap/reviews/W2-findings.md) ("`by` always the same user"); [stuck-detection-data.md](stuck-detection-data.md) "Records I could not interpret" 6 | Record the actor of a record: who acted — the user or the orchestrator — not only which git user | code | `cli/commands/gate.ts` (`gitUser`), `gate/override.ts`, `story/correct.ts`, `cli/commands/story.ts` | 21 override records, 21 of them `by: yannickb` — the value of `gitUser` ([gate.ts:64](../../packages/kernel/src/cli/commands/gate.ts), used at [:88](../../packages/kernel/src/cli/commands/gate.ts), field at [override.ts:33](../../packages/kernel/src/gate/override.ts)). Hand corrections carry `by` from a CLI flag, `"unknown"` when empty ([story.ts:90](../../packages/kernel/src/cli/commands/story.ts), field at [correct.ts:32](../../packages/kernel/src/story/correct.ts)). No step record holds any actor key |
| c6 | `fx check debt` prints a bare "0 advisory findings" for a request whose stories had no review; nothing says it looked at no review | [W2-findings.md:29](../bootstrap/reviews/W2-findings.md) (PR #28 "W2 findings" 5); [03-waves.md:82](../bootstrap/03-waves.md) | Make `fx check debt` say when a request's stories had no review, naming the test-only ones | code | `check/debt.ts`, `cli/commands/check.ts`, reading the story kind via `spec/story.ts` | `advisoryFindings` ([debt.ts:11](../../packages/kernel/src/check/debt.ts)) reads only the stories that hold a `review` record; the CLI prints "N advisory findings" ([check.ts:75](../../packages/kernel/src/cli/commands/check.ts)) with no mention of a missing review. `kind: tests` stories have no review by decision ([W2-findings.md:19](../bootstrap/reviews/W2-findings.md), PR #42 question 4); the kind is readable from the story spec ([story.ts:73-77](../../packages/kernel/src/spec/story.ts)) |
| c7 | `eslint .` and `temp-workspace.ts` take in `.claude/worktrees/`: a main checkout with Claude Code session worktrees fails `pnpm lint` and two toolchain tests. CI is not affected | [W2-findings.md:50](../bootstrap/reviews/W2-findings.md) (PR #73 "W2 findings" 3); the orchestrator's decision of 2026-12-13 12:57Z (coord log, relayed in the T-48 task; the repo holds no record of it) | Keep `.claude/worktrees/` out of `eslint .` and out of `temp-workspace.ts`'s repository copy | code (config and test support; not a `kind: tests` story) | `eslint.config.js`, `packages/kernel/test/support/temp-workspace.ts` | The ignores list ([eslint.config.js:6](../../eslint.config.js)) holds no `.claude` entry; `SKIPPED_NAMES` ([temp-workspace.ts:9](../../packages/kernel/test/support/temp-workspace.ts), applied at [:25](../../packages/kernel/test/support/temp-workspace.ts)) holds `node_modules`, `.git`, `reports`, `.stryker-tmp`, `.DS_Store` — no `.claude` |

## Story candidates

One candidate per story, grouped so each story touches few files; every candidate is **code** (c7 is a config and test-support change, not a `kind: tests` story — the two toolchain tests of [W2-findings.md:50](../bootstrap/reviews/W2-findings.md) are the proof of the fix, not its deliverable):

| Story | Candidate | Files touched | Notes |
|---|---|---|---|
| S-1 | c1 stuck thresholds | the five step loops + a new module + `project.yaml` | The only candidate that touches the step loops; its calibration data (W1 and lot 2.0 records) is already on main. *Pending lot 2.3b/2.4* only if the specs writer wants lots 2.1–2.3 records in the calibration too (Q2) |
| S-2 | c2 error reason | `engine/` + `measure/` + `state/runs.ts` | Independent of the others |
| S-3 | c3 verify step records | `cli/commands/gate.ts` + `story/steps.ts` + `state/steps.ts` | `StepName` gains `verify`; records stay append-only (ADR-0062) |
| S-4 | c4 discard reason | `loop/discard.ts` + `loop/fix.ts` + `story/steps.ts` | Touches `story/steps.ts` like S-3 — order S-3 before S-4, or merge (Q1) |
| S-5 | c5 actor | `cli/commands/gate.ts` + `gate/override.ts` + `story/correct.ts` + `cli/commands/story.ts` | Touches `cli/commands/gate.ts` like S-3; needs an orchestrator-side convention (Q5) |
| S-6 | c6 check-debt message | `check/debt.ts` + `cli/commands/check.ts` | Its verification data is richest once lot 2.4's test-only stories land — *pending lot 2.4* (Q8) |
| S-7 | c7 toolchain fix | `eslint.config.js` + `temp-workspace.ts` | Independent of everything else; can land at any point in the lot |

Dependencies:

- The lot 2.5 row says it depends on lot 2.3 (merged, PR #73). Lots 2.3b and 2.4 land before it in the W2 order, so its specs are written after they merge — **this document is a draft pending lot 2.3b/2.4**.
- From lot 2.4 on, `fx request run` builds each lot ([03-waves.md](../bootstrap/03-waves.md), W2 process). Lot 2.5's stories inherit REQ-023's fixes: request checks that install dependencies (Stryker's sandbox needs them) and the agents' `--tools` list. Lot 2.3b must land first — PR #73 finding 2 ([W2-findings.md:49](../bootstrap/reviews/W2-findings.md)) says `fx request check` fails the factory's own mutation-dry-run check until then. *Pending lot 2.3b.*
- Candidates c1–c5 and c7 do not depend on lots 2.3b/2.4 outcomes: the record-shape changes are additive (old records keep their shape; readers must tolerate missing fields, as `normalizeRunRecord` already does), and the threshold data is W1 and lot 2.0, both on main.
- Estimate: the row plans ~6 stories at 14.4 + 1.7 gates USD (a code story at 2.40 USD, a specs gate at 0.28 USD — [03-waves.md](../bootstrap/03-waves.md) W2 estimate). Seven code stories come to about 16.8 USD of builds and about 2.0 USD of gates; the row's estimate holds only at six. See Q1.

## W2-findings rows: covered and out of scope

### Covered by lot 2.5

| Row in [W2-findings.md](../bootstrap/reviews/W2-findings.md) | Problem (quoted, short) | Status today | Candidate |
|---|---|---|---|
| [line 40](../bootstrap/reviews/W2-findings.md) (PR #42, "Findings not covered by a story of lots 2.1 to 2.3") | "Stuck-detection thresholds; records gaps (no error reason in `runs.jsonl`, no `verify` step records, discards without reason, `by` always the same user)" | `planned: lot 2.5` | c1, c2, c3, c4, c5 |
| [line 29](../bootstrap/reviews/W2-findings.md) (PR #28 "W2 findings" 5) | "`fx check debt REQ-018` prints \"0 advisory findings\" for a request with no review; nothing says it looked at no review." | `open` | c6 |
| [line 50](../bootstrap/reviews/W2-findings.md) (PR #73 "W2 findings" 3) | "`eslint .` and `temp-workspace.ts` take in `.claude/worktrees/`…" | `open`; lot 2.5 by the orchestrator's decision of 2026-12-13 12:57Z (coord log) | c7 |

Context for c6: [line 19](../bootstrap/reviews/W2-findings.md) (PR #26 finding 3) is `decided` — no review for `kind: tests` stories (PR #42 question 4). Lot 2.5 states the decision in the record's place; it does not reopen it.

### Out of lot 2.5

The `open` rows of [W2-findings.md](../bootstrap/reviews/W2-findings.md) that lot 2.5 does not cover, with the reason and the destination the sources name. Lot 2.5's row is specific (thresholds, error reason, verify records, discard reason, actor, check-debt message, plus c7 by decision); every other finding stays where its source put it:

| Row | Problem (short) | Why out of lot 2.5 — destination |
|---|---|---|
| [line 14](../bootstrap/reviews/W2-findings.md) (PR #25 finding 5) | Reviewer at effort medium, 10-story trial | The trial runs on W2's first code lots ([03-waves.md](../bootstrap/03-waves.md), Trials); not a record gap. Weighed at lines 39 and 53 |
| [line 15](../bootstrap/reviews/W2-findings.md) (PR #25 finding 6) | Red retries on the test author's own mistakes | Left out of W2: "measured again at the W2 review" ([03-waves.md](../bootstrap/03-waves.md), "Left out of W2") |
| [line 16](../bootstrap/reviews/W2-findings.md) (PR #25 finding 7) | Specs gates go stale when `request.md` changes | Lot 2.7 — its row names it ([03-waves.md](../bootstrap/03-waves.md)) |
| [line 17](../bootstrap/reviews/W2-findings.md) (PR #25 finding 8) | The five REQ-016 advisory findings | Lot 2.4 — its row names "REQ-016's five review advisories" |
| [line 22](../bootstrap/reviews/W2-findings.md) (PR #26 finding 6) | Hotfix tests that name no AC (#12, #13, #16, `agentEnv`) | Lot 2.4 — its row names them |
| [line 26](../bootstrap/reviews/W2-findings.md) (PR #28 finding 2) | Test-only story cost estimate five times too high | An estimate refinement, not a record gap; no lot of the plan names it |
| [lines 27–28](../bootstrap/reviews/W2-findings.md) (PR #28 findings 3–4) | `fx runs report` has no request filter; mixes specs-gate runs | Not in lot 2.5's row; no lot of the plan names them (Q6) |
| [line 30](../bootstrap/reviews/W2-findings.md) (PR #28 finding 7) | The red gate cannot tell a mutant-killing test from one that passes | Left out of W2: W5, ADR-0014 ([03-waves.md](../bootstrap/03-waves.md), "Left out of W2") |
| [line 32](../bootstrap/reviews/W2-findings.md) (PR #31 finding 2) | `fx spec amend` refuses a landed story with stale Notes | `planned: lot 2.7` (the row's own status) |
| [lines 34–37](../bootstrap/reviews/W2-findings.md) (PR #60 findings 1, 2, 4 and PR #60/#65 finding 3) | Land refuses the second red; the `build` override has no effect; `DISPUTE_INVALID`; the verifier does not search `test/` | Open, no lot named; none is a threshold or record gap in lot 2.5's row |
| [line 38](../bootstrap/reviews/W2-findings.md) (PR #60 finding 5) | Mutation debt for lot 2.1's new lines | Open — "no lot of the plan covers it yet" (the row's own words) |
| [lines 39](../bootstrap/reviews/W2-findings.md) (PR #60 finding 6), [line 53](../bootstrap/reviews/W2-findings.md) (PR #73 finding 6) | The reviewer trial's findings (medium missed one; what ends the trial) | The W2 review decides |
| [lines 41–44](../bootstrap/reviews/W2-findings.md) (PR #65 findings 1–4) | `roundResults` ignores an existing `it`; specs-gate runs count in the story cap; `COST_CAP_REACHED` cannot resume; byte-for-byte ACs | Open, no lot named |
| [line 46](../bootstrap/reviews/W2-findings.md) (PR #65 finding 6) | Mutation debt for lot 2.2's new lines | Open, no lot named |
| [line 47](../bootstrap/reviews/W2-findings.md) (PR #65 finding 8) | The specs gate's verifier wrote no verdict (`VERDICT_INVALID`) | Open, no lot named. The closest neighbour of c3 — a different gap: the verdict the verifier must write, not the step record of the run |
| [line 48](../bootstrap/reviews/W2-findings.md) (PR #73 finding 1) | No way to correct a finding's proof when the code is right | Open, no lot named |
| [line 49](../bootstrap/reviews/W2-findings.md) (PR #73 finding 2) | `fx request check` fails the factory's own mutation-dry-run check | `planned: a one-story fix before lot 2.4` — lot 2.3b (REQ-023) |
| [line 51](../bootstrap/reviews/W2-findings.md) (PR #73 finding 4) | The main checkout on the integration branch goes stale | `decided`: keep the main checkout on `main` — an operating instruction, no story |
| [line 52](../bootstrap/reviews/W2-findings.md) (PR #73 finding 5) | The usage-limit resume fired 8 hours late | Open, no lot named. Pause-related, but not in lot 2.5's row; a resume-time fix, not a threshold or a record gap |

## Risks

1. **Record-shape changes touch append-only records.** c2–c5 add fields to `runs.jsonl` and `steps.jsonl`, which are append-only and always a superset (ADR-0062, quoted in [stuck-sources.md](stuck-sources.md)). Old records keep their shape: every reader (`fx runs report`, `fx level check`, `fx check debt`, the wall-clock scripts) must tolerate the new fields being absent. The records stay in the main checkout until W3 ([03-waves.md](../bootstrap/03-waves.md), "Left out of W2"), so the shapes must also survive `fx state sync` merges.
2. **Thresholds overfit to a small sample.** W1 holds 73 stories and the measured maximum is 7 runs on one story-step ([stuck-detection-data.md](stuck-detection-data.md) section a); ADR-0028 forbids hand-tuned values and fixes the method (deviation from the recent median, computed by script). A script-computed threshold on few records can be noisy; the specs writer should state the confidence it accepts.
3. **The actor has no existing signal.** c5 cannot infer user from orchestrator from today's records (all 21 overrides are one git user). Any convention (an environment marker, Q5) needs an orchestrator-side change outside the kernel, and the records before it stay unmarked.
4. **The estimate grows with the candidate count.** Seven code stories cost about 16.8 USD of builds against the row's 14.4 (Q1); the row's "~6" and its estimate were written before c7 was added by the orchestrator's decision.
5. **The raw stdout stays uncommitted.** c2 records a reason field instead of committing `.factory/state/raw/` ([.gitignore:5](../../.gitignore)); if a future story needs the raw files, the reason field is the committed evidence, and the two must not diverge.
6. **Draft status.** Lots 2.3b/2.4 outcomes may change the picture — e.g. lot 2.4's ~7 test-only stories add no-review cases to c6's data, and REQ-023's landed fixes change how lot 2.5's own stories are built. Nothing here waits on them, but the specs do.

## Open questions (recommendation first)

- **Q1 — Seven candidates against the plan's ~6 stories.** *Recommendation: keep the seven; let the specs writer merge if it wants the plan's six.* ADR-0056 allows 3 to 8 stories per lot, and every candidate touches few files. If six are wanted, merge c3 and c5 (both touch `cli/commands/gate.ts` and the record shapes) — but note the estimate moves either way: 7 × 2.40 ≈ 16.8 USD of builds against the row's 14.4, and 7 specs gates at 0.28 ≈ 2.0 against 1.7.
- **Q2 — Which records calibrate the thresholds.** The row says "W1 and lot 2.0 data"; two `stuck` defects exist since (REQ-020/S-2, lot 2.1; REQ-022/S-2, lot 2.3), and lots 2.3b/2.4 will add more. *Recommendation: calibrate on W1 and lot 2.0 per the row, report the two later events as context, and do not wait for lots 2.3b/2.4* (*pending lot 2.3b/2.4* if the specs writer wants their records included — that is an option, not a blocker).
- **Q3 — Where the thresholds live and how they are enforced.** ADR-0028: threshold = deviation from the recent median of the same agent, same stage and same request type, computed by script, never by an LLM; the kernel today only counts attempts. *Recommendation: a script-computed threshold file read by the step loops (the shape of the pricing tables), not hand-written per-step numbers in `project.yaml`* — hand-written values would be the hand-tuning ADR-0028 refuses. The exact shape is the specs writer's call.
- **Q4 — What the error reason holds.** The parser already sees a usage-limit refusal (`api_error: usage_limit_reached`, `rate_limit_event` rejected — [claude-code-output.ts:104-105](../../packages/kernel/src/measure/claude-code-output.ts)) and the result event's `is_error`; the engine's stderr is collected but never persisted ([claude-code.ts:162](../../packages/kernel/src/engine/claude-code.ts) returns the parsed output only). *Recommendation: record a structured reason (code plus message) from the parsed output into `runs.jsonl`; keep `.factory/state/raw/` gitignored; decide at specs time whether stderr is also persisted* — 16 of the 26 errors are token-less refusals the parser can already name.
- **Q5 — How the actor is known.** No record today tells user from orchestrator. *Recommendation: an `actor` field sourced from an environment marker the orchestrator sets when it drives the loop (e.g. `FX_ACTOR`), falling back to the git user; the override's `by` keeps the git user.* The orchestrator-side convention is outside the kernel and must be agreed with whoever runs the lots.
- **Q6 — Scope of the verify step records and of the unassigned `fx runs report` findings.** *Recommendation for c3: one `verify` step record per specs-gate verifier run, success or error, mirroring its `gates.jsonl` entry*, so per-story accounting includes specs-gate time ([stuck-detection-data.md](stuck-detection-data.md) "Records I could not interpret" 3). *Recommendation for the two `fx runs report` rows (lines 27–28):* leave them unassigned — lot 2.5's row does not name them and this document invents no destination; the W2 review or a later specs writer places them.
- **Q7 — Does c6 read the story kind?** *Recommendation: yes* — read the request's stories ([spec/story.ts:73-77](../../packages/kernel/src/spec/story.ts)) and name the test-only stories that hold no `review` record; a code story without a review is a different case (`review: true` in `project.yaml`) and the message should say which case it is.
- **Q8 — When lot 2.5's specs are written.** *Recommendation: after lot 2.4 merges*, as the W2 process does for the later lots (specs written when the lot before them is merged; [03-waves.md](../bootstrap/03-waves.md)). c1–c5 and c7 do not depend on lots 2.3b/2.4 outcomes; c6's verification data is richest with lot 2.4's test-only stories on main (*pending lot 2.4*); lot 2.5's own build needs REQ-023's request-check fix, so lot 2.3b must land first (*pending lot 2.3b*).

## Appendix — commands

Run from the repository root at `4d49a60` (helper scripts kept in `/tmp`, never committed; the state records are read from main, never from a working tree — the worktree's copies grow as the next lots run):

```bash
git -C /Users/yannickb/Dev/factory-local fetch origin
git rev-parse --short origin/main                                        # 4d49a60
git show -s --format="%h %ci %s" 4d49a60                                 # 2026-12-13
git show origin/main:.factory/state/runs.jsonl     > /tmp/runs-main.jsonl
git show origin/main:.factory/state/steps.jsonl    > /tmp/steps-main.jsonl
git show origin/main:.factory/state/gates.jsonl    > /tmp/gates-main.jsonl
git show origin/main:.factory/state/overrides.jsonl > /tmp/overrides-main.jsonl

# (c1) the attempt caps and the stuck defects
grep -n "const ATTEMPTS" packages/kernel/src/loop/red.ts packages/kernel/src/loop/fix.ts \
       packages/kernel/src/loop/review.ts packages/kernel/src/loop/arbitrate.ts   # 2 in each
grep -n "max_green_runs" .factory/project.yaml                                   # :34, value 2
grep -n "maxGreenRuns" packages/kernel/src/story/config.ts                       # :9, :60, :73 (default 3)
grep -n '"stuck"' packages/kernel/src/loop/green.ts                              # :139, :237
jq -r 'select(.step=="defect" and .kind=="stuck") | .target' /tmp/steps-main.jsonl | sort | uniq -c
#  9 stuck defects on 8 targets: REQ-008/S-3 ×2, REQ-008/S-7, REQ-009/S-1, REQ-012/S-7,
#  REQ-013/S-2, REQ-014/S-2, REQ-020/S-2, REQ-022/S-2

# (c2) the run records: statuses, no reason, token-less vs partial, verify runs
jq -r '.status' /tmp/runs-main.jsonl | sort | uniq -c                          # 26 error, 402 success
jq -r 'select(.status=="error") | has("reason")' /tmp/runs-main.jsonl | sort | uniq -c   # 26 false
jq -r 'select(.status=="error") | keys_unsorted | join(",")' /tmp/runs-main.jsonl | sort -u | head -1
# run_id,at,level,target,step,agent,attempt,engine,engine_version,models,requested_model,effort,tokens,
# duration_ms,turns,cost_reported,cost_computed,status,raw_ref — no reason key
jq -r 'select(.status=="error") | (.models | length)' /tmp/runs-main.jsonl | sort | uniq -c   # 16 zero, 10 one
jq -r 'select(.status=="error" and (.models|length)==0) | .duration_ms' /tmp/runs-main.jsonl | sort -n | sed -n '1p;$p'   # 381, 549
jq -r 'select(.status=="error" and (.models|length)>0) | .cost_computed' /tmp/runs-main.jsonl | sort -n | sed -n '1p;$p'  # 0.04264, 1.23602
jq -r 'select(.step=="verify") | .status' /tmp/runs-main.jsonl | sort | uniq -c               # 9 error, 62 success (71)
grep -n "state/raw" .gitignore                                                        # :5 .factory/state/raw/
grep -n "usage_limit_reached" packages/kernel/src/measure/claude-code-output.ts       # :105
grep -n "RAW_DIR" packages/kernel/src/measure/record.ts                               # :5
grep -n "return { ok: true" packages/kernel/src/engine/claude-code.ts                 # :162 (stderr not returned)

# (c3) verify runs vs step records; the StepName type
jq -c 'select(.step=="verify")' /tmp/steps-main.jsonl | wc -l                        # 0
wc -l < /tmp/steps-main.jsonl                                                        # 506
sed -n '5p' packages/kernel/src/story/steps.ts                                       # StepName holds no "verify"
grep -n 'step: "verify"' packages/kernel/src/cli/commands/gate.ts                    # :130 (verify() at :112, called at :155)

# (c4) the discard records
jq -r 'select(.step=="discard") | keys_unsorted | join(",")' /tmp/steps-main.jsonl | sort | uniq -c   # 14 × "at,level,target,step,paths"
jq -r 'select(.step=="discard") | .target' /tmp/steps-main.jsonl | sort -u | wc -l   # 11 stories
sed -n '19,20p' packages/kernel/src/story/steps.ts                                   # the discard field is paths only
grep -n 'step: "discard"' packages/kernel/src/loop/discard.ts packages/kernel/src/loop/fix.ts         # :12, :98

# (c5) the actors
jq -r '.by' /tmp/overrides-main.jsonl | sort | uniq -c                               # 21 yannickb
jq -r 'select(.cause) | .target + " " + .cause' /tmp/overrides-main.jsonl            # 5 records with a cause
jq -c 'select(.step=="verify")' /tmp/steps-main.jsonl | wc -l                        # (no step record holds any actor key)
node -e 'const fs=require("fs");const s=fs.readFileSync("/tmp/steps-main.jsonl","utf8").split("\n").filter(Boolean).map(JSON.parse);const k=new Set();for(const r of s)for(const x of Object.keys(r))if(/by|actor|who|user/i.test(x))k.add(x);console.log([...k])'   # []
grep -n "gitUser\|by: await" packages/kernel/src/cli/commands/gate.ts                # :64, :88
grep -n "readonly by" packages/kernel/src/gate/override.ts packages/kernel/src/story/correct.ts   # :33, :32
grep -n 'by: name' packages/kernel/src/cli/commands/story.ts                         # :90

# (c6) fx check debt
sed -n '11,22p' packages/kernel/src/check/debt.ts                                    # advisoryFindings reads review records only
grep -n "advisory findings" packages/kernel/src/cli/commands/check.ts                # :75
grep -n "StoryKind" packages/kernel/src/spec/story.ts                                # :73-77
grep -n "STORY_KIND_TESTS" packages/kernel/src/cli/commands/story.ts                 # :128

# (c7) the toolchain
grep -n "ignores" eslint.config.js                                                   # :6, no .claude entry
grep -n "SKIPPED_NAMES" packages/kernel/test/support/temp-workspace.ts               # :9, :25

# the lot row and the findings rows
grep -n "Stuck detection and record gaps" docs/bootstrap/03-waves.md                 # :82
grep -n "Stuck-detection thresholds" docs/bootstrap/reviews/W2-findings.md           # :40
grep -n "fx check debt REQ-018" docs/bootstrap/reviews/W2-findings.md                # :29
grep -n "claude/worktrees" docs/bootstrap/reviews/W2-findings.md                     # :50
grep -n "Keep no review" docs/bootstrap/reviews/W2-findings.md                       # :19 (decided)

# REQ-023 on main: two specs-gate verify runs, no build runs (lot 2.3b not landed)
jq -r 'select(.target | startswith("REQ-023")) | [.target, .step, .status] | @tsv' /tmp/runs-main.jsonl

# the repo's markdown link checker (the /tmp helper the prior docs PRs ran)
node /tmp/t19-check.mjs <worktree-root>          # prints "checked N files, M relative links" + ADR index result
```