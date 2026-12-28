---
format: 1
request: REQ-069
---
## Modules
This request adds to the modules of REQ-068 and REQ-070. Pure functions are in `src/check`, the thin modules in `src/loop`.

**The kept GO** (S-1)
- `src/check/review-join.ts` (new): the comparison of two heads, the lines of a joined state record.
- `src/loop/review-join.ts` (new): proves what a join of `main` holds, runs the proofs again, adds the entry.
- `src/check/review-journal.ts`: knows the kind `kept`.
- `src/loop/review-inputs.ts`: the changed files of two commits with their kinds, computed inside `buildReview` today, become a function that it exports.

**The merge** (S-2)
- `src/check/review-gate.ts` (new): which comparisons count, whether the gate is open, its answer.
- `src/loop/review-gate.ts` (new): reads the setting from `main`, the records and the commits.
- `src/loop/review-compare.ts`: exports its readers of a comparison, of the section `review` and of the two sha256 of a version; no copy of them is made. Its readers of files take only a missing file for an absence.

## Interfaces
- `replayProofs` — as in the architecture of REQ-070, with the optional `install` that its code has
- `stateNow` — as in the architecture of REQ-068
- `record` — as in the architecture of REQ-070
- `PullRequest` — as in the architecture of REQ-068
- `ReviewPorts` — as in the architecture of REQ-070
- `scoreVersions` — as in the architecture of REQ-070
- `journal` — as in the architecture of REQ-070; this request adds the kind `kept`
- `fx review` — as in the architecture of REQ-070; this request adds `keep` (S-1) and `gate` (S-2). `createReviewCommand(ports: ReviewPorts, kernel?: <folder of the kernel that runs>) => Command`: without the second argument, the folder is the one of its own module.
- `review.gate` — as in the architecture of REQ-070; this request gives it its effect
- `comparison` — as in the architecture of REQ-070
- `kept entry` — line of the journal, of the kind `kept`: `{ from: <head of the last record>, head: <new head>, main: <commit of origin/main at the proof>, joined: readonly path[], replays: <as in REQ-070>, report: { name, sha256 } }`; `joined` is the sorted list of the state records joined by hand. Only a GO is kept, never a DECIDED-BY-USER.
- `keepGo` — `(root, asked: { pr: number, head: <sha> }, kernel: <folder>, ports: ReviewPorts) => Promise<{ readonly from: string; readonly joined: readonly path[] } | { readonly problems: readonly Problem[] }>`, io, in `src/loop/review-join.ts`: the whole of `fx review keep`.
- `changedFiles` — `(root, base: <commit>, head: <commit>) => Promise<{ readonly files: readonly { path, kind: code | document | record, change }[] } | { readonly problems }>`, io, in `src/loop/review-inputs.ts`: the changed files of `head` against `base`, with the kinds that `buildReview` gives them.
- `recordJoinFault` — `(ours: Uint8Array | undefined, theirs: Uint8Array | undefined, joined: Uint8Array) => string | undefined`, pure: why a joined state record is not exactly the lines of both sides, each in its order.
- `joinFault` — `(root, from: <sha>, head: <sha>) => Promise<{ readonly joined: readonly path[] } | { readonly fault: string }>`, io, git objects only: whether the commits between two heads are automatic merges of `main`, but for state records that `recordJoinFault` accepts. An error of git is a fault.
- `sameChange` — `(before, after) => string | undefined`, pure: why two heads do not hold the same change. `before` and `after` are `ReadonlyMap<path, { kind, added: readonly string[], removed: readonly string[], other: string | null }>`; `other` is the mode and the id of the new content when the diff of the file shows no line, as for a binary file, else null. The lines of a `record` are left to `recordJoinFault`.
- `joinProof` — `(root, from: <sha>, head: <sha>, reviewedBase: <sha>) => Promise<{ readonly joined: readonly path[] } | { readonly fault: string }>`, io, in `src/loop/review-join.ts`: `joinFault`, then `sameChange` on two changes: the one of `from` against `reviewedBase`, and the one of `head` against its merge base with `origin/main`. `reviewedBase` is the `envelope.merge_base` of the last record, the base that the review had: a base computed from the `origin/main` of now could leave out commits of the branch that `main` took since. `keep` and `gate` call it.
- `dueProofs` — `(records: readonly record[]) => readonly ReplayProof[]`, pure, in `src/check/review-join.ts`: the proofs, of purpose `correction`, that a kept head needs: one for each closed finding that has an accepted replay of purpose `finding`. `ReplayProof` is the type of `src/check/review-proof.ts`.
- `measureOf` — `(comparisons: readonly comparison[], version: { text_sha256, schema_sha256, model, effort }) => readonly comparison[]`, pure: the full comparisons of this version with the print and the `set_commit` of the newest one, the newest first; empty when there is none.
- `measured` — what the gate knows of one comparison: `{ comparison, all: <versions of scoreVersions over all its cases> | null, of_kind: <the same over the cases of the kind of the change> | null }`. Both are null when a run or a label is missing, and for a comparison outside `measureOf`, that is not counted.
- `gateAnswer` — `(input: { setting: <section review of main>, version: { text_sha256, schema_sha256, model, effort } | null, comparisons: readonly measured[], state: <stateNow for the head of the last record>, records: readonly record[] <all of the journal, in order>, kept: kept entry | undefined <the last one after the last record that names the head>, join: <answer of joinProof> | undefined, head: <sha> }) => { readonly answer: "closed" | "pass" | "refused"; readonly why: string }`, pure. `version` is null only when no threshold is decided. What could not be read is `refused` before this function is called. `fx review gate --pr <n> --head <sha>` prints `REVIEW GATE <answer> <why>` as its only line, with exit code 0 for `pass` alone. `closed` means that today's report decides; `refused` stops the merge.

## Data changes
- The journal of REQ-068 gets the kind `kept`. A kernel older than S-1 cannot read a journal that has one: it says that the journal is broken.

## Stories
### S-1 — Keep a GO when only `main` was joined, state records included, proved by script
Component: kernel
Depends on: none
Interfaces: kept entry, keepGo, changedFiles, recordJoinFault, joinFault, sameChange, joinProof, dueProofs, replayProofs, ReviewPorts, stateNow, record, PullRequest, journal, fx review
Predicted files:
- packages/kernel/src/check/review-join.ts
- packages/kernel/src/check/review-journal.ts
- packages/kernel/src/loop/review-join.ts
- packages/kernel/src/loop/review-inputs.ts
- packages/kernel/src/cli/commands/review.ts

### S-2 — Let the merge ask for the record of a review, closed until the threshold is decided and reached
Component: kernel
Depends on: S-1
Interfaces: review.gate, gateAnswer, measureOf, measured, scoreVersions, changedFiles, kept entry, joinProof, dueProofs, comparison, record, stateNow, journal, fx review
Predicted files:
- packages/kernel/src/check/review-gate.ts
- packages/kernel/src/loop/review-gate.ts
- packages/kernel/src/loop/review-compare.ts
- packages/kernel/src/cli/commands/review.ts

## Decisions
- D-1 — A GO is kept when each new commit is the automatic merge of `main`, computed again with `git merge-tree` in an empty repository of its own, with the attributes and the configuration of the machine, of the user and of the environment closed: a line resolved by hand gives another tree. State records alone may differ, when they hold exactly the lines of both parents; the proof is made by the kernel of `main`, and made again by `gate` (cites: CODE-002)
- D-2 — The measure is every comparison of the whole set made with the version of now, the setting of now and the newest set, read at its worst run: another try can only make the answer stricter, and a bad run is never left aside (cites: CODE-002)
- D-3 — A GO that the measured review did not give in every round is neither passed nor refused: today's report decides, because the new review cannot be asked again for a head that has its GO (cites: CODE-002)

## Risks
- **The measure can stay under the threshold.** Then the gate stays closed and the merge asks for today's report, as before; S-1 is worth its price only once the gate opens.
- The command `gate` exists before the merge script asks for it; until the second pull request nothing changes for the merge.
