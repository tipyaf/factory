# W2 plan versus actual, per lot

- Data as of `ac402ca` (`origin/main`, 2026-12-12 23:49 UTC), the commit `origin/main` held when this analysis was started. The REQ-020 records are identical at the current `origin/main` (`4db0685`; checked line by line, see [Notes](#notes-and-limits)), so every actual below holds at both commits.
- Sources: the plan is [03-waves.md](../bootstrap/03-waves.md), the W2 lots table (lot 2.1 row, line 77 at `ac402ca`); the actuals are `.factory/state/runs.jsonl` and `steps.jsonl` at that commit (plus `overrides.jsonl`, `amendments.jsonl` and `gates.jsonl` for the correction counts), filtered on target `REQ-020*`. Every figure comes from the commands in the [appendix](#appendix-commands), recomputed twice with two independent scripts (the analysis and the check script, both quoted there); the two agree on every figure.
- Convention: `runs.jsonl` is the source for run counts and costs; `steps.jsonl` records step transitions (a story's six `landed` records, one `paused`, the `defect`/`discard`/`dispute`/`ruling` events), not every run — e.g. S-2's three red runs carry two `red` step records, and review retries share one `review` record. Loop = every run whose step is not `verify`; specs-gate runs = the `verify` step (the verifier agent's runs, as in [run-costs.md](run-costs.md) section 1). Costs are `cost_computed` (notional, subscription login at the list prices of `.factory/pricing/2026-12.yaml`); `cost_reported` equals it on every REQ-020 run (max difference 5e-7 USD). USD figures are rounded to cents in the tables; differences are computed from the unrounded values (loop 9.9177, specs gate 2.3227, total 12.2404). **Data only, no recommendation.**

## Lot 2.1 — REQ-020 (PR #60, merged)

**Plan**, [03-waves.md](../bootstrap/03-waves.md) line 77 (at `ac402ca`): **6 stories**, estimate **"14.4 + 1.7 gates"** USD — 14.4 USD of build, 1.7 USD of specs gates. The estimate basis is line 89 of the same file: a code story costs 2.40 USD (6 × 2.40 = 14.4), a specs gate about 0.28 USD (6 × 0.28 ≈ 1.7); each request under its 40 USD cap. The lot's own PR (#60) quotes the same estimate ("estimate 14.4 USD").

| Metric | Plan (line 77) | Actual (records at `ac402ca`) | Difference |
|---|---|---|---|
| Stories | 6 | 6 landed (`landed` step records, S-1 to S-6) | 0 |
| Build USD | 14.40 | 9.92 (34 loop runs) | −4.48 (−31.1 %) |
| Gates USD | 1.70 | 2.32 (9 specs-gate verify runs) | +0.62 (+36.6 %) |
| Total USD | 16.10 | 12.24 (43 runs, 11.02 M tokens) | −3.86 (−24.0 %) |

### Runs per step (actual)

| Step | Runs | Success | Error | USD |
|---|---|---|---|---|
| red | 8 | 8 | 0 | 2.81 |
| green | 9 | 9 | 0 | 1.67 |
| review | 9 | 8 | 1 | 3.90 |
| review_red (fix round tests) | 3 | 3 | 0 | 0.54 |
| review_fixed (fix round code) | 3 | 3 | 0 | 0.24 |
| verify (specs gate) | 9 | 9 | 0 | 2.32 |
| arbitrate (dispute ruling) | 1 | 1 | 0 | 0.14 |
| diagnose (verifier) | 1 | 1 | 0 | 0.62 |
| **Total** | **43** | **42** | **1** | **12.24** |

### USD per token category (actual)

| Category | Loop | Specs gate | All |
|---|---|---|---|
| input | 0.00 | 0.00 | 0.00 |
| cache write 5 m | 0.00 | 0.00 | 0.00 |
| cache write 1 h | 5.52 | 1.40 | 6.92 |
| cache read | 1.49 | 0.25 | 1.74 |
| output | 2.91 | 0.68 | 3.58 |
| **Total** | **9.92** | **2.32** | **12.24** |

No run wrote to the 5-minute cache (`cache_write_5m` is 0 on all 43 runs). Cache writes at the 1-hour price are 6.92 of the 12.24 USD, 56.5 % of the lot (loop 55.7 %, specs gate 60.1 %); the same dominance [run-costs.md](run-costs.md) section 2 measures across all lots.

### Per story (actual)

| Story | Runs | Loop runs / USD | Specs-gate runs / USD | All USD |
|---|---|---|---|---|
| REQ-020/S-1 | 8 | 6 / 1.29 | 2 / 0.50 | 1.79 |
| REQ-020/S-2 | 11 | 8 / 2.68 | 3 / 0.82 | 3.50 |
| REQ-020/S-3 | 4 | 3 / 0.85 | 1 / 0.28 | 1.13 |
| REQ-020/S-4 | 9 | 8 / 1.74 | 1 / 0.17 | 1.90 |
| REQ-020/S-5 | 6 | 5 / 1.46 | 1 / 0.32 | 1.78 |
| REQ-020/S-6 | 5 | 4 / 1.91 | 1 / 0.23 | 2.14 |
| **Total** | **43** | **34 / 9.92** | **9 / 2.32** | **12.24** |

### Corrections, retries and pauses (actual, from the records)

| Item | Count | Records |
|---|---|---|
| Retries (runs with `attempt` > 1) | 3 | S-1 review (attempt 2, 0.32 USD), S-2 green (attempt 2, 0.12), S-4 review (attempt 2, 0.36); all three succeeded |
| Discards | 2 | S-2 (`defect` after its verifier diagnosis, then `discard`, then a re-red after the override below); S-4 (`dispute` then `discard` then `ruling`, verdict `accepted`, in the red phase) |
| Overrides | 2 | both REQ-020/S-2, stage `build`: cause `spec` (18:11Z, "dispute file fails", a fail result overridden); cause `kernel` (18:22Z, commit-order — a second red commit — a fail result overridden) |
| Amendments | 1 | REQ-020/S-2 (`fx spec amend`, Notes only, no AC changed; the story re-gated) |
| Paused steps | 1 | REQ-020/S-6, at its review (usage limit), `until` 2026-12-12T22:40Z; resumed with `fx story run` |
| Error runs | 1 | S-6 review attempt 1 (0.43 USD, 68.0 s; cut by the usage limit, per PR #60) |

## Running total — W2 lots merged at the as-of commit

At `ac402ca` lot 2.1 is the only W2 lot merged, so the running total is lot 2.1 itself. Later lots are added by later tasks.

| Scope | Stories (plan / actual) | Build USD (plan / actual / diff) | Gates USD (plan / actual / diff) | Total USD (plan / actual / diff) |
|---|---|---|---|---|
| W2 merged so far (lot 2.1) | 6 / 6 | 14.40 / 9.92 / −4.48 | 1.70 / 2.32 / +0.62 | 16.10 / 12.24 / −3.86 (−24.0 %) |

## Cross-check against PR #60's own figures

PR #60's body ("Cost and runs" and "Retries, overrides, amendments, hand corrections" sections) states: **43 runs, 12.24 USD, 11.0 M tokens** (estimate 14.4 USD, request cap 40); 9 verify runs (2.32 USD) of specs gates, loop 34 runs (9.92 USD); per story S-1 1.79 (8), S-2 3.50 (11), S-3 1.13 (4), S-4 1.90 (9), S-5 1.78 (6), S-6 2.14 (5); red 8 (S-2: 3), green 9 (S-2: 3, S-4: 2), review 9 (S-1, S-4 and S-6: 2 each), fix round 6, arbitrate 1, diagnose 1.

Every figure matches the recomputation above — the token total recomputes to 11.02 M, the PR's "11.0 M" rounded. **No numeric discrepancy.** One descriptive nuance, not a numeric one: PR #60 describes the 9 verify runs as "W2 specs on 2026-12-12, plus the re-gate of S-2 after its amendment"; the records break them down as six first-pass gate runs (S-1 to S-6, 14:04 to 14:07Z — the gate **result** was `fail` for S-1 and S-2, `VERIFIER_REFUSED`, while the runs themselves succeeded), two re-gates that passed (S-1 and S-2, 17:42 and 17:43Z), and the post-amendment re-gate of S-2 (18:11Z). The count (9) agrees; the PR's parenthetical does not spell out the two failed first passes.

## Notes and limits

- **As-of and scope**: lot 2.1 (REQ-020, PR #60, merged 2026-12-12 23:02 UTC) is the only W2 lot merged at `ac402ca`, so it is the only lot in this file. Lot 2.2 (REQ-021, PR #65) merged into `origin/main` three minutes later (`4db0685`, 2026-12-12 23:52 UTC), after this analysis was started; it is not covered here and a later task adds it. The REQ-020 records are identical at `ac402ca` and `4db0685` (the REQ-020 lines of all five state files diff clean), so no figure above depends on the choice of commit.
- REQ-021 and REQ-022 also have records at `origin/main` — 12 runs, all specs-gate `verify` runs (REQ-021: 4 runs, 0.76 USD; REQ-022: 8 runs, 0.86 USD), the specs gates of lots 2.2 and 2.3 whose builds had not started at the as-of commit. They are not lot 2.1's and are excluded from every figure above.
- The specs gates of a lot run before its build, on its merged specs ([03-waves.md](../bootstrap/03-waves.md) line 93), so the "gates USD" column covers exactly these verify runs.
- Costs are notional: the engine runs on the subscription login and costs are computed from the list prices. Nothing was verified by re-running the engine; every figure is read from the committed records at `ac402ca`.

## Appendix: commands

Run from the repository root at `ac402ca`. Two scripts, both kept in `/tmp` (not committed):

- `python3 /tmp/t32-analysis.py` — prints every figure above (run counts, USD by step, category, loop vs specs gate, per story, corrections, the plan-line checks, the differences).
- `node /tmp/t32-verify.mjs` — an independent recomputation (node, different code path) with a PASS/FAIL check per figure; every check passes.

```bash
# the plan: lot 2.1 row (line 77) and the estimate basis (line 89)
sed -n '77p;89p' docs/bootstrap/03-waves.md

# actuals: every REQ-020 run (target, step, status, attempt, cost)
jq -r 'select(.target | startswith("REQ-020")) | [.target, .step, .status, .attempt, .cost_computed] | @tsv' .factory/state/runs.jsonl

# loop vs specs gate: run counts and USD
jq -s '[.[] | select(.target | startswith("REQ-020"))] | group_by(.step == "verify") | map({verify: (.[0].step == "verify"), runs: length, usd: ((map(.cost_computed) | add) * 100 | round / 100)})' .factory/state/runs.jsonl

# step records: landed, paused, defect, discard, dispute, ruling counts
jq -r 'select(.target | startswith("REQ-020")) | .step' .factory/state/steps.jsonl | sort | uniq -c

# overrides and amendments of the lot
jq -r 'select(.target | startswith("REQ-020")) | [.at, .target, (.cause // .stage // "-")] | @tsv' .factory/state/overrides.jsonl .factory/state/amendments.jsonl

# REQ-020 records identical at ac402ca and the current origin/main (4db0685, the merge of PR #65)
for f in runs steps overrides amendments gates; do diff <(grep REQ-020 .factory/state/$f.jsonl) <(git show origin/main:.factory/state/$f.jsonl | grep REQ-020) > /dev/null && echo "$f: identical"; done

# the lot's own figures, for the cross-check
gh pr view 60 --json body -q .body
```