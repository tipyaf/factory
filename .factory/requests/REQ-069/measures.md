# REQ-069 — the measure of the new review

Kept beside the request, so that `request.md` keeps its gated text. The gate of S-2 does not read this file: it computes its answer from the records of the comparison.

## 2026-12-26: comparison `20261226T175827Z-d8ef8929`

One run on the three cases of the set (`review-set` f78551f9: pull requests 195, 199 and 212), all of kind `code`, 12 high or medium defects.

| | New review | Today's review |
|---|---|---|
| High or medium defects found | 4 of 12 | 1 of 12 |
| False findings, most in one case | 0 | 0 |
| Cost, USD | 15.63 | 8.13 |

- **Threshold** (`review.gate`: `min_found` 0.3, `max_false` 1): reached, with no margin. One defect fewer is 3 of 12, a share of 0.25, and the threshold is not reached.
- **Decision of the user, 2026-12-26**: "Oui, il compte" (yes, it counts). The new review found one part only of the defect K11 of the case of PR 195: the private keys with their header lines, not the two other forms of secret that K11 names. The label of the comparison stands. Before the answer, the user was told that the threshold is reached exactly, that it is 3 of 12 without this label, and 4 of 14 (0.286) with the stricter rule for the labels that the request sets for the next measures.
- **Second condition**, at least as many high and medium defects found as today's review on the same cases: met, 4 against 1. The defects of both sides were labelled by one fresh agent that was not told which review a finding came from.
- **What it does not say**: one run on three cases shows no spread; no change of documents was measured, so the gate stays closed for them.
