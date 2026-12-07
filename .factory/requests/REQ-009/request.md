---
format: 1
id: REQ-009
type: feature
title: Disputes
wave: W1
components: [kernel]
rules: [CODE-002, CODE-003, CODE-004, TST-001, TST-002, TST-004, TST-005]
---
## Need
At L1 the developer cannot touch tests, so a wrong test today means a stuck story, a defect and a human `fx story retry`, which resets the L1 → L2 counter. W0 had three such wrong tests in 26 stories (W0 review, finding 3). ADR-0011 point 6: the developer returns an evidenced dispute, the test author decides, only the test author fixes the test, through a new red commit, and beyond 2 disputes on a story a human decides. Lot 1.3a, first part of lot 1.3, before the review step (`docs/bootstrap/reviews/W0.md` section 6).

## Scope
- Reading the dispute and ruling files (`docs/bootstrap/02-spec-format.md`, Agent output files; ADR-0064).
- Dispute records, the limit of 2 per story, and the fingerprints after an accepted ruling.
- Commit order with dispute commits.
- The green step stops on a dispute.
- `fx story arbitrate`: the test author rules and, when it accepts, fixes the test.
- `fx story run` goes through disputes and resumes after a crash.

## Out of scope
- Arbitration by the independent verifier (ADR-0011 allows it; W1 keeps the test author, lot 1.4 brings the verifier for diagnoses).
- Disputes during the review fix round (REQ-011).

## Stories
- S-1 — Read dispute and ruling files
- S-2 — Dispute records and their limit
- S-3 — Commit order with dispute commits
- S-4 — The green step stops on a dispute
- S-5 — The test author arbitrates
- S-6 — fx story run goes through disputes

## Notes
Depends on REQ-006, REQ-007 (playbooks: the developer's `Disputes` section and the test author's `Arbitrating a dispute` section) and REQ-008. New step records in `steps.jsonl`: `dispute` with `n` (1, 2, …) and the dispute's fields (`test`, `title`, `criterion`, `claim`, `evidence`); `ruling` with `n`, `verdict`, `reason`, and, when accepted, `fingerprints` of every file under the component's `test/` folder. New defect kinds: `dispute_limit`, `ruling_failed`. The output files live in `.fx/` of the story worktree, which `fx story start` adds to the repository's `info/exclude` next to `node_modules` and `.vitest`; the script deletes each file after reading it. A disputed story's uncommitted code is discarded (with a `discard` record) before arbitration, so that the test author never sees an implementation (ADR-0011).
