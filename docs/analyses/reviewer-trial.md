# Reviewer trial, nine stories (effort medium vs the effort-high baseline)

- Data as of `552eabb` (`origin/fx/REQ-020/integration`, PR #60, 2026-12-12) and `49cbb93` (`origin/fx/REQ-021/integration`, PR #65, 2026-12-12); the baseline is [review-findings.md](review-findings.md) (effort high, as of `f99e956`).
- Sources: `origin/fx/REQ-020/integration:.factory/state/steps.jsonl` and `runs.jsonl`, and `origin/fx/REQ-021/integration:.factory/state/steps.jsonl` and `runs.jsonl` (read with `git show`, read-only); the baseline file for the effort-high side. All costs are USD (`cost_reported`, equal to `cost_computed` in these records); durations are `duration_ms`.
- Purpose: nine of the ten stories of the W1 reviewer trial ([W1 review](../bootstrap/reviews/W1.md), decision 4: "try the reviewer at effort medium on 10 stories and compare findings and cost"). **These 9 stories are a partial sample of the 10-story trial, not the trial's result.** **Data only, no recommendation.**

## The trial

REQ-020/S-1 to S-6 (lot 2.1, kernel follow-ups) and REQ-021/S-1 to S-3 (lot 2.2, agent prompt text in templates and the prompt cache TTL), reviewed at **effort medium** on model `claude-opus-5-5` (`runs.jsonl` `effort` and `models` fields; 12/12 review runs medium). All nine stories landed. The loop ran `main`'s kernel (PR #60 body; PR #65 body: "The loop ran `main`'s kernel, so none of the new behaviour was used mid-lot").

## Per story

| Story | Review runs (errors) | Review cost USD | Review durations (s) | Findings (class, severity) | What became of each | Fix-round runs | Fix-round cost USD | Landed |
|---|---|---|---|---|---|---|---|---|
| REQ-020/S-1 | 2 (0) | 0.6447 | 67.9, 55.4 | 1: fix, low | fixed in the fix round | 2 | 0.2150 | yes |
| REQ-020/S-2 | 1 (0) | 0.4467 | 83.6 | 0 | — | 0 | 0.00 | yes |
| REQ-020/S-3 | 1 (0) | 0.3359 | 75.6 | 0 | — | 0 | 0.00 | yes |
| REQ-020/S-4 | 2 (0) | 0.7848 | 85.4, 67.6 | 1: fix, low | fixed in the fix round | 2 | 0.2715 | yes |
| REQ-020/S-5 | 1 (0) | 0.6212 | 104.8 | 2: fix medium, fix low | both fixed in the fix round | 2 | 0.2958 | yes |
| REQ-020/S-6 | 2 (1) | 1.0662 | 68.0 (error), 103.9 | 0 | — | 0 | 0.00 | yes |
| REQ-021/S-1 | 1 (0) | 0.7225 | 92.8 | 1: fix, medium | fixed in the fix round | 2 | 0.3163 | yes |
| REQ-021/S-2 | 1 (0) | 0.6419 | 77.0 | 2: fix low, fix low | both fixed in the fix round | 7 | 1.9557 | yes |
| REQ-021/S-3 | 1 (0) | 0.3101 | 35.6 | 0 | — | 0 | 0.00 | yes |
| **Total** | **12 (1)** | **5.5741** | median 76.3, p90 102.8, max 104.8 | **7: 0 high, 2 medium, 5 low** | 7 fixed, 0 disputed, 0 advisory | **15** | **3.0543** | 9/9 |

- S-6's first review run has `status: error` (cut by the subscription usage limit; the story holds a `paused` step before the review, then resumed with `fx story run`); its cost (0.4330) is counted, as in the baseline convention ("errors included where a run cost tokens"). Success-only review cost: 3.4666.
- The fix round of each REQ-020 story with findings is one `review_red` run (test author proves the findings) then one `review_fixed` run (developer): durations 16.7 + 10.3 (S-1), 21.3 + 14.2 (S-4), 27.4 + 16.9 (S-5) seconds.
- S-4 also holds a dispute — but in the red phase, before the review (`dispute` then `ruling: accepted`, steps at 18:33Z); it is not a dispute of a review finding. No review finding was disputed in this trial.
- REQ-021/S-1's fix round is one `review_red` run (25.0 s, 0.2067 USD) then one `review_fixed` run (28.7 s, 0.1096 USD).
- REQ-021/S-2's fix round took three attempts: the first two ended in a `review_red_failed` defect (`PROOF_STILL_FAILS`, cause `test`: the test author added its failing assertions inside existing `it` titles, which `roundResults` (`src/story/fix.ts`) does not count as new — PR #65's W2 finding 1), each followed by a discard and a `diagnose` run (verifier, effort high, 0.6479 USD in total); a `retry --cause test` repeated the first failure, and after a Notes amendment (`b79e369`) a `retry --cause spec` made the third attempt succeed, which fixed both findings.
- S-2's fix-round figures under this file's method (`review_red` and `review_fixed` runs only): 7 runs, 1.9557 USD — the six `review_red` runs 1.8246 USD (36.1 to 51.9 s each) and the `review_fixed` run 0.1311 USD (29.8 s). PR #65's body counts the two `diagnose` runs in the fix round (9 runs, 2.60 USD for S-2; 11 runs, 2.92 USD for the lot); the run-level components agree exactly (test author 7 runs 2.0313 USD, developer 2 runs 0.2408 USD, diagnose 2 runs 0.6479 USD).

## The seven findings

| Story | Severity | Class | Criterion | Title (shortened at 59 characters) | Outcome |
|---|---|---|---|---|---|
| REQ-020/S-1 | low | fix | REQ-020/S-1/AC-2 | A string continued by a backslash before a CRLF line ending… | fixed (fix round, then landed) |
| REQ-020/S-4 | low | fix | REQ-020/S-4/AC-3 | The choice of which records files to merge, and their local… | fixed (fix round, then landed) |
| REQ-020/S-5 | medium | fix | REQ-020/S-5/AC-3 | A deleted file under the request folder is listed again in … | fixed (fix round, then landed) |
| REQ-020/S-5 | low | fix | REQ-020/S-5/AC-2 | The amendment record is appended to amendments.jsonl before… | fixed (fix round, then landed) |
| REQ-021/S-1 | medium | fix | REQ-021/S-1/AC-4 | With an empty runner list the prompts drop the `## Test com… | fixed (fix round, then landed) |
| REQ-021/S-2 | low | fix | REQ-021/S-2/AC-2 | diagnosisPrompt with no problems ends with one more blank l… | fixed (fix round, after two failed attempts, then landed) |
| REQ-021/S-2 | low | fix | REQ-021/S-2/AC-2 | verdictPrompt with no items has one more blank line before … | fixed (fix round, after two failed attempts, then landed) |

- Classes: 7 `fix`, 0 `advisory`, 0 `unproven`. Mutation-proved: 0 (the baseline had 11 mutation-proved findings; none of these seven cites a mutation proof).
- Every story with findings has a `review_fixed` record after its `review` record and then a `landed` record; no `review_red_failed`, no `ruling_failed`, no defect after any review record in REQ-020. In REQ-021 the same holds except S-2, whose fix round took two `review_red_failed` defects (cause `test`) before its successful `review_red` and `review_fixed` records; no `ruling_failed` and no other defect after any review record.

## Comparison with the effort-high baseline

Baseline: [review-findings.md](review-findings.md) — 24 reviewed stories at effort high, same model `claude-opus-5-5`.

| Metric | Trial (medium, 9 stories) | Baseline (high, 24 stories) |
|---|---|---|
| Findings per story | 0.78 (7/9) | 3.21 (77/24) |
| Findings by severity | 0 high / 2 medium / 5 low | 7 / 39 / 31 |
| Findings by class | 7 fix / 0 unproven / 0 advisory | 59 / 0 / 18 |
| Review cost per story | 0.62 (5.5741/9) | 1.02 (24.55/24) |
| Fix-round cost per story | 0.34 (3.0543/9) | 0.49 (11.78/24) |
| Review cost per finding | 0.80 (5.5741/7) | 0.32 (24.55/77) |
| Fix-round cost per finding | 0.44 (3.0543/7) | 0.15 (11.78/77) |
| Review run duration | median 76.3 s, p90 102.8 s, max 104.8 s (12 runs) | median 189.0 s, p90 308.6 s, max 382.9 s (28 runs) |
| Reviews closed | 9/9 (7 findings closed in fix rounds) | 24/24 (18 advisory left open by design) |
| Disputes after review | 0 | 2 (REQ-015/S-4's fix round) |
| Defects after review | 2 (`review_red_failed` ×2, REQ-021/S-2's fix round) | 5 (`review_red_failed` ×3, `stuck` ×1, `ruling_failed` ×1) |

- Review-run durations of the trial, all 12 runs: 35.6, 55.4, 67.6, 67.9, 68.0, 75.6, 77.0, 83.6, 85.4, 92.8, 103.9, 104.8 s (success-only 11 runs: median 77.0 s, p90 103.9 s, max 104.8 s). The baseline's 28 high-effort runs: median 189.0 s, p90 308.6 s, max 382.9 s (review-findings.md "Totals").
- Per-finding costs: the trial spends 0.80 USD of review per finding found against 0.32 in the baseline, and 0.44 of fix round per finding against 0.15 — the medium runs are cheaper per story but each finding they do make costs more review time to produce, because there are far fewer of them on smaller stories.
- The trial's stories are lots 2.1 and 2.2 kernel work, a different lot and era from the baseline (see caveats).

## Context from the lot (PR #60 body, data)

- S-6 shipped `planCorrection` (`packages/kernel/src/story/correct.ts:40`), a pure decision under `src/story/**` with no unit test (CODE-004); the review at effort medium reported 0 findings for S-6; the mutation run (lot 88.47 %) finds `story/correct.ts` at 0 % (86 mutants, no coverage). PR #60's W2 finding 6 states this is "to weigh in the trial's conclusion".
- S-2's two red commits were squashed by hand (orchestrator's decision, PR #60 body "Hand correction"); the steps record shows `red -> defect -> discard -> red`.
- S-6 was paused at its review by the usage limit and resumed with `fx story run`; nothing lost (PR #60 body).

## Context from lot 2.2 (PR #65 body, data)

- S-1's red was refused once by the red gate (`RED_TYPECHECK`, two implicit `any` in `template.test.ts`); the test author fixed it in its second run; not a defect (PR #65 body).
- S-2's two failed fix-round attempts — `roundResults` (`src/story/fix.ts`) drops tests whose title already exists, so the round counted no new test; a `retry --cause test` repeated the failure, and a Notes amendment (`b79e369`, `fx spec amend`) plus a `retry --cause spec` made the third attempt succeed — are PR #65's W2 finding 1.
- S-2 stopped with `COST_CAP_REACHED` one developer run (0.13 USD) before landing, work done, worktree clean; the user approved raising the story cap to 6 for it (`7538c01`), reset to 5 once S-2 had landed (`9d255e4`) (PR #65 body, its W2 findings 2 and 3).
- The three findings of lot 2.2 are all cases where the byte-for-byte rule failed on inputs with an empty optional part (no runners, no problems, no items); the ACs and their fixtures set every optional part, so the review found them, not the AC tests (PR #65 body, its W2 finding 4).
- S-3 is a small pure-setting story with no finding (PR #65 body).

## Caveats

- 9 of the trial's 10 stories — a partial sample, not the trial's result (the remaining story is not run yet as of `49cbb93`).
- All six stories are kernel code, and smaller than the average W1 story (PR #60 body).
- Three of the six stories (S-2, S-3, S-6) have no findings at all.
- All three lot 2.2 stories are kernel code; S-3 is a small pure-setting story with no finding (PR #65 body), so four of the nine stories have no findings at all.
- The baseline is effort **high** on the 24 reviewed stories of lots 1.4 (REQ-012), 1.5 (REQ-013), 2.0a (REQ-015) and 2.0b (REQ-016); the trial is effort **medium** on lots 2.1 and 2.2 kernel work. The two sides differ in story size and era, not only in effort.
- One review run was cut by the usage limit (S-6); its cost is included per the baseline convention.

## Appendix — commands

```text
# state records of the lot branches (read-only)
git fetch origin
git show origin/fx/REQ-020/integration:.factory/state/steps.jsonl > /tmp/steps.jsonl
git show origin/fx/REQ-020/integration:.factory/state/runs.jsonl  > /tmp/runs.jsonl
git show origin/fx/REQ-021/integration:.factory/state/steps.jsonl > /tmp/steps-021.jsonl
git show origin/fx/REQ-021/integration:.factory/state/runs.jsonl  > /tmp/runs-021.jsonl
# per-story review runs (cost, duration, status, effort, model) and findings from the review step records:
python3 (filter target REQ-020*, REQ-021*; step review/review_red/review_fixed; sum cost_reported; duration_ms/1000; collect findings)
```

Figures recomputed from the records above; the baseline figures are quoted from review-findings.md.
