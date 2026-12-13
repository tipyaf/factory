# Provenance of seven REQ-024 specs-gate records (merge `30117c4`)

- What this file answers: seven `gates.jsonl` records and seven `runs.jsonl` records of REQ-024's specs gates entered `main` through the content of the merge commit `30117c4` (PR #77), not through a branch commit. What evidence says they are genuine, what it does not prove, and what was lost. No record is changed, moved or deleted by this note (the state files are append-only).
- Written 2026-12-13, audit correction FIX-11, read at `d842ec4` (`origin/main`). Sources: git objects, `.factory/state/gates.jsonl` and `runs.jsonl` on `main`, and the coordination log `factory-coord.md` (a file outside the repository, kept by the agents and the orchestrator; its `[local]` lines were written by the Local-Agent that made the merge).

## The finding

`30117c4` merges `origin/main` (second parent `f95c7fc`) into `local/req-024-specs` (first parent `d4a6392`). Its subject says the state records were "resolved as the union of both sides … incl. the 19:24-19:25Z quota-window records". Compared with the union of the two parents' files (`comm -13` on sorted lines):

| File | Parent 1 | Parent 2 | Union | Merge result | Records in neither parent |
|---|---|---|---|---|---|
| `gates.jsonl` | 266 | 254 | 268 | 275 | **7** |
| `runs.jsonl` | 442 | 436 | 450 | 457 | **7** |

No record of either parent was lost and none is duplicated. The 14 added lines are the 7 specs gates and 7 verifier runs below. Reproduce:

```bash
for f in gates runs; do
  comm -13 <((git show 30117c4^1:.factory/state/$f.jsonl; git show 30117c4^2:.factory/state/$f.jsonl) | sort -u) \
           <(git show 30117c4:.factory/state/$f.jsonl | sort) | wc -l
done   # 7 7
```

| Story | Gate `at` | Result | Run id | Run status | Cost (USD) | Duration (ms) |
|---|---|---|---|---|---|---|
| S-1 | 19:24:23.156Z | pass | `run-20261213T192456456Z-0000` | success | 0.233032 | 32209 |
| S-2 | 19:25:05.116Z | fail | `run-20261213T192523435Z-0000` | error | 0.112964 | 17638 |
| S-3 | 19:25:23.579Z | fail | `run-20261213T192525438Z-0000` | error | 0 | 792 |
| S-4 | 19:25:25.560Z | fail | `run-20261213T192527037Z-0000` | error | 0 | 545 |
| S-5 | 19:25:27.159Z | fail | `run-20261213T192528567Z-0000` | error | 0 | 521 |
| S-6 | 19:25:28.693Z | fail | `run-20261213T192530247Z-0000` | error | 0 | 569 |
| S-7 | 19:25:30.373Z | fail | `run-20261213T192531730Z-0000` | error | 0 | 403 |

Total 0.345996 USD. They sit between the 14 records of the first gate pass (18:29Z–19:03Z, committed in `bb2e7bd`) and the 6 re-gate passes after the quota reset (21:30Z–21:36Z, committed in `dc4c67a`).

## What the evidence supports

1. **They were announced before the merge.** The log line of 2026-12-13T19:26:28Z (two hours before the merge, 21:21:54Z) states: the claude CLI hit the session limit mid-S-2 ("usage_limit_reached", 429, reset 21:30Z), S-3..S-7 were refused instantly at cost 0, S-1's gate passed at 19:24:56Z on the corrected content for 0.233 USD, and the six fail/error records stayed in the working tree of the worktree `factory-local-56`. Every figure matches the records: S-1 success 0.233032 USD; S-2 error after 17.6 s with 0.112964 USD; S-3..S-7 errors of 0.4–0.8 s at cost 0.
2. **The log line of 21:22:03Z declares the merge resolution**: the 6 quota-error records were "copied from factory-local-56's working tree so the honest history is committed", and the S-1 pass kept as valid. This matches the merge subject.
3. **The fingerprints are consistent with the committed files.** All 7 gate records carry `request.md` fingerprint `sha256:4bb6749d…` — the hash of `request.md` at `d4a6392` (the prose-fix commit, 2026-12-13T19:24:08Z), not the earlier `d304d769…` of `bb2e7bd`. Each story fingerprint also equals the hash of that story file at `d4a6392`. The gate records therefore were made on that content, 15 s or more after that commit — a time order a back-filled record would have had to reproduce.
4. **They follow the same pattern as the other gate records.** In every pair of a gate record and its verifier run, the run starts (`at − duration_ms`) 0.6–1.3 s after the gate record's `at`; the S-1 pass of 19:24Z has 1.1 s, like the 14 records of the first pass.
5. **The costs add up with what the log reported.** The 14 runs of the first pass sum to 3.182803 USD (log: 3.1828); the 6 re-gate runs to 1.204505 USD (log: 1.2045). The 7 runs here are the ones between them, which brings the 27 specs-gate runs of REQ-024 to 4.733304 USD, the figure of [run-costs.md](run-costs.md).
6. **Nothing was lost or duplicated** (table above), and every file still parses and sorts by `at`.

## What is not proven

- That the 7 records are the unmodified output of the kernel on `factory-local-56`: the only direct evidence of their origin is the Local-Agent's own log, written by the same agent that later copied them. No second source (kernel log, CI, raw stream) confirms them.
- **The raw logs are gone.** The `raw_ref` of every record points to `.factory/state/raw/<run_id>.jsonl`, a directory excluded from git (`.gitignore`). The raw logs of all 27 REQ-024 specs-gate runs (18:30Z–21:36Z) lived in the working trees of the worktrees `factory-local-56` and `factory-local-41`; both worktrees have been removed, and no file of those runs exists in the main checkout (`.factory/state/raw/`) or in `factory-local`. The records' tokens, costs and `error` statuses cannot be re-derived from the raw streams any more.
- The `error` status of S-3..S-7 (cost 0, 0.4–0.8 s) is read from the records and from the log's explanation (quota limit); no raw output confirms the 429 message.
- Whether the merge was made with a hand edit of the two JSONL files (as the log says: union by run id or target + `at`) or with a script is not recorded.

## Why it matters, and the rule

State records enter the history through the commit that makes them (ADR-0062: the specs-gate records are committed with the specs). Here 14 lines entered through conflict resolution, visible only in a commit subject. The records are consistent and no figure is wrong, but a reviewer reading either parent's diff would not see them. Rule for the next lots: **commit the gate and run records on the branch, in a commit of their own, before any merge; never add a record in a merge commit.** If a conflict on the state files is resolved as a union, the resolution may only keep lines already present on one parent.

Related: [run-costs.md](run-costs.md) (lot 2.4 row). The audit that found this also asked for a W2 finding in [W2-findings.md](../bootstrap/reviews/W2-findings.md); this note is the evidence file such a finding would cite.
