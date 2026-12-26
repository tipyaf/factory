---
format: 1
request: REQ-069
---
## Modules
This request adds to the modules of REQ-068 and REQ-070. Pure functions are in `src/check`, the thin modules in `src/loop`.

**The merge** (S-2)
- `src/check/review-gate.ts` (new): the setting, the answer of the gate.
- `src/loop/review-gate.ts` (new): reads the setting from `main`, the records and the commits.

**The kept GO** (S-1)
- `src/check/review-join.ts` (new): the comparison of two heads, the lines of a joined state record.
- `src/loop/review-join.ts` (new): proves what a join of `main` holds, runs the proofs again, adds the entry.

**The correction** (S-3)
- `src/check/review-correct.ts` (new): what each agent gets, and what its file of answers is worth.
- `src/loop/review-correct.ts` (new): the worktree, the two runs, the checks, the commits.

## Interfaces
- `replayProofs` — as in the architecture of REQ-070
- `stateNow` — as in the architecture of REQ-068
- `record` — as in the architecture of REQ-068
- `PullRequest` — as in the architecture of REQ-068
- `journal` — as in the architecture of REQ-068; this request adds the kind `kept`
- `fx review` — as in the architecture of REQ-068; this request adds `keep` (S-1), `gate` (S-2) and `correct` (S-3)
- `review.gate` — as in the architecture of REQ-070; this request gives it its effect
- `comparison` — as in the architecture of REQ-070
- `answerProblems` — as in the architecture of REQ-068
- `findingPrint` — as in the architecture of REQ-068
- `kept entry` — line of the journal, `{ from, head, main, joined, replays }`; `joined` lists the state records joined by hand. Only a GO is kept, never a DECIDED-BY-USER.
- `gateAnswer` — `(input: { setting: unknown, comparisons: readonly comparison[], version: { text, schema, model, effort }, state: ReviewResult | { none: string }, record: record | undefined, kept: kept entry | undefined, join: { joined } | { fault } | undefined, head: string }) => { readonly answer: "closed" | "pass" | "refused"; readonly why: string }`, pure. `fx review gate --pr <n> --head <sha>` prints `REVIEW GATE <answer> <why>` as its only line, with exit code 0 for `pass` alone.
- `recordJoinFault` — `(ours: Buffer | undefined, theirs: Buffer | undefined, joined: Buffer) => string | undefined`, pure: why a joined state record is not exactly the lines of both sides, each in its order.
- `joinFault` — `(root, from: string, head: string) => Promise<{ readonly joined: readonly string[] } | { readonly fault: string }>`, io, git objects only: whether the commits between two heads are automatic merges of `main`, but for state records that `recordJoinFault` accepts. An error of git is a fault.
- `sameChange` — `(before, after) => string | undefined`, pure: why two heads do not hold the same change. `before` and `after` are `ReadonlyMap<path, { kind, added: readonly string[], removed: readonly string[] }>`; the lines of a `record` are left to `recordJoinFault`.
- `correctionPlan` — `(input: { open, files: readonly ReviewFile[], head: readonly string[] <every path of the head>, components: readonly { id, path }[], stories: ReadonlyMap<criterion, path> }) => { readonly tests: readonly string[]; readonly may_pass: readonly string[]; readonly developer: readonly string[]; readonly stories: readonly string[]; readonly writable: readonly string[] } | { readonly problems }`, pure.
- `runCorrection` — `(root, pr, head, options, ports) => Promise<CorrectionOutcome>`, io: a new worktree on the branch of the pull request, the test author, then the developer, then the checks, the commit, and the answers in the journal.
- `CorrectionOutcome` — to write before the architecture gate, with the `options` of `runCorrection`.

## Data changes
- The journal of REQ-068 gets the kind `kept`.

## Stories
### S-1 — Keep a GO when only `main` was joined, state records included, proved by script
Component: kernel
Depends on: none
Interfaces: kept entry, recordJoinFault, joinFault, sameChange, replayProofs, stateNow, record, PullRequest, journal, fx review
Predicted files:
- packages/kernel/src/check/review-join.ts
- packages/kernel/src/loop/review-join.ts
- packages/kernel/src/cli/commands/review.ts

### S-2 — Let the merge ask for the record of a review, closed until the threshold is decided and reached
Component: kernel
Depends on: S-1
Interfaces: review.gate, gateAnswer, kept entry, joinFault, comparison, record, stateNow, journal, fx review
Predicted files:
- packages/kernel/src/check/review-gate.ts
- packages/kernel/src/loop/review-gate.ts
- packages/kernel/src/cli/commands/review.ts

### S-3 — Correct a refused pull request with a new developer run
Component: kernel
Depends on: none
Interfaces: correctionPlan, runCorrection, answerProblems, PullRequest, journal, findingPrint, fx review
Predicted files:
- packages/kernel/src/check/review-correct.ts
- packages/kernel/src/loop/review-correct.ts
- packages/kernel/playbooks/prompts/review-tests.md
- packages/kernel/playbooks/prompts/review-correction.md
- packages/kernel/src/cli/commands/review.ts

## Decisions
- D-1 — A GO is kept when each new commit is the automatic merge of `main`, computed again with `git merge-tree` in an empty repository of its own, so that no file of attributes changes it: a line resolved by hand gives another tree. State records alone may differ, when they hold exactly the lines of both parents; the proof is made by the kernel of `main`, and made again by `gate` (cites: CODE-002)
- D-2 — A correction works on the branch of an open pull request of this repository only, in a new worktree, tests first and by another agent than the code (cites: TST-004, ADR-0068)
- D-3 — The commit of a correction and its message hold no finding: they are public (cites: ADR-0068)

## Risks
- **The measure of REQ-070 can fail the threshold.** Then S-2 is not built.
- The command `gate` exists before the merge script asks for it; until the second pull request nothing changes for the merge.
