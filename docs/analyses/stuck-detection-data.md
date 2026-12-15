# Data for stuck-detection thresholds

- Data as of `4c0cd67` (`origin/main`, 2026-12-12)
- Sources: `.factory/state/steps.jsonl` (387 records), `runs.jsonl` (314), `gates.jsonl` (200), `overrides.jsonl` (16)
- Goal: the raw data W2 needs to set stuck-detection thresholds. [03-waves.md](../bootstrap/03-waves.md), W2: "Stuck-detection thresholds calibrated from W1 data." **This document does not propose thresholds**; it reports what the records hold, and lists what could not be interpreted instead of guessing.
- Method: every figure comes from the commands in the [appendix](#appendix-commands) (node scripts kept in `/tmp`, not committed). Median and p90 use linear interpolation. The wall-clock figures of section c are shown with and without the gaps without any record of the section after it (definition and cutoff there). The [W1 review](../bootstrap/reviews/W1.md) section 3 finding 10 is the previous calibration input ("max_green_runs 3 → 2", immediate dispute or defect when the failing check lies only in files the developer may not write); this document measures the records it drew on.

## a) Attempts per story-step

A "story-step" is a `(target, step)` pair in `runs.jsonl`. The `attempt` field of a run is **not** a unique identifier: it restarts at 1 when a story is retried after a defect (`fx story retry` writes a new `started` record), so 42 story-steps hold repeated attempt numbers (e.g. REQ-008/S-3 green: attempts 1, 2, 3, 1, 2, 3, 1). Runs below are counted per story-step, not per attempt number.

231 story-steps had at least one agent run:

| Runs on the story-step | Story-steps |
|---|---|
| 1 | 177 (76.6 %) |
| 2 | 38 (16.5 %) |
| 3 | 8 (3.5 %) |
| 4 | 5 (2.2 %) |
| 5 | 2 (0.9 %) |
| 7 | 1 (0.4 %) |

The maximum is **7 runs on one story-step: REQ-008/S-3 green** (developer, all 7 recorded: attempts 1, 2, 3, 1, 2 (error), 3 (error), 1). That story was retried three times (three `started` records), took two stuck defects and two overrides (red test lint, unlintable at red, "reset and rerun from red"; the second names hotfix PR #7 — override reasons of 2026-12-07T21:13Z and 2026-12-08T09:09Z). Three stories hold more than one `started` record: REQ-008/S-3 (×3), REQ-008/S-7 (×2), REQ-009/S-1 (×2) — all W1 stories, all after a `stuck` defect.

One story-step can also end with no run at all: 4 `red_refused` step records (REQ-016/S-2 to S-5, attempt 1) are gate refusals of a red run that the agent did complete (codes: RED_NOT_FAILING ×2, RED_LINT, RED_TYPECHECK).

## b) Agent run duration and turns

All 314 runs, then success-only in parentheses (the 11 token-less usage-limit refusals of section e last 0.4 to 0.55 s with 1 turn and pull the medians down slightly):

| Step | Runs | Duration median | p90 | Max | Turns median | p90 | Max |
|---|---|---|---|---|---|---|---|
| red | 94 | 50.7 s (52.1 s) | 95.4 s (95.5 s) | 166.2 s | 9 (9) | 14 (14) | 19 (19) |
| green | 83 | 26.6 s (30.1 s) | 97.5 s (97.8 s) | 238.7 s | 8 (8) | 13 (13) | 24 (24) |
| review | 28 | 189.0 s (189.8 s) | 308.6 s (316.8 s) | 382.9 s | 21 (22) | 31 (32) | 49 (49) |
| review_red | 30 | 48.2 s (48.6 s) | 87.8 s (91.4 s) | 117.9 s | 8 (8) | 14 (14) | 15 (15) |
| review_fixed | 26 | 19.7 s (22.3 s) | 96.5 s (105.8 s) | 248.3 s | 6 (6) | 12 (13) | 31 (31) |
| verify (specs gate) | 45 | 37.4 s (39.7 s) | 60.0 s (61.3 s) | 152.8 s | 6 (6) | 8 (8) | 11 (11) |
| arbitrate | 5 | 33.2 s | 46.9 s | 55.6 s | 9 | 9 | 9 |
| diagnose | 3 | 25.7 s (37.1 s) | 44.0 s (46.3 s) | 48.6 s | 6 (8) | 9 (10) | 10 (10) |

Review is the slow step kind (median 189 s, max 382.9 s); every other kind has a median under 51 s. No run exceeded 400 s.

## c) Wall-clock time per story

First record of the story in `steps.jsonl` (a `started` record, or an earlier `defect`/other step record) to the `landed` record. All 73 stories in the records landed (73 `landed` records, one per story); REQ-019's stories have no records at this commit (lot 2.0e runs on the integration branch, not merged). Note: `steps.jsonl` holds **no `verify` records** — specs-gate runs appear only in `runs.jsonl` and `gates.jsonl`.

The wall clock holds the 6 gaps without any record of the next section: 70.09 h in total, on 5 stories, session stops outside the loop. Both views are given; the without-gaps view subtracts those gaps. A recorded pause stays in the wall clock (it is a recorded event, not a gap).

| | Median | p90 | Max |
|---|---|---|---|
| With gaps (every wait) | 152.4 s (2.5 min) | 2 581.5 s (43.0 min) | 145 256.6 s (40.3 h, REQ-015/S-2) |
| Without gaps (session stops removed) | 152.4 s (2.5 min) | 1 045.3 s (17.4 min) | 8 497.9 s (2.36 h, REQ-016/S-5) |

The median does not move (the gaps sit in the five slowest stories only); p90 drops from 43.0 min to 17.4 min and the max from 40.3 h to 2.36 h. REQ-016/S-5's without-gaps value still holds its recorded 2.20 h pause (section e).

The five slowest stories (with gaps), their without-gaps wall clock, and the reasons the records show:

| Story | Wall clock (with gaps) | Without gaps | What the records show |
|---|---|---|---|
| REQ-015/S-2 | 145 256.6 s (40.3 h) | 1 092.5 s (18.2 min) | 12 runs; 2 defects (`review_failed` 2026-12-09T16:07Z, `review_red_failed` 2026-12-09T19:06Z); 2 overrides, both usage limit ("reviewer run cut by the subscription 5-hour usage limit" 2026-12-09T19:02Z; "review_red runs refused by the subscription weekly usage limit (429 usage_limit_reached, 0 tokens)" 2026-12-11T08:14Z); 2 gaps without any record (37.14 h and 2.91 h, next section). |
| REQ-008/S-3 | 43 322.8 s (12.0 h) | 560.5 s (9.3 min) | 10 runs; 3 `started` records (story retried twice); 2 stuck defects; 2 overrides (red test lint, unlintable at red, "reset and rerun from red"; the second names hotfix PR #7); 7 runs on its green step (section a); 1 gap without any record (11.88 h). |
| REQ-015/S-5 | 40 903.6 s (11.4 h) | 674.5 s (11.2 min) | 8 runs; no defect, no override, no `paused` record. The wall clock is one gap: the `review_red` run of 2026-12-11T09:33:17Z ended `error` after 17.7 s (6 turns, 0.19 USD), and the successful retry ran at 2026-12-11T20:43:46Z — an 11.17 h gap that no record explains (next section; see also [Records I could not interpret](#records-i-could-not-interpret)). |
| REQ-012/S-7 | 15 766.2 s (4.4 h) | 707.3 s (11.8 min) | 9 runs; 1 stuck defect; 1 override: "stuck: developer runs killed by the usage limit; fix round could not resume after its review red (kernel gap); hotfix PR #14 merged" 2026-12-09T00:25Z; 1 gap without any record (4.18 h). |
| REQ-012/S-3 | 10 486.5 s (2.9 h) | 363.5 s (6.1 min) | 5 runs; 1 `review_failed` defect; 1 override: "review_failed: subscription usage limit (API 429) during review; infrastructure, not the story" 2026-12-08T19:11Z; 1 gap without any record (2.81 h). |

## Gaps without any record (excluded from the threshold data)

Definition: an interval of at least 1 h between two consecutive records of the same story (any of the four files), inside its build window (first `steps.jsonl` record to `landed`), not covered by a `paused` record. The 1 h cutoff sits in a natural break: the largest such gap under 1 h is 41.6 min (REQ-008/S-7, defect → override), while the loop's own waits (gate time, review start, dispute rulings, green → review) are all under 7 min. Per the orchestrator's ANSWER (coord log, 13:45Z), these are "session stopped outside the loop, e.g. usage limit before REQ-015's pause existed, or waiting for the orchestrator": excluded from the threshold data, reported here (story, start, end, length).

| Story | Start | End | Length | What the gap ends at |
|---|---|---|---|---|
| REQ-015/S-2 | 2026-12-09T19:06:28Z | 2026-12-11T08:14:50Z | 37.14 h | override: "review_red runs refused by the subscription weekly usage limit (429 usage_limit_reached, 0 tokens); W1 finding 4, fixed by REQ-015/S-1 once merged" |
| REQ-008/S-3 | 2026-12-07T21:16:41Z | 2026-12-08T09:09:23Z | 11.88 h | override: "red test failed lint again (restrict-plus-operands), unlintable at red; red gate lint hotfix PR #7 merged; reset and rerun from red" |
| REQ-015/S-5 | 2026-12-11T09:33:17Z | 2026-12-11T20:43:46Z | 11.17 h | the retried `review_red` run (success, 64.1 s) — **no record states why the wait happened** |
| REQ-012/S-7 | 2026-12-08T20:14:48Z | 2026-12-09T00:25:47Z | 4.18 h | override: "stuck: developer runs killed by the usage limit; fix round could not resume after its review red (kernel gap); hotfix PR #14 merged" |
| REQ-015/S-2 | 2026-12-09T16:07:38Z | 2026-12-09T19:02:00Z | 2.91 h | override: "reviewer run cut by the subscription 5-hour usage limit (W1 finding 4, fixed by REQ-015/S-1 once merged); no code or spec problem" |
| REQ-012/S-3 | 2026-12-08T16:22:18Z | 2026-12-08T19:11:01Z | 2.81 h | override: "review_failed: subscription usage limit (API 429) during review; infrastructure, not the story" |

6 gaps, 70.09 h in total, on 5 stories; 5 of the 6 end at an override record naming the cause (4 usage limit, 1 lint reset). Not in this category: gaps of 5 min to 1 h (the loop's own waits and the shorter defect → override waits: 41.6 min, 20.4 min, 18.5 min, 15.1 min, 13.6 min, 11.1 min, 9.4 min, …), the recorded pause of REQ-016/S-5 (2.20 h, section e), and the lifecycle intervals between a story's specs gate and its build start (before the build window).

## d) Failure statuses and gate failure codes

**Run statuses** (`runs.jsonl`, 314 runs): `success` 295 (93.9 %), `error` 19 (6.1 %). The 19 errors: 11 token-less refusals (section e) and 8 partial runs (0.04 to 1.24 USD, 2.7 to 251.9 s; the two longest, REQ-015/S-2 review ≈250 s and 1.00 + 1.24 USD). `runs.jsonl` records no reason for any error; the causes below come from the override records and the PR bodies, not from the run records themselves.

**Step records** (`steps.jsonl`, 387 records):

| Record | Count | Detail |
|---|---|---|
| `defect` | 13 | kinds: `stuck` 7 (REQ-014/S-2, REQ-008/S-3 ×2, REQ-008/S-7, REQ-009/S-1, REQ-012/S-7, REQ-013/S-2), `review_red_failed` 3 (REQ-012/S-1, REQ-012/S-4, REQ-015/S-2), `review_failed` 2 (REQ-012/S-3, REQ-015/S-2), `ruling_failed` 1 (REQ-015/S-4) |
| `red_refused` | 4 | REQ-016/S-2 to S-5, attempt 1; codes RED_NOT_FAILING ×2, RED_LINT ×1, RED_TYPECHECK ×1 |
| `discard` | 8 | leftovers of fix rounds and disputes ([W1 review](../bootstrap/reviews/W1.md) section 2.2); each holds the discarded `paths` |
| `paused` | 1 | section e |

Two defect records carry a verifier `diagnosis`: REQ-013/S-2 (`cause: "test"`) and REQ-015/S-4 (`cause: "environment"` — the ruling gate judged with the full red gate, hotfix PR #21).

**Gate results** (`gates.jsonl`, 200 records): 178 `pass` (89.0 %), 22 `fail` (11.0 %). By stage: build 76 pass / 13 fail (14.6 % of 89), specs 102 pass / 9 fail (8.1 % of 111). Every `pass` gate holds 0 problems. The 22 failed gates hold 32 problem entries:

| Code | Count | Share of the 32 problem entries |
|---|---|---|
| GREEN_CHECK_FAILED | 9 | 28.1 % |
| AC_STRUCTURE | 6 | 18.8 % |
| RED_NOT_FAILING | 6 | 18.8 % |
| VERDICT_INVALID | 4 | 12.5 % |
| REVIEW_INVALID | 2 | 6.3 % |
| PROOF_STILL_FAILS | 2 | 6.3 % |
| VERIFIER_REFUSED | 2 | 6.3 % |
| RED_AC_UNCOVERED | 1 | 3.1 % |

**Overrides** (`overrides.jsonl`, 16 records): all stage `build`, all `by: yannickb`; `previous_result`: `fail` 13, `pass` 3 (the three `pass` overrides are the W0 tests broken outside the story: REQ-006/S-5, REQ-006/S-6, REQ-008/S-8). None of the 16 records carries a `cause` field: the field was added by REQ-016/S-4 ("override records carry a cause", [PR #25](https://github.com/tipyaf/factory/pull/25), merged 2026-12-12T08:46Z, after the [W1 review](../bootstrap/reviews/W1.md) decision 1 asked for it), and the last override record predates that merge (2026-12-11T09:00:32Z; PR #25: "No `fx story retry` and no gate override in this lot").

## e) "Paused" (usage-limit) events

Exactly **one `paused` step record** exists: REQ-016/S-5, `at` 2026-12-11T23:27:54.767Z, `until` 2026-12-12T01:40:00.000Z — **7 925.2 s (2.20 h)**. PR #25 reports the same episode ("the story paused until 01:40Z with no defect (REQ-015/S-1 at work), and `fx story run` resumed it after the reset with no retry"). The pause mechanism (REQ-015/S-1) was merged during lot 2.0a; the records before it show the same refusals without a `paused` record:

- **11 token-less runs** (`runs.jsonl`, 0 tokens, `status: error`, 397 to 546 ms, 1 turn): REQ-008/S-3 green ×1, REQ-012/S-3 review ×1, REQ-012/S-7 review_fixed ×2, REQ-015/S-2 review ×1 + review_red ×2 + diagnose ×1, REQ-019/S-4 to S-6 verify ×3. The override reasons name the subscription usage limit for the W1 and REQ-015 episodes; PR #27 says the four REQ-019 verify errors "stopped by the usage limit, re-run". `runs.jsonl` itself does not record a reason.
- The REQ-019/S-3 verify error is a partial run (0.19 USD), not token-less; its re-run passed.
- Long waits without any record: see [Gaps without any record](#gaps-without-any-record-excluded-from-the-threshold-data) — 6 gaps, 70.09 h on 5 stories. The two gaps of REQ-015/S-2 end at overrides naming the weekly and the 5-hour usage limit; the 11.17 h gap of REQ-015/S-5 has no record stating a cause.

## Records I could not interpret

Listed instead of guessed:

1. **The cause of the 19 `error` runs is not in `runs.jsonl`** — no reason field. Causes attributed above come from `overrides.jsonl` reasons and PR bodies (#25, #27); for REQ-016/S-5 red attempt 2 (token-less, after the `paused` record) the link to the pause is by timing only.
2. **The 11.17 h gap of REQ-015/S-5** (now listed in [Gaps without any record](#gaps-without-any-record-excluded-from-the-threshold-data)): no record of any kind between the failed `review_red` run and its successful retry. Nothing in the state files says whether it was a usage-limit wait, a human decision or an idle loop.
3. **`steps.jsonl` has no `verify` records**: specs-gate verifier runs are recorded only in `runs.jsonl` and `gates.jsonl` (stage `specs`). Wall-clock computations per story therefore ignore specs-gate time entirely.
4. **The `attempt` field restarts at 1 after a story retry** (42 story-steps hold repeated attempt numbers). Attempt numbers identify a run only within one uninterrupted story run; there is no field linking a run to the retry that produced it.
5. **`discard` records hold no reason**, only the discarded `paths`; the W1 review calls them "fix round or dispute leftovers".
6. **The `by` field of every override is `yannickb`** (16/16), while W1 distinguishes "the user or the orchestrator"; the records do not tell which side acted.
7. **`duration_ms` and the run's `at` measure different things**: a run record's `at` is the **end** of the run ([claude-code.ts:139](../../packages/kernel/src/engine/claude-code.ts), taken after the awaited `execute`), so a run's start is `at − duration_ms`. The first version of run-costs.md (removed in lean mode, see git history) read `at` as the start and reported 86 "negative gaps"; that reading is corrected there (PR #34). The wall-clock figures above use step-record `at` values (event times) only, never `duration_ms`.

## Appendix: commands

Run from the repository root at `4c0cd67` (`git switch --detach 4c0cd67` first if you are on a later commit: the branch base holds newer records — `runs.jsonl` and `steps.jsonl` have grown since, and every figure of this document measures the 314 runs / 387 step records of `4c0cd67`). The scripts below are kept in `/tmp` (not committed); recreate them with the heredocs, then run them. The first prints every figure except the override-reason quotes, the PR citations and the gaps; the second prints the gaps and both wall-clock views.

```bash
cat > /tmp/stuck-data-analysis.mjs <<'EOF'
// Stuck-detection raw data for docs/analyses/stuck-detection-data.md.
// Reads .factory/state/{steps,runs,gates,overrides}.jsonl. Run from the repo root.
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(`.factory/state/${f}.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const steps = read("steps");
const runs = read("runs");
const gates = read("gates");
const overrides = read("overrides");

function pct(values, q) {
  if (values.length === 0) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
const fmt = (x, d = 1) => Number.isFinite(x) ? x.toFixed(d) : "n/a";
const group = (items, key) => {
  const m = new Map();
  for (const it of items) { const k = key(it); if (!m.has(k)) m.set(k, []); m.get(k).push(it); }
  return m;
};

// a) Runs (attempts) per story-step.
const perStep = group(runs, (r) => `${r.target} ${r.step}`);
const dist = new Map();
for (const rs of perStep.values()) dist.set(rs.length, (dist.get(rs.length) ?? 0) + 1);
console.log(`## a) runs per story-step: ${perStep.size} story-steps`);
for (const [n, c] of [...dist].sort((a, b) => a[0] - b[0])) console.log(`${n} run(s): ${c} story-steps`);
const maxGroups = [...perStep].filter(([, rs]) => rs.length === Math.max(...[...perStep.values()].map((x) => x.length)));
console.log(`max runs per story-step: ${Math.max(...[...perStep.values()].map((x) => x.length))}`);
for (const [k, rs] of maxGroups) {
  console.log(`  ${k}: ${rs.map((r) => `${r.agent}/${r.status}/attempt ${r.attempt}`).join(", ")}`);
}
// attempt field repeats (pause/resume)?
const attemptRepeats = [];
for (const [k, rs] of perStep) {
  const seen = new Set();
  for (const r of rs) { if (seen.has(r.attempt)) attemptRepeats.push(`${k} attempt ${r.attempt}`); seen.add(r.attempt); }
}
console.log(`story-steps where an attempt number repeats: ${attemptRepeats.length} ${JSON.stringify(attemptRepeats)}`);
// started records per story
const startedPer = group(steps.filter((s) => s.step === "started"), (s) => s.target);
const multiStarted = [...startedPer].filter(([, rs]) => rs.length > 1);
console.log(`stories with more than one "started" record: ${multiStarted.length} ${multiStarted.map(([t, rs]) => `${t} x${rs.length}`).join(", ")}`);

// b) Duration and turns per step kind (all runs; success-only in parentheses).
console.log("\n## b) duration (s) and turns per step");
for (const [step, rs] of group(runs, (r) => r.step)) {
  const d = rs.map((r) => r.duration_ms / 1000);
  const t = rs.map((r) => r.turns);
  const ok = rs.filter((r) => r.status === "success");
  const dOk = ok.map((r) => r.duration_ms / 1000);
  const tOk = ok.map((r) => r.turns);
  console.log(`${step}\tn=${rs.length}\tdur med/p90/max: ${fmt(pct(d, 0.5))}/${fmt(pct(d, 0.9))}/${fmt(Math.max(...d))} (success only: ${fmt(pct(dOk, 0.5))}/${fmt(pct(dOk, 0.9))}/${fmt(Math.max(...dOk))})\tturns med/p90/max: ${fmt(pct(t, 0.5), 0)}/${fmt(pct(t, 0.9), 0)}/${fmt(Math.max(...t), 0)} (success: ${fmt(pct(tOk, 0.5), 0)}/${fmt(pct(tOk, 0.9), 0)}/${fmt(Math.max(...tOk), 0)})`);
}

// c) Wall clock per story: first record to "landed".
const byTarget = group(steps, (s) => s.target);
const walls = [];
const notLanded = [];
for (const [target, rs] of byTarget) {
  const landed = rs.filter((s) => s.step === "landed");
  if (landed.length === 0) { notLanded.push(target); continue; }
  if (landed.length > 1) console.log(`WARN ${target} has ${landed.length} landed records`);
  const first = Math.min(...rs.map((s) => new Date(s.at).getTime()));
  const last = new Date(landed[0].at).getTime();
  walls.push({ target, seconds: (last - first) / 1000 });
}
const w = walls.map((x) => x.seconds);
console.log(`\n## c) wall clock per story (first record to landed): ${walls.length} stories, not landed: ${notLanded.length} ${JSON.stringify(notLanded)}`);
console.log(`median/p90/max: ${fmt(pct(w, 0.5))}/${fmt(pct(w, 0.9))}/${fmt(Math.max(...w))} s`);
const slowest = [...walls].sort((a, b) => b.seconds - a.seconds).slice(0, 5);
for (const s of slowest) {
  const storySteps = byTarget.get(s.target);
  const storyRuns = runs.filter((r) => r.target === s.target);
  const defs = storySteps.filter((x) => x.step === "defect").map((x) => x.kind);
  const refused = storySteps.filter((x) => x.step === "red_refused").map((x) => `${x.attempt}:${x.problems?.[0]?.code}`);
  const paused = storySteps.filter((x) => x.step === "paused");
  const ov = overrides.filter((o) => o.target === s.target);
  const retries = storyRuns.length;
  console.log(`${s.target}\t${fmt(s.seconds)} s\truns=${retries}\tdefects=${JSON.stringify(defs)}\tred_refused=${JSON.stringify(refused)}\tpaused=${paused.length}\toverrides=${ov.length} (${ov.map((o) => o.reason.slice(0, 60)).join(" | ")})`);
}

// d) Failure statuses and gate codes.
console.log("\n## d) failures");
const st = {};
for (const r of runs) st[r.status] = (st[r.status] ?? 0) + 1;
console.log(`run statuses: ${JSON.stringify(st)} of ${runs.length}`);
const stepKinds = {};
for (const s of steps) if (["defect", "red_refused", "discard", "paused"].includes(s.step)) stepKinds[s.step] = (stepKinds[s.step] ?? 0) + 1;
console.log(`step records: ${JSON.stringify(stepKinds)}`);
const defKinds = {};
for (const s of steps.filter((x) => x.step === "defect")) defKinds[s.kind] = (defKinds[s.kind] ?? 0) + 1;
console.log(`defect kinds: ${JSON.stringify(defKinds)}`);
const refusedCodes = {};
for (const s of steps.filter((x) => x.step === "red_refused")) refusedCodes[s.problems?.[0]?.code] = (refusedCodes[s.problems?.[0]?.code] ?? 0) + 1;
console.log(`red_refused codes: ${JSON.stringify(refusedCodes)}`);
const gateFail = gates.filter((g) => g.result === "fail");
console.log(`gates: ${gates.length} total, ${gateFail.length} fail (${fmt(100 * gateFail.length / gates.length)} %), pass ${gates.length - gateFail.length}`);
const gateByStage = {};
for (const g of gates) { const k = `${g.stage}/${g.result}`; gateByStage[k] = (gateByStage[k] ?? 0) + 1; }
console.log(`gates by stage/result: ${JSON.stringify(gateByStage)}`);
const codes = {};
for (const g of gateFail) for (const p of g.problems) codes[p.code] = (codes[p.code] ?? 0) + 1;
const totalProblems = Object.values(codes).reduce((a, b) => a + b, 0);
console.log(`gate failure codes (${totalProblems} problem entries in ${gateFail.length} failed gates):`);
for (const [c, n] of Object.entries(codes).sort((a, b) => b[1] - a[1])) console.log(`  ${c}: ${n} (${fmt(100 * n / totalProblems)} % of problems)`);
const ovPrev = {};
for (const o of overrides) ovPrev[o.previous_result] = (ovPrev[o.previous_result] ?? 0) + 1;
console.log(`overrides: ${overrides.length}, previous_result ${JSON.stringify(ovPrev)}, stages ${JSON.stringify([...group(overrides, (o) => o.stage)].map(([k, v]) => `${k}:${v.length}`))}`);

// e) paused events.
console.log("\n## e) paused events");
for (const s of steps.filter((x) => x.step === "paused")) {
  const dur = (new Date(s.until).getTime() - new Date(s.at).getTime()) / 1000;
  console.log(`${s.target}: at ${s.at} until ${s.until} = ${fmt(dur)} s (${fmt(dur / 3600, 2)} h)`);
}
const noToken = runs.filter((r) => Object.keys(r.models).length === 0);
console.log(`token-less runs (0 tokens, all error): ${noToken.length}`);
for (const [t, rs] of group(noToken, (r) => r.target)) {
  const byStep = group(rs, (r) => r.step);
  console.log(`  ${t}: ${[...byStep].map(([k, v]) => `${k} x${v.length}`).join(", ")}`);
}
EOF
node /tmp/stuck-data-analysis.mjs
```

The quotes and details the script does not print:

```bash
cat .factory/state/overrides.jsonl | jq -c '{at, target, reason, previous_result}'   # override reasons
jq -c 'select(.step=="paused")' .factory/state/steps.jsonl                          # the paused record
jq -c 'select(.target=="REQ-015/S-5" and .step=="review_red")' .factory/state/runs.jsonl  # the 11.2 h gap runs
jq -r 'select(.target=="REQ-015/S-2") | [.at, .step] | @tsv' .factory/state/steps.jsonl | sort  # its timeline
jq -r 'select(.target=="REQ-008/S-3") | [.at, .step] | @tsv' .factory/state/steps.jsonl | sort  # its timeline
jq -c 'select(has("diagnosis")) | {at,target,kind,diagnosis:(.diagnosis|if . then {cause} else null end)}' .factory/state/steps.jsonl  # verifier diagnoses
grep -n "Stuck-detection" docs/bootstrap/03-waves.md                                # the W2 sentence
```
The gaps without any record (section "Gaps without any record") and the two wall-clock views:

```bash
cat > /tmp/gaps-within-build.mjs <<'EOF'
// Gaps without any record inside each story's build window (first steps record -> landed).
// Run from repo root. Cutoff: 1 hour; a gap starting at a `paused` record is covered by it.
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(`.factory/state/${f}.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const steps = read("steps");
const sources = [
  ["steps", steps], ["runs", read("runs")], ["gates", read("gates")], ["overrides", read("overrides")],
];
const all = [];
for (const [name, records] of sources) for (const r of records) if (r.target) all.push({ ...r, file: name });

const byStory = new Map();
for (const r of all) { if (!byStory.has(r.target)) byStory.set(r.target, []); byStory.get(r.target).push(r); }

function pct(values, q) {
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
const fmt = (x, d = 1) => x.toFixed(d);

const wallsWith = [], wallsWithout = [];
const gapReport = [];
for (const [target, rs] of byStory) {
  const storySteps = rs.filter((r) => r.file === "steps");
  const landed = storySteps.filter((r) => r.step === "landed");
  if (landed.length === 0) continue;
  const start = Math.min(...storySteps.map((r) => new Date(r.at).getTime()));
  const end = new Date(landed[0].at).getTime();
  const inWindow = rs.filter((r) => { const t = new Date(r.at).getTime(); return t >= start && t <= end; });
  inWindow.sort((a, b) => new Date(a.at) - new Date(b.at));
  let gapSum = 0;
  const storyGaps = [];
  for (let i = 1; i < inWindow.length; i++) {
    const from = inWindow[i - 1], to = inWindow[i];
    const ms = new Date(to.at).getTime() - new Date(from.at).getTime();
    if (ms >= 3600000 && from.step !== "paused") {
      storyGaps.push({ from, to, ms });
      gapSum += ms;
    }
  }
  for (const g of storyGaps) {
    gapReport.push({ target, start: g.from.at, end: g.to.at, ms: g.ms,
      fromLabel: `${g.from.file}:${g.from.step ?? g.from.stage}`, toLabel: `${g.to.file}:${g.to.step ?? g.to.stage}` });
  }
  wallsWith.push({ target, seconds: (end - start) / 1000 });
  wallsWithout.push({ target, seconds: (end - start - gapSum) / 1000 });
}

console.log(`## gaps without any record (build window, >= 1 h, not paused): ${gapReport.length}`);
for (const g of gapReport.sort((a, b) => b.ms - a.ms)) {
  console.log(`${g.target}\t${g.start} -> ${g.end}\t${(g.ms / 3600000).toFixed(2)} h\t(${g.fromLabel} -> ${g.toLabel})`);
}
const wWith = wallsWith.map((x) => x.seconds), wWithout = wallsWithout.map((x) => x.seconds);
console.log(`\n## wall clock: ${wallsWith.length} stories`);
console.log(`with gaps:    median ${fmt(pct(wWith, 0.5))} s, p90 ${fmt(pct(wWith, 0.9))} s, max ${fmt(Math.max(...wWith))} s`);
console.log(`without gaps: median ${fmt(pct(wWithout, 0.5))} s, p90 ${fmt(pct(wWithout, 0.9))} s, max ${fmt(Math.max(...wWithout))} s`);
console.log(`\n## 5 slowest (with gaps), and their without-gaps value`);
for (const s of [...wallsWith].sort((a, b) => b.seconds - a.seconds).slice(0, 5)) {
  const wo = wallsWithout.find((x) => x.target === s.target);
  console.log(`${s.target}\t${fmt(s.seconds)} s\twithout: ${fmt(wo.seconds)} s`);
}
console.log(`\n## largest within-window gaps under 1 h (context for the cutoff)`);
const sub = [];
for (const [target, rs] of byStory) {
  const storySteps = rs.filter((r) => r.file === "steps");
  const landed = storySteps.filter((r) => r.step === "landed");
  if (landed.length === 0) continue;
  const start = Math.min(...storySteps.map((r) => new Date(r.at).getTime()));
  const end = new Date(landed[0].at).getTime();
  const inWindow = rs.filter((r) => { const t = new Date(r.at).getTime(); return t >= start && t <= end; });
  inWindow.sort((a, b) => new Date(a.at) - new Date(b.at));
  for (let i = 1; i < inWindow.length; i++) {
    const ms = new Date(inWindow[i].at).getTime() - new Date(inWindow[i-1].at).getTime();
    if (ms >= 300000 && ms < 3600000) sub.push({ target, ms, from: `${inWindow[i-1].file}:${inWindow[i-1].step ?? inWindow[i-1].stage}`, to: `${inWindow[i].file}:${inWindow[i].step ?? inWindow[i].stage}` });
  }
}
for (const g of sub.sort((a, b) => b.ms - a.ms).slice(0, 10)) console.log(`${g.target}\t${(g.ms/60000).toFixed(1)} min\t(${g.from} -> ${g.to})`);
EOF
node /tmp/gaps-within-build.mjs
```
