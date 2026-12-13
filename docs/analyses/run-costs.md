# Run cost and cache analysis

- Data as of `4c0cd67` (`origin/main`, 2026-12-12)
- Source: `.factory/state/runs.jsonl` — 314 agent-run records. Prices: `.factory/pricing/2026-12.yaml`, the table [pricing.ts](../../packages/kernel/src/measure/pricing.ts) loads (`priceRun`, USD per million tokens); no price is taken from memory. The only two models in the data are priced there: `claude-opus-5-5` (input 4, cache write 5 m 5, cache write 1 h 8, cache read 0.2, output 20) and `claude-sonnet-5-5` (input 2, cache write 5 m 2.5, cache write 1 h 4, cache read 0.1, output 10).
- Context: [W1 review](../bootstrap/reviews/W1.md), section 3, finding 7: "Cache writes dominate notional cost (54 %, as in W0) … *Action (W2)*: find out whether the CLI can use the 5-minute cache for agent runs; measure, do not tune blind." This document measures; it recommends nothing beyond what the numbers show.
- Method: every figure comes from the commands in the [appendix](#appendix-commands). Costs are `cost_computed` (notional, subscription login at list prices). Recomputing each run from its tokens and the price table matches `cost_computed` within 1e-6 USD (max difference over 314 runs), which validates the price reading. Durations are `duration_ms` in seconds. Median and p90 use linear interpolation. USD figures are rounded to cents in the tables.

## 1. Cost by request, step, agent and model

Overall: **314 runs, 295 `success`, 19 `error`, 96.59 USD** notional. (Cross-check: REQ-006 to REQ-014 — the W1 scope — is 180 runs and 50.90 USD, the [W1 review](../bootstrap/reviews/W1.md) figure. REQ-010 has no records; W1 reserves it for fixtures.)

### By request

| Request | Runs | Success | Error | Cost USD | Duration median | p90 | Max |
|---|---|---|---|---|---|---|---|
| REQ-006 | 21 | 21 | 0 | 7.84 | 61.7 s | 97.8 s | 123.2 s |
| REQ-007 | 14 | 14 | 0 | 2.70 | 23.8 s | 45.0 s | 68.3 s |
| REQ-008 | 28 | 26 | 2 | 5.48 | 31.7 s | 56.4 s | 95.7 s |
| REQ-009 | 19 | 19 | 0 | 4.37 | 31.1 s | 85.8 s | 106.3 s |
| REQ-011 | 12 | 12 | 0 | 3.56 | 48.8 s | 79.8 s | 238.7 s |
| REQ-012 | 47 | 42 | 5 | 17.53 | 48.6 s | 142.8 s | 288.2 s |
| REQ-013 | 27 | 27 | 0 | 7.43 | 27.5 s | 123.7 s | 194.5 s |
| REQ-014 | 12 | 12 | 0 | 1.98 | 20.8 s | 45.2 s | 79.7 s |
| REQ-015 | 52 | 45 | 7 | 19.80 | 59.2 s | 233.5 s | 328.6 s |
| REQ-016 | 45 | 44 | 1 | 16.95 | 40.0 s | 140.6 s | 382.9 s |
| REQ-017 | 13 | 13 | 0 | 2.96 | 29.5 s | 51.1 s | 69.9 s |
| REQ-018 | 14 | 14 | 0 | 3.82 | 39.8 s | 58.6 s | 152.8 s |
| REQ-019 | 10 | 6 | 4 | 2.17 | 34.6 s | 59.4 s | 78.1 s |

### By step

| Step | Runs | Success | Error | Cost USD | Duration median | p90 | Max |
|---|---|---|---|---|---|---|---|
| red | 94 | 93 | 1 | 33.43 | 50.7 s | 95.4 s | 166.2 s |
| green | 83 | 81 | 2 | 13.51 | 26.6 s | 97.5 s | 238.7 s |
| review | 28 | 23 | 5 | 24.55 | 189.0 s | 308.6 s | 382.9 s |
| review_red (fix round tests) | 30 | 27 | 3 | 8.24 | 48.2 s | 87.8 s | 117.9 s |
| review_fixed (fix round code) | 26 | 23 | 3 | 3.54 | 19.7 s | 96.5 s | 248.3 s |
| verify (specs gate) | 45 | 41 | 4 | 11.69 | 37.4 s | 60.0 s | 152.8 s |
| arbitrate (dispute ruling) | 5 | 5 | 0 | 0.97 | 33.2 s | 46.9 s | 55.6 s |
| diagnose (verifier) | 3 | 2 | 1 | 0.68 | 25.7 s | 44.0 s | 48.6 s |

### By agent

| Agent | Runs | Success | Error | Cost USD | Duration median | p90 | Max |
|---|---|---|---|---|---|---|---|
| test-author | 129 | 125 | 4 | 42.64 | 48.7 s | 94.9 s | 166.2 s |
| developer | 109 | 104 | 5 | 17.05 | 25.6 s | 98.2 s | 248.3 s |
| reviewer | 28 | 23 | 5 | 24.55 | 189.0 s | 308.6 s | 382.9 s |
| verifier | 48 | 43 | 5 | 12.36 | 36.3 s | 59.0 s | 152.8 s |

### By model

| Model | Runs | Success | Error | Cost USD | Share |
|---|---|---|---|---|---|
| claude-opus-5-5 | 205 | 199 | 6 | 82.45 | 85.4 % |
| claude-sonnet-5-5 | 98 | 96 | 2 | 14.14 | 14.6 % |
| (no model entry, no tokens) | 11 | 0 | 11 | 0.00 | 0 % |

No run used more than one model (checked: 0 runs with two model entries). The 11 token-less runs all ended in 0.4 to 0.55 s with `status: error`; `runs.jsonl` records no reason for any error (see [Limits](#limits-and-records)).

## 2. Cost by token category

Overall, 96.59 USD:

| Category | USD | Share |
|---|---|---|
| cache write 1 h | 51.90 | 53.7 % |
| output | 30.08 | 31.1 % |
| cache read | 14.59 | 15.1 % |
| input | 0.02 | 0.0 % |
| cache write 5 m | 0.00 | 0.0 % |

No run wrote to the 5-minute cache (`cache_write_5m` is 0 on all 314 runs), and input tokens are negligible. Cache writes at the 1-hour price are the dominant cost, 53.7 % overall — the same order as W1's 54 %.

Per step (USD and share of the step's cost):

| Step | Total USD | cache write 1 h | cache write 5 m | cache read | output | input |
|---|---|---|---|---|---|---|
| red | 33.43 | 18.58 (55.6 %) | 0 (0 %) | 4.18 (12.5 %) | 10.65 (31.9 %) | 0.01 (0 %) |
| green | 13.51 | 8.40 (62.2 %) | 0 (0 %) | 1.80 (13.3 %) | 3.31 (24.5 %) | 0.00 (0 %) |
| review | 24.55 | 10.41 (42.4 %) | 0 (0 %) | 5.29 (21.5 %) | 8.85 (36.0 %) | 0.00 (0 %) |
| review_red | 8.24 | 4.47 (54.2 %) | 0 (0 %) | 1.05 (12.7 %) | 2.72 (33.0 %) | 0.00 (0 %) |
| review_fixed | 3.54 | 2.22 (62.8 %) | 0 (0 %) | 0.51 (14.5 %) | 0.80 (22.7 %) | 0.00 (0 %) |
| verify | 11.69 | 6.83 (58.4 %) | 0 (0 %) | 1.51 (13.0 %) | 3.34 (28.6 %) | 0.00 (0 %) |
| arbitrate | 0.97 | 0.56 (57.5 %) | 0 (0 %) | 0.15 (15.5 %) | 0.26 (27.0 %) | 0.00 (0 %) |
| diagnose | 0.68 | 0.44 (64.5 %) | 0 (0 %) | 0.09 (13.6 %) | 0.15 (21.9 %) | 0.00 (0 %) |

## 3. Counterfactual: the 5-minute cache

Each run's cost is recomputed as if its `cache_write_1h` tokens had been written at the 5-minute price (opus-5-5: 8 → 5 USD/M; sonnet-5-5: 4 → 2.5 USD/M), every other category unchanged.

| Scope | Actual USD | At the 5 m price | Saving | Saving % |
|---|---|---|---|---|
| Overall | 96.59 | 77.13 | **19.46** | 20.2 % |
| red | 33.43 | 26.46 | 6.97 | 20.8 % |
| green | 13.51 | 10.36 | 3.15 | 23.3 % |
| review | 24.55 | 20.64 | 3.90 | 15.9 % |
| review_red | 8.24 | 6.56 | 1.68 | 20.3 % |
| review_fixed | 3.54 | 2.70 | 0.83 | 23.5 % |
| verify | 11.69 | 9.12 | 2.56 | 21.9 % |
| arbitrate | 0.97 | 0.76 | 0.21 | 21.6 % |
| diagnose | 0.68 | 0.51 | 0.16 | 24.2 % |

**The limit, stated plainly:** this counterfactual assumes no extra cache misses. A 5-minute cache entry expires after 5 minutes; if the next run of a story comes later than that, the run cannot read it and writes again (possibly at the 1-hour price anyway), so the saving above is an upper bound that holds only while runs stay close together.

**How close are consecutive runs of the same story?** Measured from `at` and `duration_ms`. A run record's `at` is the **end** of the run, not its start: [claude-code.ts:139](../../packages/kernel/src/engine/claude-code.ts) takes `new Date().toISOString()` after the awaited `execute(...)` of line 138, and [state/runs.ts:27](../../packages/kernel/src/state/runs.ts) and [measure/record.ts:82](../../packages/kernel/src/measure/record.ts) pass it into the record. So the previous run ends at `prev.at` and the next run starts at `next.at − next.duration_ms`: gap = (next.at − next.duration_ms) − prev.at. (The first version of this analysis read `at` as the start and reported 86 "negative gaps"; those were an artifact of that reading — with the corrected formula no pair is negative.)

- 235 consecutive run pairs within stories, every one well ordered (no overlap).
- **191 of 235 (81.3 %) start less than 5 minutes after the previous run ended**; 179 (76.2 %) start less than 1 minute after.
- Gap min / median / max: 0.6 s / 13.6 s / 237 355.6 s (about 66 h — a story that waited a long time between runs, e.g. over a usage-limit reset). The 44 pairs over 5 minutes carry that long tail.

What the numbers show: consecutive runs of a story usually happen within seconds of each other (median 13.6 s), so the 1-hour cache written by one run is essentially always alive for the next — cache reuse across runs is likely at all. A *5-minute* TTL would cover 81.3 % of the transitions; the other 44 pairs wait longer. This document does not tune anything.

## 4. REQ-018 and REQ-019 against their estimates

The estimates live in each request's Notes. REQ-018 (`.factory/requests/REQ-018/request.md`): "Estimate: 7 test-author runs at 1.0 to 1.8 USD (REQ-017's simpler stories cost 0.6 to 1.0), about 10 USD with one retry in three, under the 40 USD request cap." REQ-019 (`.factory/requests/REQ-019/request.md`): "6 test-author runs at 1.0 to 1.8 USD, S-6 the longest (53 entries and their expressions), about 9 USD with one retry in three, under the 40 USD request cap."

Actuals as of `4c0cd67` (test-only stories, `kind: tests`: one red run each, no green, no review):

| Story | Red run (build) | Red cost USD | Specs-gate verify runs | Verify cost USD |
|---|---|---|---|---|
| REQ-018/S-1 | 1 | 0.26 | 1 | 0.27 |
| REQ-018/S-2 | 1 | 0.30 | 1 | 0.44 |
| REQ-018/S-3 | 1 | 0.19 | 1 | 0.18 |
| REQ-018/S-4 | 1 | 0.34 | 1 | 0.31 |
| REQ-018/S-5 | 1 | 0.22 | 1 | 0.25 |
| REQ-018/S-6 | 1 | 0.25 | 1 | 0.27 |
| REQ-018/S-7 | 1 | 0.28 | 1 | 0.25 |
| REQ-018 total | 7 | **1.84** | 7 | **1.98** |

REQ-018's build cost is **1.84 USD for 7 red runs (0.19 to 0.34 USD each), against the estimated 1.0 to 1.8 USD per run and about 10 USD for the lot** — the estimate was about five times the actual (PR #28's own body says the same). The 7 verify runs (1.98 USD) are the specs gate of [PR #27](https://github.com/tipyaf/factory/pull/27), not this lot's build.

REQ-019 has **no build runs as of `4c0cd67`**: its 10 records are all specs-gate verify runs (6 success, 4 error — the error runs of S-3 to S-6 were re-run and passed), 2.17 USD total. Lot 2.0e runs on the integration branch and is not merged at this commit, so the actual cost per story cannot be compared with the about-9-USD estimate yet.

## 5. W2 lots: per-lot totals (lots 2.0a to 2.3)

Sections 5 to 7 extend this document past its snapshot: data as of `807069e` (`origin/main`, 2026-12-13), 428 agent-run records, read from main with `git show origin/main:.factory/state/runs.jsonl` — never from a working tree, where the next lots run and write their records (the reading [cache-ttl-trial.md](cache-ttl-trial.md) uses). Costs are `cost_computed` at the prices of `.factory/pricing/2026-12.yaml`; USD figures are rounded to cents in the tables. Sections 1 to 4 keep their `4c0cd67` snapshot.

The lot→request mapping is the one of [03-waves.md](../bootstrap/03-waves.md) (W2 section) and [cache-ttl-trial.md](cache-ttl-trial.md) section 1: 2.0a = REQ-015, 2.0b = REQ-016, 2.0c = REQ-017, 2.0d = REQ-018, 2.0e = REQ-019, 2.1 = REQ-020, 2.2 = REQ-021, 2.3 = REQ-022.

| Lot | Request | Runs | Success | Error | Cost USD |
|---|---|---|---|---|---|
| 2.0a | REQ-015 | 52 | 45 | 7 | 19.80 |
| 2.0b | REQ-016 | 45 | 44 | 1 | 16.95 |
| 2.0c | REQ-017 | 15 | 15 | 0 | 3.50 |
| 2.0d | REQ-018 | 14 | 14 | 0 | 3.82 |
| 2.0e | REQ-019 | 16 | 12 | 4 | 3.75 |
| 2.1 | REQ-020 | 43 | 42 | 1 | 12.24 |
| 2.2 | REQ-021 | 26 | 25 | 1 | 9.40 |
| 2.3 | REQ-022 | 35 | 30 | 5 | 8.22 |
| **Total, lots 2.0a to 2.3** | | **246** | **227** | **19** | **77.68** |

Cross-check against section 1's by-request table (the `4c0cd67` snapshot):

- Identical: REQ-015 (52 runs, 19.80 USD), REQ-016 (45, 16.95) and REQ-018 (14, 3.82) — no records of those lots landed after the snapshot.
- REQ-017: 15 runs / 3.50 USD here, 13 / 2.96 in section 1. The difference is the two REQ-017/S-4 verify runs of 2026-12-12 13:30 UTC (both success, 0.54 USD) that landed on main after `4c0cd67`; nothing is recomputed differently. [cache-ttl-trial.md](cache-ttl-trial.md) section 3.4 records the same difference at its own as-of commit.
- REQ-019: 16 / 3.75 here, 10 / 2.17 in section 1. The difference is the six red build runs of lot 2.0e (S-1 to S-6, 2026-12-12 13:25 to 13:32 UTC, all success, 1.58 USD): section 4 states REQ-019 had no build runs at `4c0cd67` because lot 2.0e was not merged then; the build is on main now.
- New since `4c0cd67`: REQ-020 (43 runs, 12.24 USD), REQ-021 (26, 9.40) and REQ-022 (35, 8.22, section 6). The REQ-020 and REQ-021 rows match [cache-ttl-trial.md](cache-ttl-trial.md) section 3.2: the 29 records added between its `787a4e5` and `807069e` are the 27 loop runs of lot 2.3 and the 2 specs-gate verify runs of REQ-023.
- The counts add up: 428 = 180 (W1, REQ-006 to REQ-014, section 1) + 246 (the lots above) + 2 (the REQ-023 verify runs, section 7).

## 6. REQ-022 (lot 2.3) in detail

Lot 2.3 built the request-run stage itself — `fx request run`, `fx request check`, `fx request pr` — and is still built story by story by hand: its own request says "This lot itself is still run, checked and opened by hand; lot 2.4 is the first run by `fx request run`, `fx request check` and `fx request pr`" ([REQ-022's request](../../.factory/requests/REQ-022/request.md), Notes; [03-waves.md](../bootstrap/03-waves.md), W2 process). Its 35 records at `807069e` split in two:

- **8 specs-gate verify runs, 0.86 USD** — the gate of the lot's specs, run before the build: four error runs of 2026-12-12 14:08 UTC (token-less, 0.38 to 0.55 s, cost 0 — the pattern section 1 describes, `runs.jsonl` recording no reason) and four successful runs the same day 17:44 to 17:45 UTC, one per story (0.19 to 0.27 USD each).
- **27 loop runs, 7.36 USD** — the build itself, red to review, with one error (S-1's first green attempt, below).

Total **8.22 USD, 30 success, 5 error**. The W2 lot table of [03-waves.md](../bootstrap/03-waves.md) estimates lot 2.3 at 9.6 USD of build plus 1.1 USD of gates; the actuals are 7.36 and 0.86.

### Per story

The shape of section 4's table: the loop runs (everything but the specs gate) and the specs-gate verify runs.

| Story | Loop runs | Loop cost USD | Specs-gate verify runs | Verify cost USD |
|---|---|---|---|---|
| REQ-022/S-1 | 7 | 1.99 | 2 | 0.20 |
| REQ-022/S-2 | 8 | 2.14 | 2 | 0.27 |
| REQ-022/S-3 | 6 | 1.40 | 2 | 0.19 |
| REQ-022/S-4 | 6 | 1.83 | 2 | 0.20 |
| REQ-022 total | 27 | **7.36** | 8 | **0.86** |

### Per step

The shape of section 1's by-step table, for the 35 records of REQ-022:

| Step | Runs | Success | Error | Cost USD | Duration median | p90 | Max |
|---|---|---|---|---|---|---|---|
| red | 5 | 5 | 0 | 2.00 | 79.1 s | 90.1 s | 97.1 s |
| green | 6 | 5 | 1 | 1.02 | 60.7 s | 72.7 s | 79.5 s |
| review | 4 | 4 | 0 | 2.60 | 97.0 s | 119.9 s | 126.7 s |
| review_red (fix round tests) | 5 | 5 | 0 | 0.99 | 29.3 s | 52.3 s | 53.7 s |
| review_fixed (fix round code) | 5 | 5 | 0 | 0.37 | 22.3 s | 34.7 s | 37.8 s |
| verify (specs gate) | 8 | 4 | 4 | 0.86 | 13.6 s | 30.5 s | 38.2 s |
| arbitrate (dispute ruling) | 1 | 1 | 0 | 0.15 | 12.9 s | 12.9 s | 12.9 s |
| diagnose (verifier) | 1 | 1 | 0 | 0.23 | 45.3 s | 45.3 s | 45.3 s |
| **Total** | **35** | **30** | **5** | **8.22** | | | |

The verify row's durations mix the four token-less errors (under 0.6 s) with the four successful gate runs (median 27.1 s).

The 5 error runs: the 4 token-less verify errors above, and S-1's first green attempt (7.2 s, 0.09 USD, 7 turns) — a partial run, the kind the Limits section lists. The retry pattern the records show: S-1 ran red twice (attempt 1 and 2, both success) and its two successful greens sit on either side of an arbitrate run (dispute ruling); S-2's fix round ran review_fixed three times with a diagnose run (verifier) in between. `runs.jsonl` records no reason for any of them (Limits and records). The 27 loop runs are the first data of the cache-TTL trial ([cache-ttl-trial.md](cache-ttl-trial.md) section 4); this document reads their cost only.

## 7. Role-swap trial

The role-swap trial records the run cost of the lots it covers, in the columns of the W2 per-lot table (section 5). Its baseline is lot 2.3 (REQ-022), run by the orchestrator: **35 runs, 8.22 USD** (section 6). The trial, decided by the user on 2026-12-13: the Local-Agent executes the lots, the orchestrator only verifies and merges; two lots, 2.3b and 2.4, evaluated after 2.4 (costs and quality). The row of lot 2.3b is filled from the records at `90a3a07`, the merge of PR [#85](https://github.com/tipyaf/factory/pull/85) (a later task, T-52); the row of lot 2.4 was pending until lot 2.4 landed and is filled afterwards (audit correction FIX-10), from that lot's records in `.factory/state/runs.jsonl` on main at `d842ec4`, the merge of PR [#93](https://github.com/tipyaf/factory/pull/93) (2026-12-13).

| Lot | Request | Runs | Success | Error | Cost USD | State |
|---|---|---|---|---|---|---|
| 2.3 | REQ-022 | 35 | 30 | 5 | 8.22 | baseline — run by the orchestrator |
| 2.3b | REQ-023 | 10 | 9 | 1 | 2.47 | role swap — run by the Local-Agent, verified by the orchestrator (verdict 2026-12-13T18:40Z), merged by the Local-Agent (PR #85, 2026-12-13T19:40:20Z); loop 8 runs 1.89 USD, specs gates 2 runs 0.58 USD |
| 2.4 | REQ-024 | 37 | 31 | 6 | 6.11 | role swap — run, verified (sub-agent) and merged by the Local-Agent (PR #93); loop 10 runs 1.37 USD (red 8 runs 1.17, green 1 run 0.04, review 1 run 0.16), specs gates 27 runs 4.73 USD |

W2 running total, lots 2.0a to 2.4 (the section 5 total of 246 runs and 77.68 USD, plus lots 2.3b and 2.4): **293 runs, 267 success, 26 error, 86.26 USD** (86.2573 at full precision; 2.47 + 6.11 added to 77.68 gives the same cents). Recomputed at `d842ec4` with `git show origin/main:.factory/state/runs.jsonl | jq -s '[.[]|select(.target|test("^REQ-0(1[5-9]|2[0-4])"))]|{n:length,ok:(map(select(.status=="success"))|length),usd:(map(.cost_computed)|add)}'`. Lot 2.4's 6 error runs have no recorded reason (see Limits and records); 7 of its 27 specs-gate records (19:24Z–19:25Z) entered main through the content of the union merge `30117c4`, not through a branch commit — see [state-records-provenance-req-024.md](state-records-provenance-req-024.md).

At `807069e`, REQ-023 had two records on main — its two specs-gate verify runs (S-1 and S-2, both success, 0.58 USD), committed with its specs ([03-waves.md](../bootstrap/03-waves.md): specs-gate records are committed with the specs) — and no build runs. Lot 2.3b is merged now (PR #85, 2026-12-13): at `90a3a07` REQ-023 has 10 records — the 8 loop runs (1.89 USD; one error, S-1's token-less first red — the story paused 8 ms later, until 16:30:00Z, the usage-limit pattern) and the 2 specs-gate verify runs (0.58 USD) — and the row above is filled from them. Lot 2.4's request is not numbered on main yet ([03-waves.md](../bootstrap/03-waves.md) writes the later lots' specs when the lot before them is merged); the row carries REQ-024, the number task T-46 uses.

## Limits and records

- `runs.jsonl` records no reason for any `error` run. The 19 error runs split in two groups (checked with the jq commands of the appendix). **11 have no tokens at all** (397 to 546 ms, cost 0): REQ-008/S-3 green ×1, REQ-012/S-3 review ×1, REQ-012/S-7 review_fixed ×2, REQ-015/S-2 review ×1, review_red ×2, diagnose ×1, REQ-019/S-4 to S-6 verify ×3. **8 ran partially** (0.04 to 1.24 USD, 2.7 to 251.9 s): REQ-008/S-3 green, REQ-012/S-3 review, REQ-012/S-7 review_fixed, REQ-015/S-2 review ×2 (the two longest, about 250 s and 1.00 + 1.24 USD), REQ-015/S-5 review_red, REQ-016/S-5 red, REQ-019/S-3 verify. The [W1 review](../bootstrap/reviews/W1.md) section 2.2 attributes usage-limit refusals to the subscription's five-hour window, and [PR #27](https://github.com/tipyaf/factory/pull/27) says its four REQ-019 verify errors "stopped by the usage limit"; for the rest, `runs.jsonl` alone does not say. The step records may carry more (`steps.jsonl`).
- A run record's `at` is the **end** of the run ([claude-code.ts:139](../../packages/kernel/src/engine/claude-code.ts), taken after the awaited `execute`); a run's start is only `at − duration_ms`, an approximation that trusts the CLI's own reported duration. Section 3 measures gaps with that reading.
- Costs are notional: the engine runs on the subscription login and costs are computed from the list prices of `.factory/pricing/2026-12.yaml`.
- Nothing here was verified by re-running the engine; every figure is read from the committed records at `4c0cd67`.

## Appendix: commands

Run from the repository root at `4c0cd67`. The script below is kept in `/tmp` (not committed); recreate it with this heredoc, then run `node /tmp/run-costs-analysis.mjs`. It prints every table of this document (at full precision) plus the sanity checks.

```bash
cat > /tmp/run-costs-analysis.mjs <<'EOF'
// Run-cost and cache analysis for docs/analyses/run-costs.md.
// Reads .factory/state/runs.jsonl and the pricing table .factory/pricing/2026-12.yaml.
// Run from the repo root: node /tmp/run-costs-analysis.mjs
import { readFileSync } from "node:fs";

const runs = readFileSync(".factory/state/runs.jsonl", "utf8")
  .split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));

// Prices, USD per million tokens, parsed from .factory/pricing/2026-12.yaml
// (the table packages/kernel/src/measure/pricing.ts priceRun loads).
const PRICES = {};
for (const line of readFileSync(".factory/pricing/2026-12.yaml", "utf8").split("\n")) {
  const m = /^  ([\w-]+): \{ (.+) \}$/.exec(line);
  if (!m) continue;
  PRICES[m[1]] = Object.fromEntries(m[2].split(",").map((pair) => {
    const [k, v] = pair.split(":").map((s) => s.trim());
    return [k, Number(v)];
  }));
}
if (!PRICES["claude-opus-5-5"] || !PRICES["claude-sonnet-5-5"]) throw new Error("pricing parse failed");
const CATS = ["input", "cache_write_5m", "cache_write_1h", "cache_read", "output"];

function price(models, tokensByCat) {
  let usd = 0;
  for (const [model, tokens] of Object.entries(models)) {
    const p = PRICES[model];
    if (!p) throw new Error(`no price for ${model}`);
    for (const cat of CATS) usd += tokens[cat] * p[cat];
  }
  return usd / 1e6;
}

// Sanity: recomputed cost vs cost_computed.
let maxDiff = 0;
for (const r of runs) {
  const rec = price(r.models, r.tokens);
  maxDiff = Math.max(maxDiff, Math.abs(rec - (r.cost_computed ?? 0)));
}
console.log(`# runs: ${runs.length}; max |recomputed - cost_computed|: ${maxDiff.toFixed(6)}`);

const runsWithModels = runs.filter((r) => Object.keys(r.models).length > 0);
console.log(`# runs with no model entry (no tokens): ${runs.length - runsWithModels.length}`);
const multiModel = runs.filter((r) => Object.keys(r.models).length > 1);
console.log(`# runs with more than one model: ${multiModel.length}`);

// Percentile: linear interpolation (numpy default). Median = percentile 50.
function pct(values, q) {
  if (values.length === 0) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
const fmt = (x, d = 4) => Number.isFinite(x) ? x.toFixed(d) : "n/a";

function group(keyFn) {
  const map = new Map();
  for (const r of runs) {
    const k = keyFn(r);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return map;
}

function table(title, groups) {
  console.log(`\n## ${title}`);
  for (const [k, rs] of groups) {
    const cost = rs.reduce((a, r) => a + (r.cost_computed ?? 0), 0);
    const durs = rs.map((r) => r.duration_ms);
    const ok = rs.filter((r) => r.status === "success").length;
    console.log([k, `runs=${rs.length}`, `ok=${ok}`, `err=${rs.length - ok}`,
      `cost=${fmt(cost)}`, `dur_med=${fmt(pct(durs, 0.5) / 1000, 1)}s`,
      `dur_p90=${fmt(pct(durs, 0.9) / 1000, 1)}s`, `dur_max=${fmt(Math.max(...durs) / 1000, 1)}s`].join("\t"));
  }
}

table("Cost by request (REQ-xxx)", group((r) => r.target.split("/")[0]));
table("Cost by step", group((r) => r.step));
table("Cost by agent", group((r) => r.agent));
table("Cost by model", group((r) => Object.keys(r.models).join(",") || "(none)"));

// Token category cost: overall and per step.
function catCost(rs) {
  const out = Object.fromEntries(CATS.map((c) => [c, 0]));
  for (const r of rs) {
    for (const [model, tokens] of Object.entries(r.models)) {
      const p = PRICES[model];
      for (const c of CATS) out[c] += tokens[c] * p[c] / 1e6;
    }
  }
  return out;
}
function catTable(title, rs) {
  const c = catCost(rs);
  const total = CATS.reduce((a, k) => a + c[k], 0);
  console.log(`\n## ${title}\ttotal=${fmt(total)}\t` + CATS.map((k) => `${k}: ${fmt(c[k])} USD (${fmt(100 * c[k] / total, 1)} %)`).join("\t"));
}
catTable("Token category cost, overall", runs);
for (const [step, rs] of group((r) => r.step)) catTable(`Token category cost, step ${step}`, rs);

// Counterfactual: cache_write_1h tokens priced at cache_write_5m.
function cfCost(r) {
  let usd = 0;
  for (const [model, tokens] of Object.entries(r.models)) {
    const p = PRICES[model];
    usd += (tokens.input * p.input + tokens.cache_write_5m * p.cache_write_5m
      + tokens.cache_write_1h * p.cache_write_5m + tokens.cache_read * p.cache_read
      + tokens.output * p.output);
  }
  return usd / 1e6;
}
function cfTable(title, rs) {
  const actual = rs.reduce((a, r) => a + (r.cost_computed ?? 0), 0);
  const cf = rs.reduce((a, r) => a + cfCost(r), 0);
  console.log(`${title}\tactual=${fmt(actual)}\t5m=${fmt(cf)}\tsaving=${fmt(actual - cf)}\t(${fmt(100 * (actual - cf) / actual, 1)} %)`);
}
console.log("\n## 5-minute cache counterfactual");
cfTable("overall", runs);
for (const [step, rs] of group((r) => r.step)) cfTable(`step ${step}`, rs);

// Cache reuse: consecutive runs of the same story, gap between previous end and next start.
// `at` is the END of the run (packages/kernel/src/engine/claude-code.ts:139, taken after the
// awaited execute of line 138; state/runs.ts:27 and measure/record.ts:82 pass it through).
// So: previous end = prev.at; next start = next.at - next.duration_ms.
const gaps = [];
for (const [target, rs] of group((r) => r.target)) {
  const s = [...rs].sort((a, b) => a.at.localeCompare(b.at));
  for (let i = 1; i < s.length; i++) {
    const prevEnd = new Date(s[i - 1].at).getTime();
    const nextStart = new Date(s[i].at).getTime() - s[i].duration_ms;
    gaps.push({ target, gap_ms: nextStart - prevEnd });
  }
}
const under5 = gaps.filter((g) => g.gap_ms < 300000);
console.log(`\n## Cache reuse across runs of the same story`);
console.log(`consecutive run pairs: ${gaps.length}`);
console.log(`pairs starting < 5 min after the previous run ended: ${under5.length} (${fmt(100 * under5.length / gaps.length, 1)} %)`);
console.log(`gap min/median/max (s): ${fmt(Math.min(...gaps.map((g) => g.gap_ms)) / 1000, 1)} / ${fmt(pct(gaps.map((g) => g.gap_ms), 0.5) / 1000, 1)} / ${fmt(Math.max(...gaps.map((g) => g.gap_ms)) / 1000, 1)}`);
const under1 = gaps.filter((g) => g.gap_ms < 60000);
console.log(`pairs < 1 min: ${under1.length}; pairs < 5 min: ${under5.length}`);

// REQ-018 / REQ-019 per story.
console.log("\n## REQ-018 and REQ-019, per story (red = build, verify = specs gate)");
for (const req of ["REQ-018", "REQ-019"]) {
  for (const [story, rs] of group((r) => r.target).entries()) {
    if (!story.startsWith(`${req}/`)) continue;
    const red = rs.filter((r) => r.step === "red");
    const ver = rs.filter((r) => r.step === "verify");
    const c = (x) => fmt(x.reduce((a, r) => a + (r.cost_computed ?? 0), 0));
    console.log(`${story}\tred runs=${red.length} cost=${c(red)}\tverify runs=${ver.length} cost=${c(ver)}`);
  }
  const all = runs.filter((r) => r.target.startsWith(`${req}/`));
  console.log(`${req} total: runs=${all.length} cost=${fmt(all.reduce((a, r) => a + (r.cost_computed ?? 0), 0))}`);
}
EOF
node /tmp/run-costs-analysis.mjs
```

The reuse figures of section 3 (all 235 pairs well ordered; 191 under 5 min; 179 under 1 min; min/median/max 0.6 / 13.6 / 237 355.6 s). `at` is the end of the run (claude-code.ts:139), so previous end = `prev.at` and next start = `next.at − next.duration_ms`:

```bash
node -e '
const fs = require("fs");
const runs = fs.readFileSync(".factory/state/runs.jsonl","utf8").split("\n").filter(Boolean).map(JSON.parse);
const byTarget = new Map();
for (const r of runs) { if (!byTarget.has(r.target)) byTarget.set(r.target, []); byTarget.get(r.target).push(r); }
const gaps = [];
for (const [target, rs] of byTarget) {
  const s = [...rs].sort((a, b) => a.at.localeCompare(b.at));
  for (let i = 1; i < s.length; i++) {
    const gap = new Date(s[i].at).getTime() - s[i].duration_ms - new Date(s[i-1].at).getTime();
    gaps.push({ target, from: s[i-1].step, to: s[i].step, gap_ms: gap });
  }
}
const neg = gaps.filter(g => g.gap_ms < 0);
const pos = gaps.filter(g => g.gap_ms >= 0);
console.log("pairs:", gaps.length, "| negative:", neg.length, "| non-negative:", pos.length);
const under5 = pos.filter(g => g.gap_ms < 300000);
const under1 = pos.filter(g => g.gap_ms < 60000);
const sorted = pos.map(g=>g.gap_ms).sort((a,b)=>a-b);
const mid = (sorted.length-1)/2, lo = Math.floor(mid), hi = Math.ceil(mid);
const med = sorted[lo] + (sorted[hi]-sorted[lo])*(mid-lo);
console.log("under 5 min:", under5.length, "(" + (100*under5.length/pos.length).toFixed(1) + " %)");
console.log("under 1 min:", under1.length, "(" + (100*under1.length/pos.length).toFixed(1) + " %)");
console.log("median gap (s):", (med/1000).toFixed(1), "| max (s):", (Math.max(...pos.map(g=>g.gap_ms))/1000).toFixed(1));
'
```

The error runs (token count, target, step, agent, cost, duration) and the estimate texts:

```bash
jq -r 'select(.status=="error") | [(.models|length), .target, .step, .agent, .cost_computed, .duration_ms] | @tsv' .factory/state/runs.jsonl | sort
jq -r 'select(.models | length == 0) | [.target, .step, .agent, .status, .duration_ms] | @tsv' .factory/state/runs.jsonl
grep -n "Estimate" .factory/requests/REQ-018/request.md
grep -n "Cost" .factory/requests/REQ-019/request.md
```

The tables of sections 5 to 7, from the records of `807069e` on main, at full precision. Same reading as [cache-ttl-trial.md](cache-ttl-trial.md)'s appendix: the records come from main, never from a working tree. The script is kept in `/tmp` (not committed); recreate it with this heredoc, then run `node /tmp/run-costs-w2.mjs`.

```bash
git fetch origin -q
git show origin/main:.factory/state/runs.jsonl > /tmp/runs-main.jsonl
cat > /tmp/run-costs-w2.mjs <<'EOF'
// W2 per-lot totals, REQ-022 detail and the role-swap baseline for docs/analyses/run-costs.md (T-46).
// Reads /tmp/runs-main.jsonl (= git show origin/main:.factory/state/runs.jsonl). Costs are cost_computed.
import { readFileSync } from "node:fs";
const runs = readFileSync("/tmp/runs-main.jsonl", "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
const req = (r) => r.target.split("/")[0];
const usd = (rs) => rs.reduce((a, r) => a + (r.cost_computed ?? 0), 0);
const row = (rs) => `runs=${rs.length} ok=${rs.filter((r) => r.status === "success").length} err=${rs.filter((r) => r.status !== "success").length} usd=${usd(rs).toFixed(4)}`;

console.log("## Section 5: W2 per-lot totals (lots 2.0a to 2.3)");
const lots = [["2.0a", "REQ-015"], ["2.0b", "REQ-016"], ["2.0c", "REQ-017"], ["2.0d", "REQ-018"],
  ["2.0e", "REQ-019"], ["2.1", "REQ-020"], ["2.2", "REQ-021"], ["2.3", "REQ-022"]];
const w2 = runs.filter((r) => lots.some(([, q]) => q === req(r)));
for (const [lot, q] of lots) console.log(`${lot}\t${q}\t${row(runs.filter((r) => req(r) === q))}`);
console.log(`TOTAL\t${row(w2)}`);

console.log("\n## Section 6: REQ-022 (lot 2.3)");
const r22 = runs.filter((r) => req(r) === "REQ-022");
console.log(`verify (specs gate)\t${row(r22.filter((r) => r.step === "verify"))}`);
console.log(`loop\t${row(r22.filter((r) => r.step !== "verify"))}`);
console.log(`total\t${row(r22)}`);
for (const story of [...new Set(r22.map((r) => r.target))].sort()) {
  const rs = r22.filter((r) => r.target === story);
  console.log(`${story}\tloop ${row(rs.filter((r) => r.step !== "verify"))}\tverify ${row(rs.filter((r) => r.step === "verify"))}`);
}
for (const step of ["red", "green", "review", "review_red", "review_fixed", "verify", "arbitrate", "diagnose"]) {
  const rs = r22.filter((r) => r.step === step);
  if (rs.length) console.log(`${step}\t${row(rs)}`);
}

console.log("\n## Section 7: role-swap baseline");
console.log(`lot 2.3 (REQ-022, orchestrator)\t${row(r22)}`);
EOF
node /tmp/run-costs-w2.mjs
```

The lot 2.3b row of section 7, from the records at `90a3a07` on main (a later task, T-52), at full precision — the same reading, the records come from main, never from a working tree:

```bash
git show 90a3a07:.factory/state/runs.jsonl | jq -s '[.[] | select(.target | startswith("REQ-023"))] | {runs: length, success: (map(select(.status == "success")) | length), error: (map(select(.status != "success")) | length), usd: ((map(.cost_computed) | add) * 10000 | round / 10000), loop_runs: (map(select(.step != "verify")) | length), loop_usd: ((map(select(.step != "verify")) | map(.cost_computed) | add) * 10000 | round / 10000), gate_runs: (map(select(.step == "verify")) | length), gate_usd: ((map(select(.step == "verify")) | map(.cost_computed) | add) * 10000 | round / 10000)}'
```

It prints `runs: 10, success: 9, error: 1, usd: 2.4726, loop_runs: 8, loop_usd: 1.8922, gate_runs: 2, gate_usd: 0.5804`; the per-step and per-story detail of the lot is in [w2-plan-vs-actual.md](w2-plan-vs-actual.md)'s lot 2.3b section (appendix commands there).