---
format: 1
id: REQ-025
type: improvement
title: Stuck detection and record gaps
wave: W2
components: [kernel]
rules: [CODE-002, CODE-003, CODE-004, TST-001, TST-004, TST-005]
---
## Need
The W1 review left the kernel's stuck detection as an attempt cap and the state records with gaps; the W2 findings inventory names them (`docs/bootstrap/reviews/W2-findings.md`, "Stuck-detection thresholds; records gaps…", PR #42), with two older findings of the same kind. `docs/analyses/stuck-detection-data.md` holds the measured records, `docs/analyses/stuck-sources.md` what the design already fixes, `docs/analyses/lot-2-5-scope.md` the seven candidates this request keeps as six stories (re-checked against `main` at `f50c971`, after lots 2.3b and 2.4).

- **No threshold.** The loop flags a story stuck only by an attempt cap (`ATTEMPTS = 2` in the step loops, `max_green_runs` in `.factory/project.yaml`). ADR-0028 fixes the method for alerts, a deviation from the recent median of the same agent and stage, computed by script, a sample of about 10 runs, one alert per cause, never stopping work, and leaves the values to the data (`docs/design/14-open-decisions.md`: "Calibrated from wave-1 data").
- **No error reason.** `runs.jsonl` holds 33 `error` runs of 473 (at `f50c971`) and none says why: the causes quoted in the analyses come from override reasons and pull request bodies. The parser already sees a usage-limit refusal, an API error code and the result text, and keeps none of it.
- **No `verify` step records.** The 98 verifier runs of the specs gates (at `f50c971`) appear in `runs.jsonl` and `gates.jsonl` only; `steps.jsonl` has no `verify` record, so the time a story spent in its specs gate is invisible to the step records.
- **`discard` records hold no reason**: 14 records on 11 stories carry the discarded `paths` only, whether they were leftovers of an interrupted run or a failed fix round's review commit taken back.
- **The actor is not recorded.** All 21 overrides carry `by: yannickb`, the git user; nothing tells the user's override from the orchestrator's.
- **`fx check debt` says nothing about stories with no review.** It prints "0 advisory findings" for a request whose stories had no review, which is the decided case of a `kind: tests` story (W2 findings, PR #26 finding 3 and PR #28 finding 5).
- **Toolchain.** `eslint .` and the temp workspace of the toolchain tests take in `.claude/worktrees/`: a main checkout with Claude Code session worktrees fails `pnpm lint` and two toolchain tests (PR #73 finding 3, lot 2.5 by the orchestrator's decision of 2026-12-13). CI is not affected.

## Scope
- Per-step stuck thresholds computed from the run records, by the ADR-0028 method; a run past its threshold appends one alert step record, and never stops the run (S-1).
- The error reason of a failed run in `runs.jsonl` (S-2).
- A `verify` step record for every specs-gate verifier run, and a reason on every `discard` record (S-3).
- The actor of an override and of a hand correction, from an environment marker the orchestrator sets (S-4).
- `fx check debt` names the stories that had no review, test-only or not (S-5).
- `eslint .` leaves `.claude/worktrees/` out, and the toolchain tests' temp workspace too (S-6; the workspace is test support, with no AC of its own).

## Out of scope
- Stopping a story on a threshold: ADR-0028 says an alert never stops work. The attempt caps (`ATTEMPTS`, `max_green_runs`) stay the stuck stop; thresholds are alerts. A threshold that stops work needs a decision of its own.
- A threshold file kept in the repository: S-1 computes each threshold from the records at the moment of the run, so no committed value can go stale or be tuned by hand.
- ADR-0028's delivery of an alert (immediate or in the daily digest, its proposed solutions, its entry in the improvement backlog: ADR-0028 lines 10 and 11, and the `Alert` entity of `docs/design/13-data-model.md`): S-1 records the alert step only. No lot of the W2 plan names the delivery; it needs the records in the database (from W3, `docs/bootstrap/02-spec-format.md`), so it waits for a later request, to be placed at the W2 review.
- Thresholds on cost, tokens or re-reads (ADR-0028 lists them): the data in `stuck-detection-data.md` measures duration and turns; the others wait for a request that measures them.
- A threshold per request type: run records carry no request type. S-1 groups by agent and step.
- An error reason for runs recorded before this request, and the raw outputs (`.factory/state/raw/`, git-ignored): the reason field is the committed evidence.
- A `verify` record for a verifier run that never started (engine refused before running: no run record exists either), and the `VERDICT_INVALID` retry of the specs gate (W2 findings, PR #65 finding 8).
- `fx runs report` findings with no lot (request filter, specs-gate runs in the mix, W2 findings lines 27 and 28).
- The test-only stories' cost estimate (W2 findings, PR #28 finding 2) and the other `open` findings the scope analysis lists as out of lot 2.5.

## Stories
- S-1 — A run past its threshold raises one alert
- S-2 — A failed run records its reason
- S-3 — Verify runs and discards are recorded
- S-4 — Overrides and corrections name their actor
- S-5 — fx check debt names the stories with no review
- S-6 — eslint leaves the session worktrees out

## Notes
Lot 2.5, the second lot built by `fx request run` (lot 2.4 was the first). Six stories, all code, within ADR-0056's three to eight and the plan's "about 6". The seven candidates of the scope analysis became six: its c3 (`verify` step records) and c4 (discard reasons) change the same module and share one story (S-3).

The toolchain row (c7) is one story, and honest about a gap: `createTempWorkspace` is test support under `packages/kernel/test/`. A code story's developer cannot write there (the test files are fingerprinted at the red commit), and the red gate demands that every test of a code story fails before its code, so a support change made in the red commit cannot be proved by a story test; a tests-only story needs behaviour that holds on the current code (the specs gate refused this one). S-6 therefore carries the ESLint change as its one AC and the support change as test-author work named in its Notes, proved by the two toolchain tests that failed, not by an AC. The orchestrator may prefer a hand correction; the specs PR asks.

Order. `fx request run` runs the stories in dependency order. S-3 depends on S-1 (both change `story/steps.ts`) and S-4 on S-3 (both change `cli/commands/gate.ts`); the other three are independent.

Constants of S-1 (`measure/thresholds.ts`): sample of at least 10 runs (ADR-0028), the last 30 successful runs of the agent and step, threshold = median + 4 × max(MAD, median / 2). Calibrated on the records on `main` at `f50c971` (473 runs), measured with a script over `runs.jsonl` (run by run, each run against the 30 runs before it): 19 of 734 comparisons raise an alert (2.6 %); on the records of lots 1.x to 2.0 only (`REQ-006` to `REQ-019`, 322 runs): 13 of 472 (2.8 %). The same method with 3 × max(MAD, median / 10) raised 77 of 734 (10.5 %), too many to call an alert "a strong anomaly"; 4 × max(MAD, median / 2) is the first setting that keeps the share under 3 %. The sample is small and the constants are the method's, not hand-tuned per step: a change of them is a change of the method, decided with the data of a later lot.

The actor convention (S-4) lives outside the kernel: whoever drives the loop sets `FX_ACTOR` to `user` or `orchestrator` in the environment of its `fx` commands; records before this request stay unmarked, as the 21 existing overrides.

Integration tests build their repositories with `withStoryRepo`, `fakeClaude`, `fx`, `jsonLines` and `appendLine` of `packages/kernel/test/support/story-repo.ts`; fixture stories use `REQ-010`, which is reserved. `fakeClaude` plays a run's `output` file from `packages/kernel/test/fixtures/claude-code/` (`success-2.1.307.jsonl`: 2 237 ms, 1 turn; `usage-limit-2.1.307.jsonl`; `auth-error-2.1.307.jsonl`; `success-2.1.307-cut.jsonl`).

The red gate demands that every test naming an AC of a code story fails before its code (`RED_NOT_FAILING`): a rejection case that already holds today (no `actor` key without `FX_ACTOR`, no `verify` record without a verifier, a file still linted) shares its test with an assertion that does not.

The loop runs the main checkout's kernel, so none of these stories applies to this request's own build. Fail-before-code: each story's `Notes` say how each AC fails today on `main` at `f50c971`.
