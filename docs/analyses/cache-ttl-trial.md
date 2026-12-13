# Cache TTL trial: method and baseline

- Data as of `787a4e5` (`origin/main`, 2026-12-13): 399 agent-run records in `.factory/state/runs.jsonl`, read from main with `git show origin/main:.factory/state/runs.jsonl` — never from a working tree, where lot 2.3 is running and writes its records. Prices: `.factory/pricing/2026-12.yaml`, the table [pricing.ts](../../packages/kernel/src/measure/pricing.ts) loads (USD per million tokens); the price reading and the cost method are the ones of [run-costs.md](run-costs.md), which this baseline extends to lots 2.1 and 2.2. Costs are `cost_computed` (notional, subscription login at list prices). USD figures are rounded to cents in the tables; a column sum can differ from its total by 0.01 USD.
- Context: the trial of [03-waves.md](../bootstrap/03-waves.md), W2 section, "Trials" paragraph (line 91): once REQ-021/S-3 landed, the test author, the developer and the verifier run with `cache_ttl: 5m` on lots 2.3 and 2.4; the reviewer stays at the 1-hour TTL (its effort trial runs then). This document fixes the method and the baseline. The REQ-022 rows were marked "pending lot 2.3 merge"; task T-37b filled them after the lot 2.3 merge (section 4); task T-54 filled the REQ-023 rows after the lot 2.3b merge (section 5).

## 1. The trial, the lever and the lots it compares with

The lot→request mapping, from the lot tables of [03-waves.md](../bootstrap/03-waves.md) (W2 section):

| Lot | Request | Stories |
|---|---|---|
| 2.0a | REQ-015 Kernel fixes from W1, the story loop | 6 |
| 2.0b | REQ-016 Kernel fixes from W1, review, specs and records | 6 |
| 2.0c | REQ-017 Owning the W1 hotfix behaviours (all `kind: tests`) | 4 |
| 2.0d | REQ-018 Mutation debt, the W1 review's order (all `kind: tests`) | 7 |
| 2.0e | REQ-019 Mutation debt, the rest and the equivalent mutants (all `kind: tests`) | 6 |
| 2.1 | REQ-020 Kernel follow-ups from lot 2.0, checks, records and the level count | 6 |
| 2.2 | REQ-021 Agent inputs, prompt text in playbook files and the prompt cache | 3 |
| 2.3 | REQ-022 Request run, stories in order, request checks and the pull request | 4 |

The baseline of this document is lots 2.0a–2.2 (REQ-015 to REQ-021): every lot merged before lot 2.3, hence the cache behaviour before the trial. (The "Trials" paragraph of 03-waves.md names "lots 2.0a to 2.0e" as the per-run comparison; task T-37 sets the baseline as lots 2.0a–2.2, which adds lots 2.1 and 2.2 — merged after run-costs.md's snapshot and before the trial. The tables below cover the superset; the 2.0a–2.0e comparison is the rows REQ-015 to REQ-019.)

The lever the trial pulls, per [REQ-021's request](../../.factory/requests/REQ-021/request.md) (story S-3) and the kernel:

- An agent's entry under `agents:` of `.factory/project.yaml` may set `cache_ttl: 5m` or `cache_ttl: 1h`; `readAgentSettings` reads it as `cacheTtl` and rejects any other value with `AGENT_CACHE_TTL_INVALID` ([config.ts:184](../../packages/kernel/src/story/config.ts)); `resolveAgentSettings` passes it on.
- `buildInvocation` puts `FORCE_PROMPT_CACHING_5M=1` (for `5m`) or `ENABLE_PROMPT_CACHING_1H=1` (for `1h`) into the agent's environment ([claude-code.ts:35](../../packages/kernel/src/engine/claude-code.ts), [claude-code.ts:85](../../packages/kernel/src/engine/claude-code.ts)). What the CLI does with those variables — precedence, defaults, version floor — is in [claude-cli-cache-ttl.md](claude-cli-cache-ttl.md).
- At `787a4e5` no agent entry sets `cache_ttl`: the trial has not started; it starts with the first run of lot 2.3. The reviewer stays at 1 h for the whole trial (03-waves.md line 91: "not the reviewer, whose trial runs then"), which makes its runs a control inside the trial.

## 2. Method

Per run — the run records already carry every field; the trial adds no instrumentation:

- From each record of `.factory/state/runs.jsonl`: `tokens.cache_write_5m`, `tokens.cache_write_1h` and `tokens.cache_read` per model entry (the trial runs use the two models of the baseline, `claude-opus-5-5` and `claude-sonnet-5-5`), plus `status`, `step`, `agent`, `target` and `cost_computed`.
- USD at the list prices of `.factory/pricing/2026-12.yaml`: `claude-opus-5-5` — cache write 5 m 5, cache write 1 h 8, cache read 0.2, output 20, input 4; `claude-sonnet-5-5` — 2.5, 4, 0.1, 10, 2 (the figures of [run-costs.md](run-costs.md), header). The reading is validated as there: recomputing every run from its tokens and the price table matches `cost_computed` within 1e-6 USD (max difference over the 399 records at `787a4e5`).
- The per-run signal is which cache-write bucket the run's writes landed in: a `cache_ttl: 5m` run the CLI honours writes `cache_write_5m > 0` and `cache_write_1h = 0`; the baseline's runs did the opposite (§3.1). Whether the TTL reaches the CLI is part of what the trial measures.

Per step kind:

- Aggregate the trial's runs by `step` — the same kinds as the baseline table (§3.3): red, green, review, review_red, review_fixed, verify, arbitrate, diagnose — into the same columns, so every trial row compares with its baseline row; and by request (REQ-022, then lot 2.4's request when it is numbered).
- The reviewer's runs (1 h, unchanged) are the within-trial control; the verifier's specs-gate runs count too, since the verifier is one of the three trial agents.

What the comparison can show, and its limit ([run-costs.md](run-costs.md), section 3):

- The 5-minute counterfactual on the W1 + lot 2.0 data was an upper bound: 19.46 USD of 96.59 (20.2 %), assuming no extra cache misses. A 5-minute entry expires after 5 minutes; a run whose previous run of the story ended more than 5 minutes before it starts cannot read the cache and writes again — possibly at the 1-hour price anyway. On that dataset 81.3 % of the 235 consecutive run pairs within stories start under 5 minutes after the previous run ended (median gap 13.6 s); the 44 pairs over 5 minutes carry the long tail. The trial measures what actually happens; the baseline fixes what "no change" looks like.
- The price gap per cache-write token is −37.5 % in both models (opus 8 → 5, sonnet 4 → 2.5 USD per million tokens); cache reads are priced the same in both buckets (0.2 / 0.1), so the trial moves the write cost and the read hit rate, not the read price.

## 3. Baseline: lots 2.0a–2.2 ran at the default 1-hour TTL

### 3.1 What the records confirm

The baseline is the default subscription behaviour — 1-hour TTL, nothing set per agent:

- `cache_write_5m` is 0 on all 399 records of main: no run in any lot ever wrote to the 5-minute cache (0 runs with `cache_write_5m > 0`). run-costs.md's claim on its 314 records still holds.
- In the baseline's 211 runs, every lot wrote at the 1-hour price: `cache_write_1h` tokens per request — REQ-015: 1 545 946; REQ-016: 1 241 089; REQ-017: 263 521; REQ-018: 266 850; REQ-019: 256 651; REQ-020: 1 017 734; REQ-021: 696 874 — and `cache_write_5m` is 0 in every one of them.
- All 203 baseline runs that carry tokens wrote at least one 1-hour cache token (none has `cache_write_1h = 0`). The 8 remaining runs carry no tokens at all — error runs of 0.4 to 0.55 s at cost 0 (REQ-015/S-2 ×4: review, review_red ×2, diagnose; REQ-019/S-4 to S-6 verify ×3; REQ-021/S-3 verify ×1), the usage-limit refusals [run-costs.md](run-costs.md) describes; they write to no cache of either TTL.

### 3.2 Cost per request (baseline)

| Lot | Request | Runs | Success | Error | cache write 1 h | cache write 5 m | cache read | output | input | Total USD |
|---|---|---|---|---|---|---|---|---|---|---|
| 2.0a | REQ-015 | 52 | 45 | 7 | 10.35 | 0.00 | 3.16 | 6.29 | 0.00 | 19.80 |
| 2.0b | REQ-016 | 45 | 44 | 1 | 8.66 | 0.00 | 2.89 | 5.39 | 0.00 | 16.95 |
| 2.0c | REQ-017 | 15 | 15 | 0 | 2.11 | 0.00 | 0.49 | 0.90 | 0.00 | 3.50 |
| 2.0d | REQ-018 | 14 | 14 | 0 | 2.13 | 0.00 | 0.41 | 1.27 | 0.00 | 3.82 |
| 2.0e | REQ-019 | 16 | 12 | 4 | 2.05 | 0.00 | 0.39 | 1.30 | 0.00 | 3.75 |
| 2.1 | REQ-020 | 43 | 42 | 1 | 6.92 | 0.00 | 1.74 | 3.58 | 0.00 | 12.24 |
| 2.2 | REQ-021 | 26 | 25 | 1 | 4.97 | 0.00 | 1.57 | 2.87 | 0.00 | 9.40 |
| **Total, lots 2.0a–2.2** | | **211** | **197** | **14** | **37.19** | **0.00** | **10.65** | **21.60** | **0.01** | **69.46** |
| 2.3 | REQ-022 | 27 | 26 | 1 | 1.29 | 2.34 | 1.27 | 2.47 | 0.00 | 7.36 |

The REQ-022 row is filled from the 27 loop runs of the lot 2.3 merge; the 8 specs-gate verify records stay out (section 4).

### 3.3 Cost per step kind (baseline)

USD and share of the step's cost, the shape of run-costs.md's per-step table:

| Step | Runs | Success | Error | cache write 1 h | cache write 5 m | cache read | output | input | Total USD |
|---|---|---|---|---|---|---|---|---|---|
| red | 46 | 45 | 1 | 9.10 (53.5 %) | 0.00 (0.0 %) | 2.19 (12.9 %) | 5.72 (33.6 %) | 0.00 (0.0 %) | 17.01 |
| green | 24 | 24 | 0 | 3.18 (61.6 %) | 0.00 (0.0 %) | 0.64 (12.3 %) | 1.35 (26.0 %) | 0.00 (0.0 %) | 5.17 |
| review | 26 | 22 | 4 | 8.76 (45.0 %) | 0.00 (0.0 %) | 4.01 (20.6 %) | 6.69 (34.4 %) | 0.00 (0.0 %) | 19.47 |
| review_red | 24 | 21 | 3 | 3.45 (55.6 %) | 0.00 (0.0 %) | 0.89 (14.4 %) | 1.85 (29.9 %) | 0.00 (0.0 %) | 6.20 |
| review_fixed | 20 | 20 | 0 | 1.93 (61.4 %) | 0.00 (0.0 %) | 0.47 (14.9 %) | 0.74 (23.7 %) | 0.00 (0.0 %) | 3.14 |
| verify | 61 | 56 | 5 | 9.23 (58.5 %) | 0.00 (0.0 %) | 1.98 (12.6 %) | 4.57 (28.9 %) | 0.00 (0.0 %) | 15.79 |
| arbitrate | 5 | 5 | 0 | 0.54 (58.1 %) | 0.00 (0.0 %) | 0.15 (15.9 %) | 0.24 (25.9 %) | 0.00 (0.0 %) | 0.92 |
| diagnose | 5 | 4 | 1 | 1.00 (57.1 %) | 0.00 (0.0 %) | 0.31 (17.6 %) | 0.44 (25.3 %) | 0.00 (0.0 %) | 1.75 |
| **Total** | **211** | **197** | **14** | **37.19 (53.6 %)** | **0.00 (0.0 %)** | **10.65 (15.3 %)** | **21.60 (31.1 %)** | **0.01 (0.0 %)** | **69.46** |

### 3.4 Consistency with run-costs.md

- Identical to run-costs.md's by-request table: REQ-015 (52 runs, 19.80 USD), REQ-016 (45, 16.95) and REQ-018 (14, 3.82).
- REQ-017: 15 runs / 3.50 USD here, 13 / 2.96 there. The difference is two REQ-017/S-4 verify runs (2026-12-12 13:30 UTC, both success, 0.54 USD) that landed on main after run-costs.md's as-of commit `4c0cd67`; nothing is recomputed differently.
- REQ-019: 16 / 3.75 here, 10 / 2.17 there. The difference is the six red build runs of lot 2.0e (S-1 to S-6, 2026-12-12 13:25–13:32 UTC, all success, 1.58 USD). run-costs.md section 4 states REQ-019 had no build runs at its as-of commit because lot 2.0e was not merged then; the runs are on main now.
- New since run-costs.md: REQ-020 (43 runs, 12.24 USD) and REQ-021 (26, 9.40) — lots 2.1 and 2.2 merged after `4c0cd67`; run-costs.md covers REQ-006 to REQ-019 only.
- run-costs.md's per-step table covers all 314 of its records (W1 included), so it does not line up row by row with the table above, which covers lots 2.0a–2.2 only; the comparable figures are the per-request ones and the `cache_write_5m = 0` claim, which still holds on all 399 records.
- Cache-write share: 53.6 % of the baseline cost (37.19 of 69.46 USD) — the same order as run-costs.md's 53.7 % (51.90 of 96.59, W1 + lots 2.0a–2.0e) quoted at 03-waves.md line 91, and the W1 review's 54 %.
- The price reading was validated on both datasets: the 314 records of `4c0cd67` recomputed from tokens and the price table reproduce run-costs.md's headline figures (96.59 USD; cache write 1 h 51.90, 53.7 %; cache write 5 m 0.00), and the 399 records of `787a4e5` match `cost_computed` within 1e-6 USD.

## 4. REQ-022 rows: filled from the lot 2.3 merge

Task T-37b filled the rows from the REQ-022 records of `.factory/state/runs.jsonl` on `634ee4b` (the lot 2.3 merge), in the shape of §3.3 (and §3.2 per request). The trial counts the 27 loop runs of the lot — the 8 specs-gate verify records stay out (notes):

| Step | Runs | Success | Error | cache write 1 h | cache write 5 m | cache read | output | input | Total USD | State |
|---|---|---|---|---|---|---|---|---|---|---|
| red | 5 | 5 | 0 | 0.00 (0.0 %) | 0.84 (42.2 %) | 0.33 (16.8 %) | 0.82 (41.0 %) | 0.00 (0.0 %) | 2.00 | filled by T-37b |
| green | 6 | 5 | 1 | 0.00 (0.0 %) | 0.54 (53.1 %) | 0.14 (14.1 %) | 0.34 (32.7 %) | 0.00 (0.0 %) | 1.02 | filled by T-37b |
| review | 4 | 4 | 0 | 1.29 (49.5 %) | 0.00 (0.0 %) | 0.52 (19.8 %) | 0.80 (30.6 %) | 0.00 (0.0 %) | 2.60 | filled by T-37b |
| review_red | 5 | 5 | 0 | 0.00 (0.0 %) | 0.49 (49.4 %) | 0.16 (16.2 %) | 0.34 (34.3 %) | 0.00 (0.0 %) | 0.99 | filled by T-37b |
| review_fixed | 5 | 5 | 0 | 0.00 (0.0 %) | 0.23 (61.7 %) | 0.06 (16.5 %) | 0.08 (21.8 %) | 0.00 (0.0 %) | 0.37 | filled by T-37b |
| verify | 0 | 0 | 0 | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 | no loop verify runs; the 8 specs-gate records stay out |
| arbitrate | 1 | 1 | 0 | 0.00 (0.0 %) | 0.11 (76.4 %) | 0.01 (8.6 %) | 0.02 (14.9 %) | 0.00 (0.0 %) | 0.15 | filled by T-37b |
| diagnose | 1 | 1 | 0 | 0.00 (0.0 %) | 0.12 (51.1 %) | 0.04 (17.0 %) | 0.07 (31.9 %) | 0.00 (0.0 %) | 0.23 | filled by T-37b |

Notes:

- REQ-022 already has 8 verify records on main — the specs gate of the W2 specs PR, not the trial: four error runs (2026-12-12 14:08 UTC, cost 0) and four successful runs (17:44 UTC), 0.86 USD total, all at the default 1-hour TTL (`cache_write_5m` is 0 on them; no `cache_ttl` was set yet). They are not trial data and stay out of the trial rows; the trial counts the build runs of lot 2.3.
- Lot 2.4 joins the trial per 03-waves.md line 91; its request is numbered when lot 2.3 merges. The same method applies; T-37b's scope is the REQ-022 rows.
- The reviewer's rows (1 h, control) fill from the same REQ-022 records: the trial changes the three other agents only.

## 5. REQ-023 rows: filled from the lot 2.3b merge

Task T-54 filled the rows from the REQ-023 records of `.factory/state/runs.jsonl` on `90a3a07` (the lot 2.3b merge, PR #85, 2026-12-13T19:40:20Z), in the shape of §4 (and §3.2 per request). The trial counts the 8 loop runs of the lot — the 2 specs-gate verify records stay out (notes):

| Lot | Request | Runs | Success | Error | cache write 1 h | cache write 5 m | cache read | output | input | Total USD |
|---|---|---|---|---|---|---|---|---|---|---|
| 2.3b | REQ-023 | 8 | 7 | 1 | 0.34 | 0.68 | 0.32 | 0.54 | 0.00 | 1.89 |

| Step | Runs | Success | Error | cache write 1 h | cache write 5 m | cache read | output | input | Total USD | State |
|---|---|---|---|---|---|---|---|---|---|---|
| red | 4 | 3 | 1 | 0.00 (0.0 %) | 0.53 (49.1 %) | 0.17 (16.1 %) | 0.37 (34.8 %) | 0.00 (0.0 %) | 1.07 | filled by T-54 |
| green | 2 | 2 | 0 | 0.00 (0.0 %) | 0.16 (61.4 %) | 0.04 (14.9 %) | 0.06 (23.7 %) | 0.00 (0.0 %) | 0.26 | filled by T-54 |
| review | 2 | 2 | 0 | 0.34 (61.1 %) | 0.00 (0.0 %) | 0.11 (19.3 %) | 0.11 (19.6 %) | 0.00 (0.0 %) | 0.56 | filled by T-54 |
| review_red | 0 | 0 | 0 | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 | no runs of this kind in lot 2.3b |
| review_fixed | 0 | 0 | 0 | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 | no runs of this kind in lot 2.3b |
| verify | 0 | 0 | 0 | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 | no loop verify runs; the 2 specs-gate records stay out |
| arbitrate | 0 | 0 | 0 | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 | no runs of this kind in lot 2.3b |
| diagnose | 0 | 0 | 0 | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 (0.0 %) | 0.00 | no runs of this kind in lot 2.3b |

Notes:

- The 5-minute TTL is visible in the records. By the signal §2 defines, the CLI honoured the 5-minute setting on the trial agents: every loop run that carries tokens from a trial agent (the 3 successful test-author red runs, the 2 developer green runs) wrote only to the 5-minute bucket (`cache_write_5m > 0`, `cache_write_1h = 0`; 168 354 cache-write tokens, all 5 m), and the reviewer — the 1-hour control, unchanged — wrote only to the 1-hour bucket (42 921 tokens, `cache_write_5m = 0`). `.factory/project.yaml` on main sets `cache_ttl: 5m` for the test author, the developer and the verifier (commit `5519f3d`, merged with PR #73); the verifier has no loop verify runs in REQ-023, so its only REQ-023 records are the two specs-gate verifies below.
- The one error run carries no usage at all: `run-20261213T131103402Z-0000` (REQ-023/S-1, red, test-author, 2026-12-13 13:11 UTC) has an empty `models`, every token category 0, `cost_reported` and `cost_computed` 0, duration 484 ms, 1 turn. There is no partial usage in the record to report; it adds 0 USD to the red row.
- REQ-023 has 2 verify records on main — the specs gate of its specs PR, one per story (2026-12-13 12:33 and 12:34 UTC, both success, 0.58 USD total). They ran before `cache_ttl` reached main (`5519f3d` merged at 12:53 UTC with PR #73) and wrote 1-hour tokens only (`cache_write_5m` is 0 on them). They are not trial data and stay out, exactly as §4 keeps the 8 REQ-022 specs-gate records out.
- Cross-checks: the loop figures match PR #85's body (8 runs, 1.89 USD) and the specs-gate figures its body quotes (0.58 USD); the price reading was validated on the 8 loop runs — recomputing every run from its tokens and the price table matches `cost_computed` within 5e-7 USD (max difference).
- The reviewer's rows are the within-trial control, as in §4: the trial changes the three other agents only. The lot 2.3b loop is small (8 runs, two stories), so its shares are a first reading, not a trend; lot 2.4's rows follow the same method when that lot merges (task T-55).

## 6. Limits

- Records-only: nothing here re-runs the engine; costs are notional (the subscription login at list prices, as [run-costs.md](run-costs.md) puts it).
- `runs.jsonl` records no reason for any `error` run; the token-less errors above are read from the records alone (run-costs.md, Limits and records).
- A run record's `at` is the end of the run; gaps and durations follow run-costs.md's reading of it.
- The document measures; it recommends nothing beyond what the numbers show.

## Appendix: commands

Run from the repository root, with `origin/main` fetched. The records are read from main, never from a working tree (lot 2.3 writes its records there):

```bash
git fetch origin -q
git show origin/main:.factory/state/runs.jsonl > /tmp/runs-main.jsonl
```

The script below is kept in `/tmp` (not committed); recreate it with this heredoc, then run `node /tmp/cache-ttl-trial-baseline.mjs`. It prints the tables of sections 3.2 and 3.3, the confirmation checks of 3.1 and the cross-check of 3.4.

```bash
cat > /tmp/cache-ttl-trial-baseline.mjs <<'EOF'
// Cache TTL trial baseline for docs/analyses/cache-ttl-trial.md (T-37).
// Reads /tmp/runs-main.jsonl (= git show origin/main:.factory/state/runs.jsonl)
// and .factory/pricing/2026-12.yaml from the repo root. Run: node /tmp/cache-ttl-trial-baseline.mjs
import { readFileSync } from "node:fs";

const runs = readFileSync("/tmp/runs-main.jsonl", "utf8")
  .split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));

const PRICES = {};
for (const line of readFileSync(".factory/pricing/2026-12.yaml", "utf8").split("\n")) {
  const m = /^  ([\w-]+): \{ (.+) \}$/.exec(line);
  if (!m) continue;
  PRICES[m[1]] = Object.fromEntries(m[2].split(",").map((pair) => {
    const [k, v] = pair.split(":").map((s) => s.trim());
    return [k, Number(v)];
  }));
}
const CATS = ["input", "cache_write_5m", "cache_write_1h", "cache_read", "output"];
const costOf = (rs) => rs.reduce((a, r) => a + (r.cost_computed ?? 0), 0);
const catUSD = (rs) => {
  const out = Object.fromEntries(CATS.map((c) => [c, 0]));
  for (const r of rs) for (const [model, t] of Object.entries(r.models)) {
    const p = PRICES[model];
    for (const c of CATS) out[c] += t[c] * p[c] / 1e6;
  }
  return out;
};
const f2 = (x) => x.toFixed(2);
const f1 = (x) => x.toFixed(1);

// Price-reading validation: recomputed categories vs cost_computed.
let maxDiff = 0;
for (const r of runs) {
  const c = catUSD([r]);
  const rec = CATS.reduce((a, k) => a + c[k], 0);
  maxDiff = Math.max(maxDiff, Math.abs(rec - (r.cost_computed ?? 0)));
}
console.log(`runs: ${runs.length}; max |recomputed - cost_computed|: ${maxDiff.toFixed(6)}`);

const LOT_REQS = [["2.0a", "REQ-015"], ["2.0b", "REQ-016"], ["2.0c", "REQ-017"], ["2.0d", "REQ-018"],
  ["2.0e", "REQ-019"], ["2.1", "REQ-020"], ["2.2", "REQ-021"]];
const base = runs.filter((r) => LOT_REQS.some(([, q]) => q === r.target.split("/")[0]));

console.log("\n## Cost per request (baseline lots 2.0a-2.2)");
for (const [lot, req] of [...LOT_REQS, ["", "TOTAL"]]) {
  const rs = req === "TOTAL" ? base : runs.filter((r) => r.target.split("/")[0] === req);
  const ok = rs.filter((r) => r.status === "success").length;
  const c = catUSD(rs);
  console.log(`${lot}\t${req}\truns=${rs.length}\tok=${ok}\terr=${rs.length - ok}\t` +
    CATS.map((k) => `${k}=${f2(c[k])}`).join("\t") + `\ttotal=${f2(costOf(rs))}`);
}

console.log("\n## Cost per step kind (baseline)");
for (const step of ["red", "green", "review", "review_red", "review_fixed", "verify", "arbitrate", "diagnose"]) {
  const rs = base.filter((r) => r.step === step);
  if (rs.length === 0) continue;
  const ok = rs.filter((r) => r.status === "success").length;
  const c = catUSD(rs);
  const tot = CATS.reduce((a, k) => a + c[k], 0);
  console.log(`${step}\truns=${rs.length}\tok=${ok}\terr=${rs.length - ok}\t` +
    CATS.map((k) => `${k}=${f2(c[k])} (${f1(100 * c[k] / tot)} %)`).join("\t") + `\ttotal=${f2(tot)}`);
}

console.log("\n## TTL confirmation");
console.log(`runs with cache_write_5m > 0 on main: ${runs.filter((r) => Object.values(r.models).some((t) => t.cache_write_5m > 0)).length} / ${runs.length}`);
console.log(`baseline runs with cache_write_5m > 0: ${base.filter((r) => Object.values(r.models).some((t) => t.cache_write_5m > 0)).length} / ${base.length}`);
for (const [lot, req] of LOT_REQS) {
  const rs = runs.filter((r) => r.target.split("/")[0] === req);
  const cw1h = rs.reduce((a, r) => a + Object.values(r.models).reduce((x, t) => x + t.cache_write_1h, 0), 0);
  const cw5m = rs.reduce((a, r) => a + Object.values(r.models).reduce((x, t) => x + t.cache_write_5m, 0), 0);
  console.log(`${lot} ${req}: cache_write_1h tokens=${cw1h}, cache_write_5m tokens=${cw5m}`);
}
const withTok = base.filter((r) => Object.keys(r.models).length > 0);
console.log(`baseline runs with tokens: ${withTok.length}; of those with cache_write_1h = 0: ${withTok.filter((r) => Object.values(r.models).every((t) => t.cache_write_1h === 0)).length}`);
console.log(`baseline runs with no model entry: ${base.length - withTok.length} (all error, cost 0)`);

console.log("\n## Cross-check vs run-costs.md (as of 4c0cd67)");
const expect = { "REQ-015": [52, 45, 7, 19.80], "REQ-016": [45, 44, 1, 16.95], "REQ-017": [13, 13, 0, 2.96],
  "REQ-018": [14, 14, 0, 3.82], "REQ-019": [10, 6, 4, 2.17] };
for (const [req, [n, ok, err, cost]] of Object.entries(expect)) {
  const rs = runs.filter((r) => r.target.split("/")[0] === req);
  const nOk = rs.filter((r) => r.status === "success").length;
  const same = rs.length === n && nOk === ok && rs.length - nOk === err && Math.abs(costOf(rs) - cost) < 0.005;
  console.log(`${req}: now ${rs.length}/${nOk}/${rs.length - nOk}/${f2(costOf(rs))} vs run-costs.md ${n}/${ok}/${err}/${cost.toFixed(2)} -> ${same ? "identical" : "DIFFERS (records landed after 4c0cd67)"}`);
}
EOF
node /tmp/cache-ttl-trial-baseline.mjs
```

The script below fills section 5's tables (task T-54); it reads the same `/tmp/runs-main.jsonl` — for section 5, `origin/main` is `90a3a07`, the lot 2.3b merge — and the same price file, and cross-checks the totals against PR #85's body. It prints the per-request aggregate and the per-step table of section 5, the TTL-visibility counts per agent, the specs-gate and error-run records, and the token totals quoted in the notes.

```bash
cat > /tmp/cache-ttl-trial-req023.mjs <<'EOF'
// Cache TTL trial, REQ-023 rows for docs/analyses/cache-ttl-trial.md (T-54).
// Reads /tmp/runs-main.jsonl (= git show origin/main:.factory/state/runs.jsonl,
// at 90a3a07) and .factory/pricing/2026-12.yaml from the repository root.
// Run: node /tmp/cache-ttl-trial-req023.mjs
import { readFileSync } from "node:fs";

const runs = readFileSync("/tmp/runs-main.jsonl", "utf8")
  .split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));

const PRICES = {};
for (const line of readFileSync(".factory/pricing/2026-12.yaml", "utf8").split("\n")) {
  const m = /^  ([\w-]+): \{ (.+) \}$/.exec(line);
  if (!m) continue;
  PRICES[m[1]] = Object.fromEntries(m[2].split(",").map((pair) => {
    const [k, v] = pair.split(":").map((s) => s.trim());
    return [k, Number(v)];
  }));
}
const CATS = ["input", "cache_write_5m", "cache_write_1h", "cache_read", "output"];
const catUSD = (rs) => {
  const out = Object.fromEntries(CATS.map((c) => [c, 0]));
  for (const r of rs) for (const [model, t] of Object.entries(r.models)) {
    const p = PRICES[model];
    for (const c of CATS) out[c] += t[c] * p[c] / 1e6;
  }
  return out;
};
const tok = (rs, cat) =>
  rs.reduce((a, r) => a + Object.values(r.models).reduce((x, t) => x + t[cat], 0), 0);
const costOf = (rs) => rs.reduce((a, r) => a + (r.cost_computed ?? 0), 0);
const f2 = (x) => x.toFixed(2);
const f1 = (x) => x.toFixed(1);

const q023 = runs.filter((r) => r.target.split("/")[0] === "REQ-023");
const specs = q023.filter((r) => r.step === "verify");
const loop = q023.filter((r) => r.step !== "verify");
console.log(`REQ-023 records on main: ${q023.length} = ${specs.length} specs-gate verify + ${loop.length} loop runs`);

// Price-reading validation on the loop runs: recomputed categories vs cost_computed.
let maxDiff = 0;
for (const r of loop) {
  const c = catUSD([r]);
  maxDiff = Math.max(maxDiff, Math.abs(CATS.reduce((a, k) => a + c[k], 0) - (r.cost_computed ?? 0)));
}
console.log(`max |recomputed - cost_computed| over the ${loop.length} loop runs: ${maxDiff.toExponential(2)}`);

// Per-run dump (target, step, agent, attempt, status, cost).
console.log("\n## The 10 REQ-023 records");
for (const r of q023) {
  console.log(`${r.at}  ${r.target}  ${r.step}  ${r.agent}  attempt=${r.attempt}  ${r.status}  cost=${r.cost_computed}  models=${Object.keys(r.models).join(",") || "(none)"}`);
}

// Per-request aggregate (the shape of section 3.2), loop runs only.
{
  const ok = loop.filter((r) => r.status === "success").length;
  const c = catUSD(loop);
  const t = CATS.reduce((a, k) => a + c[k], 0);
  console.log("\n## REQ-023 loop aggregate");
  console.log(`runs=${loop.length} ok=${ok} err=${loop.length - ok} ` +
    CATS.map((k) => `${k}=${f2(c[k])}`).join(" ") + ` total=${f2(costOf(loop))} (category sum ${f2(t)})`);
}

// Per step kind (the shape of sections 3.3 and 4), loop runs only.
console.log("\n## REQ-023 cost per step kind (loop runs)");
for (const step of ["red", "green", "review", "review_red", "review_fixed", "verify", "arbitrate", "diagnose"]) {
  const rs = loop.filter((r) => r.step === step);
  if (rs.length === 0) { console.log(`${step}\truns=0`); continue; }
  const ok = rs.filter((r) => r.status === "success").length;
  const c = catUSD(rs);
  const t = CATS.reduce((a, k) => a + c[k], 0);
  console.log(`${step}\truns=${rs.length}\tok=${ok}\terr=${rs.length - ok}\t` +
    CATS.map((k) => `${k}=${f2(c[k])} (${f1(100 * c[k] / t)} %)`).join("\t") + `\ttotal=${f2(t)}`);
}

// TTL visibility per agent on the loop runs.
console.log("\n## TTL visibility (loop runs)");
for (const agent of ["test-author", "developer", "reviewer"]) {
  const rs = loop.filter((r) => r.agent === agent);
  const withTok = rs.filter((r) => Object.keys(r.models).length > 0);
  const w5 = withTok.filter((r) => tok([r], "cache_write_5m") > 0).length;
  const w1 = withTok.filter((r) => tok([r], "cache_write_1h") > 0).length;
  console.log(`${agent}: ${rs.length} runs (${withTok.length} with tokens): cache_write_5m > 0 on ${w5}, cache_write_1h > 0 on ${w1}`);
}

// Specs-gate records: TTL and cost (they stay out of the trial rows).
console.log("\n## Specs-gate verify records (stay out)");
for (const r of specs) {
  console.log(`${r.at}  ${r.target}  cost=${r.cost_computed}  cache_write_5m=${tok([r], "cache_write_5m")}  cache_write_1h=${tok([r], "cache_write_1h")}`);
}
console.log(`specs-gate total: ${specs.length} runs, ${f2(costOf(specs))} USD`);

// Token totals for the notes.
console.log("\n## Token totals");
console.log(`loop: cache_write_5m=${tok(loop, "cache_write_5m")}, cache_write_1h=${tok(loop, "cache_write_1h")}, cache_read=${tok(loop, "cache_read")}`);
console.log(`specs-gate: cache_write_5m=${tok(specs, "cache_write_5m")}, cache_write_1h=${tok(specs, "cache_write_1h")}, cache_read=${tok(specs, "cache_read")}`);

// The error run's record, in full usage fields.
console.log("\n## Error run(s)");
for (const r of loop.filter((r) => r.status !== "success")) {
  console.log(`${r.run_id}: ${r.at} ${r.target} ${r.step} ${r.agent} attempt=${r.attempt} engine=${r.engine} ${r.engine_version} duration_ms=${r.duration_ms} turns=${r.turns} models=${JSON.stringify(r.models)} tokens=${JSON.stringify(r.tokens)} cost_reported=${r.cost_reported} cost_computed=${r.cost_computed} status=${r.status}`);
}

// Cross-check against PR #85's body figures (loop 1.89 USD / 8 runs, specs gates 0.58 USD).
console.log("\n## Cross-check vs PR #85 body");
const loopOk = Math.abs(costOf(loop) - 1.89) < 0.005 && loop.length === 8;
const specsOk = Math.abs(costOf(specs) - 0.58) < 0.005 && specs.length === 2;
console.log(`loop: ${loop.length} runs / ${f2(costOf(loop))} USD vs PR #85 "8 runs / 1.89 USD" -> ${loopOk ? "matches" : "DIFFERS"}`);
console.log(`specs-gate: ${specs.length} runs / ${f2(costOf(specs))} USD vs PR #85 "0.58 USD" -> ${specsOk ? "matches" : "DIFFERS"}`);
console.log(`combined: ${f2(costOf(q023))} USD`);
EOF
node /tmp/cache-ttl-trial-req023.mjs
```