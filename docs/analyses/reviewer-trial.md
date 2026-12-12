# Reviewer trial, first six stories (effort medium vs the effort-high baseline)

- Data as of `552eabb` (`origin/fx/REQ-020/integration`, PR #60, 2026-12-12); the baseline is [review-findings.md](review-findings.md) (effort high, as of `f99e956`).
- Sources: `origin/fx/REQ-020/integration:.factory/state/steps.jsonl` and `runs.jsonl` (read with `git show`, read-only); the baseline file for the effort-high side. All costs are USD (`cost_reported`, equal to `cost_computed` in these records); durations are `duration_ms`.
- Purpose: the first six stories of the W1 reviewer trial ([W1 review](../bootstrap/reviews/W1.md), decision 4: "try the reviewer at effort medium on 10 stories and compare findings and cost"). **These 6 stories are a partial sample of the 10-story trial, not the trial's result.** **Data only, no recommendation.**

## The trial

REQ-020/S-1 to S-6 (lot 2.1, kernel follow-ups), reviewed at **effort medium** on model `claude-opus-5-5` (`runs.jsonl` `effort` and `models` fields; 9/9 review runs medium). All six stories landed. The loop ran `main`'s kernel (PR #60 body).

## Per story

| Story | Review runs (errors) | Review cost USD | Review durations (s) | Findings (class, severity) | What became of each | Fix-round runs | Fix-round cost USD | Landed |
|---|---|---|---|---|---|---|---|---|
| REQ-020/S-1 | 2 (0) | 0.6447 | 67.9, 55.4 | 1: fix, low | fixed in the fix round | 2 | 0.2150 | yes |
| REQ-020/S-2 | 1 (0) | 0.4467 | 83.6 | 0 | — | 0 | 0.00 | yes |
| REQ-020/S-3 | 1 (0) | 0.3359 | 75.6 | 0 | — | 0 | 0.00 | yes |
| REQ-020/S-4 | 2 (0) | 0.7848 | 85.4, 67.6 | 1: fix, low | fixed in the fix round | 2 | 0.2715 | yes |
| REQ-020/S-5 | 1 (0) | 0.6212 | 104.8 | 2: fix medium, fix low | both fixed in the fix round | 2 | 0.2958 | yes |
| REQ-020/S-6 | 2 (1) | 1.0662 | 68.0 (error), 103.9 | 0 | — | 0 | 0.00 | yes |
| **Total** | **9 (1)** | **3.8995** | median 75.6, p90 104.1, max 104.8 | **4: 0 high, 1 medium, 3 low** | 4 fixed, 0 disputed, 0 advisory | **6** | **0.7823** | 6/6 |

- S-6's first review run has `status: error` (cut by the subscription usage limit; the story holds a `paused` step before the review, then resumed with `fx story run`); its cost (0.4330) is counted, as in the baseline convention ("errors included where a run cost tokens"). Success-only review cost: 3.4666.
- The fix round of each story with findings is one `review_red` run (test author proves the findings) then one `review_fixed` run (developer): durations 16.7 + 10.3 (S-1), 21.3 + 14.2 (S-4), 27.4 + 16.9 (S-5) seconds.
- S-4 also holds a dispute — but in the red phase, before the review (`dispute` then `ruling: accepted`, steps at 18:33Z); it is not a dispute of a review finding. No review finding was disputed in this trial.

## The four findings

| Story | Severity | Class | Criterion | Title (shortened at 59 characters) | Outcome |
|---|---|---|---|---|---|
| REQ-020/S-1 | low | fix | REQ-020/S-1/AC-2 | A string continued by a backslash before a CRLF line ending… | fixed (fix round, then landed) |
| REQ-020/S-4 | low | fix | REQ-020/S-4/AC-3 | The choice of which records files to merge, and their local… | fixed (fix round, then landed) |
| REQ-020/S-5 | medium | fix | REQ-020/S-5/AC-3 | A deleted file under the request folder is listed again in … | fixed (fix round, then landed) |
| REQ-020/S-5 | low | fix | REQ-020/S-5/AC-2 | The amendment record is appended to amendments.jsonl before… | fixed (fix round, then landed) |

- Classes: 4 `fix`, 0 `advisory`, 0 `unproven`. Mutation-proved: 0 (the baseline had 11 mutation-proved findings; none of these four cites a mutation proof).
- Every story with findings has a `review_fixed` record after its `review` record and then a `landed` record; no `review_red_failed`, no `ruling_failed`, no defect after any review record in REQ-020.

## Comparison with the effort-high baseline

Baseline: [review-findings.md](review-findings.md) — 24 reviewed stories at effort high, same model `claude-opus-5-5`.

| Metric | Trial (medium, 6 stories) | Baseline (high, 24 stories) |
|---|---|---|
| Findings per story | 0.67 (4/6) | 3.21 (77/24) |
| Findings by severity | 0 high / 1 medium / 3 low | 7 / 39 / 31 |
| Findings by class | 4 fix / 0 unproven / 0 advisory | 59 / 0 / 18 |
| Review cost per story | 0.65 (3.8995/6) | 1.02 (24.55/24) |
| Fix-round cost per story | 0.13 (0.7823/6) | 0.49 (11.78/24) |
| Review cost per finding | 0.97 (3.8995/4) | 0.32 (24.55/77) |
| Fix-round cost per finding | 0.20 (0.7823/4) | 0.15 (11.78/77) |
| Review run duration | median 75.6 s, p90 104.1 s, max 104.8 s (9 runs) | median 189.0 s, p90 308.6 s, max 382.9 s (28 runs) |
| Reviews closed | 6/6 (4 findings closed in fix rounds) | 24/24 (18 advisory left open by design) |
| Disputes after review | 0 | 2 (REQ-015/S-4's fix round) |
| Defects after review | 0 | 5 (`review_red_failed` ×3, `stuck` ×1, `ruling_failed` ×1) |

- Review-run durations of the trial, all 9 runs: 55.4, 67.6, 67.9, 68.0, 75.6, 83.6, 85.4, 103.9, 104.8 s (success-only 8 runs: median 79.6 s, p90 104.2 s, max 104.8 s). The baseline's 28 high-effort runs: median 189.0 s, p90 308.6 s, max 382.9 s (review-findings.md "Totals").
- Per-finding costs: the trial spends 0.97 USD of review per finding found against 0.32 in the baseline, and 0.20 of fix round per finding against 0.15 — the medium runs are cheaper per story but each finding they do make costs more review time to produce, because there are far fewer of them on smaller stories.
- The trial's stories are lot 2.1 kernel follow-ups, a different lot and era from the baseline (see caveats).

## Context from the lot (PR #60 body, data)

- S-6 shipped `planCorrection` (`packages/kernel/src/story/correct.ts:40`), a pure decision under `src/story/**` with no unit test (CODE-004); the review at effort medium reported 0 findings for S-6; the mutation run (lot 88.47 %) finds `story/correct.ts` at 0 % (86 mutants, no coverage). PR #60's W2 finding 6 states this is "to weigh in the trial's conclusion".
- S-2's two red commits were squashed by hand (orchestrator's decision, PR #60 body "Hand correction"); the steps record shows `red -> defect -> discard -> red`.
- S-6 was paused at its review by the usage limit and resumed with `fx story run`; nothing lost (PR #60 body).

## Caveats

- 6 of the trial's 10 stories — a partial sample, not the trial's result (the remaining 4 stories are not run yet as of `552eabb`).
- All six stories are kernel code, and smaller than the average W1 story (PR #60 body).
- Three of the six stories (S-2, S-3, S-6) have no findings at all.
- The baseline is effort **high** on the 24 reviewed stories of lots 1.4 (REQ-012), 1.5 (REQ-013), 2.0a (REQ-015) and 2.0b (REQ-016); the trial is effort **medium** on lot 2.1 kernel follow-ups. The two sides differ in story size and era, not only in effort.
- One review run was cut by the usage limit (S-6); its cost is included per the baseline convention.

## Appendix — commands

```text
# state records of the lot branch (read-only)
git fetch origin
git show origin/fx/REQ-020/integration:.factory/state/steps.jsonl > /tmp/steps.jsonl
git show origin/fx/REQ-020/integration:.factory/state/runs.jsonl  > /tmp/runs.jsonl
# per-story review runs (cost, duration, status, effort, model) and findings from the review step records:
python3 (filter target REQ-020*, step review/review_red/review_fixed; sum cost_reported; duration_ms/1000; collect findings)
```

Figures recomputed from the records above; the baseline figures are quoted from review-findings.md.
