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

## Lot 2.3 — REQ-022 (PR #73, merged)

Added by a later task (T-43); the actuals below are read at `634ee4b`, the merge of PR [#73](https://github.com/tipyaf/factory/pull/73) (2026-12-13), with the same method as lot 2.1: `runs.jsonl` for run counts and costs, `steps.jsonl` for step records, `overrides.jsonl`, `corrections.jsonl` and `gates.jsonl` for the correction counts, filtered on target `REQ-022*`.

**Plan**, [03-waves.md](../bootstrap/03-waves.md) line 79 (at `634ee4b`): **4 stories**, estimate **"9.6 + 1.1"** USD — 9.6 USD of build, 1.1 USD of specs gates. The estimate basis is line 89 of the same file: a code story costs 2.40 to 3.30 USD (4 × 2.40 = 9.6), a specs gate about 0.28 USD (4 × 0.28 ≈ 1.1); the request under its 40 USD cap. The lot's own PR (#73) quotes the same estimate ("Plan estimate: 9.6 + 1.1 USD"). This is the last lot built story by story by hand; from lot 2.4, `fx request run` builds each lot (line 93).

| Metric | Plan (line 79) | Actual (records at `634ee4b`) | Difference |
|---|---|---|---|
| Stories | 4 | 4 landed (`landed` step records, S-1 to S-4) | 0 |
| Build USD | 9.60 | 7.36 (27 loop runs) | −2.24 (−23.3 %) |
| Gates USD | 1.10 | 0.86 (8 specs-gate verify runs) | −0.24 (−21.9 %) |
| Total USD | 10.70 | 8.22 (35 runs, 8.87 M tokens) | −2.48 (−23.2 %) |

### Runs per step (actual)

| Step | Runs | Success | Error | USD |
|---|---|---|---|---|
| red | 5 | 5 | 0 | 2.00 |
| green | 6 | 5 | 1 | 1.02 |
| review | 4 | 4 | 0 | 2.60 |
| review_red (fix round tests) | 5 | 5 | 0 | 0.99 |
| review_fixed (fix round code) | 5 | 5 | 0 | 0.37 |
| verify (specs gate) | 8 | 4 | 4 | 0.86 |
| arbitrate (dispute ruling) | 1 | 1 | 0 | 0.15 |
| diagnose (verifier) | 1 | 1 | 0 | 0.23 |
| **Total** | **35** | **30** | **5** | **8.22** |

The 4 verify errors are the specs gate's first pass of 2026-12-12 14:08Z (`VERDICT_INVALID`, "the verifier wrote no verdict", 0 USD each; the same error as lot 2.2's S-3, PR #65 W2 findings 8); the four reruns passed (17:44 to 17:45Z), and the gates were committed with the specs in PR #42 (PR #73). The green error is S-1's run refused by the usage limit (0.09 USD, paused at 00:07Z until 03:40Z; resumed by the orchestrator at 11:38Z, PR #73).

### USD per token category (actual)

| Category | Loop | Specs gate | All |
|---|---|---|---|
| input | 0.00 | 0.00 | 0.00 |
| cache write 5 m | 2.34 | 0.00 | 2.34 |
| cache write 1 h | 1.29 | 0.51 | 1.80 |
| cache read | 1.27 | 0.10 | 1.37 |
| output | 2.47 | 0.25 | 2.72 |
| **Total** | **7.36** | **0.86** | **8.22** |

This is the first lot whose runs write to the 5-minute cache: the test author, the developer and the verifier ran at `cache_ttl: 5m` and the reviewer at 1 h (PR #73's cache TTL trial; `.factory/project.yaml`). All 621,824 tokens of the 5-minute writes are the loop's, from those three agents; the reviewer wrote 160,794 to the 1-hour cache and none to the 5-minute one. Cache writes at the 1-hour price are 1.80 of the 8.22 USD, 21.9 % of the lot (loop 49.2 % of its 7.36 across both cache writes, specs gate 59.4 %); the 5-minute writes add 2.34 USD, 31.8 % of the loop. At the 1-hour price those 5-minute writes would have cost 1.40 USD more (16.0 % of the loop's 7.36 + 1.40) — the upper bound PR #73 states; the per-run comparison is [cache-ttl-trial.md](cache-ttl-trial.md).

### Per story (actual)

| Story | Runs | Loop runs / USD | Specs-gate runs / USD | All USD |
|---|---|---|---|---|
| REQ-022/S-1 | 9 | 7 / 1.99 | 2 / 0.20 | 2.18 |
| REQ-022/S-2 | 10 | 8 / 2.14 | 2 / 0.27 | 2.41 |
| REQ-022/S-3 | 8 | 6 / 1.40 | 2 / 0.19 | 1.60 |
| REQ-022/S-4 | 8 | 6 / 1.83 | 2 / 0.20 | 2.03 |
| **Total** | **35** | **27 / 7.36** | **8 / 0.86** | **8.22** |

### Corrections, retries and pauses (actual, from the records)

| Item | Count | Records |
|---|---|---|
| Retries (runs with `attempt` > 1) | 4 | S-1 red (attempt 2, 0.45 USD, after a `red_refused`, `RED_TYPECHECK`), S-2 review_fixed (attempt 2, 0.09), S-3 review_red (attempt 2, 0.16), S-4 review_red (attempt 2, 0.26); all four succeeded |
| Discards | 2 | S-1 (factory-opened `dispute` over the `as Order` cast in a test helper, then `discard`, then a `ruling`, verdict `accepted`, the test fixed in `1869e65` per PR #73); S-2 (`defect` stuck on `GREEN_CHECK_FAILED review proofs fails`, then `discard` after the override below) |
| Overrides | 1 | REQ-022/S-2, stage `build`, cause `test` (11:52:47Z, the reviewer's proof failed on correct code, a fail result overridden; the fix round rerun and landed, recorded with `attempt` 1) |
| Hand corrections | 1 | REQ-022/S-2 (12:21:53Z, the first record of `corrections.jsonl`): the reviewer's proof narrowed to the finding (exit 2 or "already exists" fails); the override record (11:52:47Z) precedes the correction record, written after the story landed |
| Amendments | 0 | none (`fx spec amend` not used in the lot) |
| Paused steps | 1 | REQ-022/S-1, at its green (usage limit), `until` 2026-12-13T03:40Z; resumed by the orchestrator at 11:38Z (PR #73) |
| Error runs | 5 | the 4 specs-gate first-pass verify runs (0 USD each, `VERDICT_INVALID`, the reruns passed); S-1 green (0.09 USD, cut by the usage limit) |

## Lot 2.3b — REQ-023 (PR #85, merged)

Added by a later task (T-52); the actuals below are read at `90a3a07`, the merge of PR [#85](https://github.com/tipyaf/factory/pull/85) (2026-12-13), with the same method as the lot 2.3 section: `runs.jsonl` for run counts and costs, `steps.jsonl` for step records, `corrections.jsonl` and `gates.jsonl` for the correction counts (the lot has no overrides and no amendments), filtered on target `REQ-023*`. The lot was built story by story by hand like lots 2.1 to 2.3 — the last one, lot 2.4 is the first `fx request run` lot ([03-waves.md](../bootstrap/03-waves.md) line 94) — and it is the role-swap trial's first lot: the Local-Agent executed it, the orchestrator verified and merged ([run-costs.md](run-costs.md) section 7).

**Plan**, [03-waves.md](../bootstrap/03-waves.md) line 80 (at `90a3a07`): **2 stories**, estimate **"4.8 + 0.6"** USD — 4.8 USD of build, 0.6 USD of specs gates. The estimate basis is the same file's Estimate paragraph (line 90): a code story costs 2.40 USD (2 × 2.40 = 4.8), a specs gate about 0.28 USD (2 × 0.28 ≈ 0.6); the request under its 40 USD cap (`.factory/project.yaml`, `cost_caps`). The lot's own PR (#85) does not quote the estimate.

| Metric | Plan (line 80) | Actual (records at `90a3a07`) | Difference |
|---|---|---|---|
| Stories | 2 | 2 landed (`landed` step records, S-1 to S-2) | 0 |
| Build USD | 4.80 | 1.89 (8 loop runs) | −2.91 (−60.6 %) |
| Gates USD | 0.60 | 0.58 (2 specs-gate verify runs) | −0.02 (−3.3 %) |
| Total USD | 5.40 | 2.47 (10 runs, 2.53 M tokens) | −2.93 (−54.2 %) |

### Runs per step (actual)

| Step | Runs | Success | Error | USD |
|---|---|---|---|---|
| red | 4 | 3 | 1 | 1.07 |
| green | 2 | 2 | 0 | 0.26 |
| review | 2 | 2 | 0 | 0.56 |
| verify (specs gate) | 2 | 2 | 0 | 0.58 |
| **Total** | **10** | **9** | **1** | **2.47** |

The 1 error run is S-1's first red attempt (2026-12-13 13:11:03Z, 0 USD, 484 ms, 1 turn, no tokens — the token-less partial-run pattern [run-costs.md](run-costs.md) Limits lists; `runs.jsonl` records no reason for error runs): the story's `paused` record 8 ms later, `until` 16:30:00Z, is the usage-limit pause of lots 2.1 and 2.3. After the pause the red ran twice: the gate refused the first resumed run (`red_refused`, `RED_LINT` ×2, 16:34:07Z) and attempt 2 passed (the run ended 16:35:34Z). Both specs gates passed on their first run (S-1 12:32:55Z, S-2 12:33:52Z; the build gates passed at the two landings, 16:42:43Z and 16:45:41Z) — no `VERDICT_INVALID` errors like lot 2.3's first-pass verify runs (above).

### USD per token category (actual)

| Category | Loop | Specs gate | All |
|---|---|---|---|
| input | 0.00 | 0.00 | 0.00 |
| cache write 5 m | 0.68 | 0.00 | 0.68 |
| cache write 1 h | 0.34 | 0.34 | 0.68 |
| cache read | 0.32 | 0.09 | 0.41 |
| output | 0.54 | 0.15 | 0.70 |
| **Total** | **1.89** | **0.58** | **2.47** |

The loop's 5-minute writes (0.68 USD, 36.2 % of the loop) are the test author's (105,316 tokens) and the developer's (63,038) — the `cache_ttl: 5m` settings of the cache-TTL trial (`.factory/project.yaml`; [cache-ttl-trial.md](cache-ttl-trial.md)) were in effect for the lot; the lot has no loop verifier runs. The reviewer wrote 42,921 tokens to the 1-hour cache and none to the 5-minute one (the trial's control, `.factory/project.yaml`); the specs gate's two verifier runs wrote 42,137 tokens to the 1-hour cache. Recomputing each run from its tokens and `.factory/pricing/2026-12.yaml` matches `cost_computed` within 5e-7 USD.

### Per story (actual)

| Story | Runs | Loop runs / USD | Specs-gate runs / USD | All USD |
|---|---|---|---|---|
| REQ-023/S-1 | 6 | 5 / 1.37 | 1 / 0.41 | 1.78 |
| REQ-023/S-2 | 4 | 3 / 0.53 | 1 / 0.17 | 0.70 |
| **Total** | **10** | **8 / 1.89** | **2 / 0.58** | **2.47** |

### Corrections, retries and pauses (actual, from the records)

| Item | Count | Records |
|---|---|---|
| Retries (runs with `attempt` > 1) | 1 | S-1 red (attempt 2, 0.39 USD, after a `red_refused`, `RED_LINT` ×2 at 16:34:07Z); succeeded |
| Discards | 0 | none (no `defect`, `discard`, `dispute` or `ruling` records in the lot) |
| Overrides | 0 | none (`overrides.jsonl` holds no REQ-023 record) |
| Hand corrections | 1 | REQ-023/S-1 (18:26:13Z, `corrections.jsonl`, cause `kernel`, commit `f2ba936`): `excludeDependencyFolders` joined an absolute git common dir in a linked worktree (ENOENT); `resolve()` fix + tests; recorded with `fx story correct --cause kernel` (`8d899fa`), after the story landed (16:42:43Z) |
| Amendments | 0 | none (`fx spec amend` not used in the lot) |
| Paused steps | 1 | REQ-023/S-1, at its red (usage limit), `until` 2026-12-13T16:30:00Z; the resumed red ran at 16:33:53Z |
| Error runs | 1 | S-1 red attempt 1 (0 USD, 484 ms, 1 turn, no tokens; the story paused 8 ms later, until 16:30:00Z — the usage-limit pattern of lots 2.1 and 2.3) |

## Running total — W2 lots merged at the as-of commit

At `ac402ca` lot 2.1 is the only W2 lot merged, so the running total is lot 2.1 itself. Lot 2.3 is added by the lot 2.3 task at `634ee4b`; lot 2.3b is added by the lot 2.3b task (T-52) at `90a3a07`; lot 2.2 (REQ-021, PR #65) is merged but not yet covered here (a later task adds it), so the rows below are per-lot rows, not a continuous total.

| Scope | Stories (plan / actual) | Build USD (plan / actual / diff) | Gates USD (plan / actual / diff) | Total USD (plan / actual / diff) |
|---|---|---|---|---|
| W2 merged so far (lot 2.1, at `ac402ca`) | 6 / 6 | 14.40 / 9.92 / −4.48 | 1.70 / 2.32 / +0.62 | 16.10 / 12.24 / −3.86 (−24.0 %) |
| Lot 2.3 (REQ-022, at `634ee4b`) | 4 / 4 | 9.60 / 7.36 / −2.24 | 1.10 / 0.86 / −0.24 | 10.70 / 8.22 / −2.48 (−23.2 %) |
| Lot 2.3b (REQ-023, at `90a3a07`) | 2 / 2 | 4.80 / 1.89 / −2.91 | 0.60 / 0.58 / −0.02 | 5.40 / 2.47 / −2.93 (−54.2 %) |

## Cross-check against PR #60's own figures

PR #60's body ("Cost and runs" and "Retries, overrides, amendments, hand corrections" sections) states: **43 runs, 12.24 USD, 11.0 M tokens** (estimate 14.4 USD, request cap 40); 9 verify runs (2.32 USD) of specs gates, loop 34 runs (9.92 USD); per story S-1 1.79 (8), S-2 3.50 (11), S-3 1.13 (4), S-4 1.90 (9), S-5 1.78 (6), S-6 2.14 (5); red 8 (S-2: 3), green 9 (S-2: 3, S-4: 2), review 9 (S-1, S-4 and S-6: 2 each), fix round 6, arbitrate 1, diagnose 1.

Every figure matches the recomputation above — the token total recomputes to 11.02 M, the PR's "11.0 M" rounded. **No numeric discrepancy.** One descriptive nuance, not a numeric one: PR #60 describes the 9 verify runs as "W2 specs on 2026-12-12, plus the re-gate of S-2 after its amendment"; the records break them down as six first-pass gate runs (S-1 to S-6, 14:04 to 14:07Z — the gate **result** was `fail` for S-1 and S-2, `VERIFIER_REFUSED`, while the runs themselves succeeded), two re-gates that passed (S-1 and S-2, 17:42 and 17:43Z), and the post-amendment re-gate of S-2 (18:11Z). The count (9) agrees; the PR's parenthetical does not spell out the two failed first passes.

## Cross-check against PR #73's own figures

PR #73's body ("Cost and runs", "Retries, overrides, amendments, hand corrections" and "Cache TTL trial" sections) states: **35 runs, 8.22 USD** (plan estimate 9.6 + 1.1 USD); specs gates 8 runs (0.86 USD, "4 of them errored at 0 USD before the retry"), loop 27 runs (7.36 USD); per story S-1 7 runs 1.99, S-2 8 runs 2.14, S-3 6 runs 1.40, S-4 6 runs 1.83 (sum 7.36); per step red 5 (2.00), green 6 (1.02, "one an error refused by the usage limit, 0.09"), arbitrate 1 (0.15), review 4 (2.60), review_red 5 (0.99), review_fixed 5 (0.37), diagnose 1 (0.23); the 621,824 tokens the test author, the developer and the verifier wrote to the 5-minute cache, the reviewer's 160,794 to the 1-hour one, and the 1.40 USD (16.0 %) the 5-minute writes would have cost at the 1-hour price.

Every figure matches the recomputation above — loop 7.3602, specs gate 0.8587, total 8.2189 USD; the token total recomputes to 8.87 M; the 1.40 USD counterfactual recomputes to 1.4023. **No numeric discrepancy.** One descriptive nuance, not a numeric one: PR #73 narrates S-2 as "Then `fx story retry REQ-022/S-2 --cause test` (override record) and the fix round landed. Recorded with `fx story correct REQ-022/S-2 --cause test`"; the records order the two: the override record (11:52:47.515Z) precedes the correction record (12:21:53.732Z), written after the story landed. The CHANGELOG entry of REQ-022 was worded to match the records.

## Cross-check against PR #85's own figures

PR #85's body ("Cost", "Checks" and "Notes for the reviewer" sections) states: **10 runs, 2.47 USD** (red 4 at 1.07 — including the error run, green 2 at 0.26, review 2 at 0.56, specs gate verify 2 at 0.58); loop cost 1.89 USD (8 runs), specs gates 0.58 USD; mutation 88.53 % (killed 6074, timeout 56, survived 503, no coverage 352, 61 equivalent), `story/green.ts` 85.26 %; the `request_checked` pass at 502caa1 (the head at PR time), 7d2df34 adds only the records; the stories landed at dbb724b (S-1) and d9e7fe9 (S-2). The CHANGELOG entry of REQ-023 states the same cost ("1.89 USD for the loop (2 stories, 8 runs), 0.58 USD for the two specs gates").

Every figure matches the recomputation above — red 1.0731, green 0.2568, review 0.5622, verify 0.5804, total 2.4726 USD; loop 1.8922, gates 0.5804 (the verifier's VERDICT #85 recomputes the same three: 2.4726, 1.8922, 0.5804); the mutation scores recompute to 6130/6924 = 88.53 % (killed 6074 + timeout 56 of 6985 mutants minus 61 equivalent) and 162/190 = 85.26 %. **No numeric discrepancy.** One descriptive nuance, not a numeric one: the body says the `request_checked` pass "is at 502caa1 (the head at PR time)"; the records hold two passing request checks, at 8d899fa (18:29:03Z, after the hand correction) and at 502caa1 (18:35:19Z), then `pr_opened` at 502caa1 (18:35:27Z) — the body names the second, the VERDICT both.

## Notes and limits

- **As-of and scope**: lot 2.1 (REQ-020, PR #60, merged 2026-12-12 23:02 UTC) is the only W2 lot merged at `ac402ca`, so it is the only lot in this file. Lot 2.2 (REQ-021, PR #65) merged into `origin/main` three minutes later (`4db0685`, 2026-12-12 23:52 UTC), after this analysis was started; it is not covered here and a later task adds it. The REQ-020 records are identical at `ac402ca` and `4db0685` (the REQ-020 lines of all five state files diff clean), so no figure above depends on the choice of commit.
- **Lot 2.3 as-of**: the lot 2.3 section (added by a later task, T-43) reads the records at `634ee4b` (the merge of PR #73, 2026-12-13); the REQ-022 lines of `runs.jsonl`, `steps.jsonl`, `overrides.jsonl`, `corrections.jsonl` and `gates.jsonl` there are the lot's records, filtered on target `REQ-022*`. Lot 2.2 (REQ-021, PR #65) is merged but still not covered here; a later task adds it.
- **Lot 2.3b as-of**: the lot 2.3b section (added by a later task, T-52) reads the records at `90a3a07` (the merge of PR #85, 2026-12-13 19:40 UTC); the REQ-023 lines of `runs.jsonl`, `steps.jsonl`, `corrections.jsonl` and `gates.jsonl` there are the lot's records, filtered on target `REQ-023*`. The lot has no overrides and no amendments. Lot 2.2 (REQ-021, PR #65) is merged but still not covered here; a later task adds it.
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

Lot 2.3 (added by a later task): run from the repository root at `634ee4b`. Two scripts, both kept in `/tmp` (not committed): `python3 /tmp/t43/analyze.py` (reads the REQ-022 lines of the five state files, exported with `git show` to `/tmp/t43/`: every figure above except the token categories) and `python3 /tmp/t43/categories.py` (the per-category USD from the run records' `models` tokens and `.factory/pricing/2026-12.yaml`; recomputing each run from its tokens matches `cost_computed` within 4e-7 USD).

```bash
# the plan: lot 2.3 row (line 79) and the estimate basis (line 89)
sed -n '79p;89p' docs/bootstrap/03-waves.md

# actuals: every REQ-022 run (target, step, status, attempt, cost)
git show 634ee4b:.factory/state/runs.jsonl | jq -r 'select(.target | startswith("REQ-022")) | [.target, .step, .status, .attempt, .cost_computed] | @tsv'

# loop vs specs gate: run counts and USD
git show 634ee4b:.factory/state/runs.jsonl | jq -s '[.[] | select(.target | startswith("REQ-022"))] | group_by(.step == "verify") | map({verify: (.[0].step == "verify"), runs: length, usd: ((map(.cost_computed) | add) * 100 | round / 100)})'

# overrides and the hand correction of the lot (their order: override 11:52:47Z, correction 12:21:53Z)
git show 634ee4b:.factory/state/overrides.jsonl | jq -r 'select(.target | startswith("REQ-022")) | [.at, .target, .cause] | @tsv'
git show 634ee4b:.factory/state/corrections.jsonl | jq -r 'select(.target | startswith("REQ-022")) | [.at, .target, .cause] | @tsv'

# the lot's own figures, for the cross-check
gh pr view 73 --json body -q .body
```

Lot 2.3b (added by a later task, T-52): run from the repository root at `90a3a07`. Two scripts, both kept in `/tmp` (not committed): `python3 /tmp/t52/analyze.py` (reads the REQ-023 lines of the five state files, exported with `git show` to `/tmp/t52/`: every figure above except the token categories, the plan-line checks, the differences, the mutation recomputation and the two consecutive-count walks of [l2-readiness.md](l2-readiness.md)) and `python3 /tmp/t52/categories.py` (the per-category USD from the run records' `models` tokens and `.factory/pricing/2026-12.yaml`; recomputing each run from its tokens matches `cost_computed` within 5e-7 USD). The consecutive counts of [l2-readiness.md](l2-readiness.md) are cross-checked by running the repository's own `levelCheck()` over the same records read-only (`node /tmp/t52/level.mjs 90a3a07` → `{ count: 0, threshold: 10, met: false, bypasses: [], testsOnly: 17 }`; at `787a4e5` the same function gives the count 1 the file records).

```bash
# the plan: lot 2.3b row (line 80) and the estimate basis (line 90)
sed -n '80p;90p' docs/bootstrap/03-waves.md

# actuals: every REQ-023 run (target, step, status, attempt, cost)
git show 90a3a07:.factory/state/runs.jsonl | jq -r 'select(.target | startswith("REQ-023")) | [.target, .step, .status, .attempt, .cost_computed] | @tsv'

# loop vs specs gate: run counts and USD
git show 90a3a07:.factory/state/runs.jsonl | jq -s '[.[] | select(.target | startswith("REQ-023"))] | group_by(.step == "verify") | map({verify: (.[0].step == "verify"), runs: length, usd: ((map(.cost_computed) | add) * 100 | round / 100)})'

# the hand correction of the lot (cause kernel, commit f2ba936) and its gates
git show 90a3a07:.factory/state/corrections.jsonl | jq -r 'select(.target | startswith("REQ-023")) | [.at, .target, .cause, .commit] | @tsv'
git show 90a3a07:.factory/state/gates.jsonl | jq -r 'select(.target | startswith("REQ-023")) | [.at, .stage, .target, .result] | @tsv'

# the lot's own figures, for the cross-check
gh pr view 85 --json body -q .body
```