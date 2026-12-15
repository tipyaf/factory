---
format: 1
id: REQ-034
type: bug
title: The loop's hand records reach the integration branch, a story restarts from its tip, the sandbox code is proved
wave: W2
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Kernel hotfix request of ADR-0067 for three defects logged in `factory-coord.md` and met while building REQ-026 and REQ-029. None of them stops a story by itself; each one costs a hand step in every build.

- **FIX-86** (2026-12-14T15:06Z, REQ-026 build). `fx story correct`, `fx request check` and `fx request pr` append their state records to the main checkout's working tree only (`src/cli/commands/story.ts:96`, `src/loop/request-check.ts:205` and `:218`, `src/loop/request-pr.ts:62`). Landing and `fx spec amend` commit their records on the request's integration branch (`src/loop/land.ts:100-118`, `src/loop/amend.ts:74-98`); these three do not, so every correction and every request check left lines that a hand "state-only" commit had to carry to the PR (the FIX-78 pattern, four times in REQ-026's rework, again in REQ-029).
- **FIX-87** (2026-12-14T15:37Z, REQ-029 build). A commit landed on a request's integration branch after a story started cannot enter that story: merging it changes test files after the red commit (`TEST_CHANGED`/`TEST_ADDED` from `compareTests`, `src/story/integrity.ts:13-26`, read by `checkIntegrity`, `src/loop/integrity.ts:15-21`), `planRun` skips red while the old red commit is in `integration..story` (`src/story/run.ts:6-10`), `fx spec amend` resets nothing, and `fx story retry` needs an open defect (`src/story/retry.ts:34`). The workaround of REQ-029/S-2 (coordination log, decision 15:41Z): a local backup tag, remove the worktree and delete the story branch by hand, `fx story retry --cause kernel`, run again. It cost 1.37 USD of a second red and a story cap raised by hand.
- **FIX-80 item 4** (2026-12-14T10:40Z, verifier of PR #105). REQ-026 took the kernel's mutation score from 90.41 % to 88.82 % (7518 mutants: 6562 killed, 61 timeout, 610 survived, 285 without coverage, 61 equivalent). The new files are below the 80 % line of ADR-0014: `src/story/sandbox.ts` 69.16 %, `src/story/host-tests.ts` 63.33 %, `src/story/dependency-links.ts` 0 %, `src/story/worktree-git.ts` 85.71 %. The run behind these figures is the one of this request's specs, on `main` at a7bfe10 (`node_modules/.bin/stryker run --mutate` on the four files: 166 mutants alive, 119 survived and 47 without coverage).

## Scope
- S-1, FIX-86: the three commands commit the records they append on `fx/<REQ-nnn>/integration`, through a temporary index and `update-ref` as `fx spec amend` does, on top of the branch's tip, and only the files of `.factory/state/`. A commit that would rewrite a line the branch holds is refused. `fx request pr` accepts a tip that is the checked tip plus state-only commits.
- S-2, FIX-87: a new command `fx story restart <REQ-nnn/S-n> --reason "<text>" --cause <cause>` restarts a story that has not landed from the integration tip: local backup tag, worktree and story branch removed, three append-only records (a `restarted` step, an override, an overridden gate record), and the records the story wrote before its latest `restarted` are no longer read. `fx story run` then starts from the tip and runs the red again, which re-records the fingerprints.
- S-3, FIX-80 item 4: unit tests, no change under `src/`, that kill the survivors of the four files, with the equivalent mutants recorded in `.factory/mutation/equivalent.yaml` and named one by one.

## Out of scope
- FIX-88 (the hidden-sessions roots, `b19c5b2` on `fx/REQ-029/integration`): fixed inside REQ-029. This request touches no file of that diff except `.factory/mutation/equivalent.yaml` (S-3), see Notes.
- A push of the records: `fx request pr` pushes the branch before it writes `pr_opened`, as today; the commit that holds this record goes out with the next push (S-1, Notes). No command of this request pushes.
- `fx story retry`, `fx gate override` and the other record writers: unchanged. Records of a step are committed by landing (`src/loop/land.ts`) and amendments by `fx spec amend`, as today.
- Moving the cost already counted for a restarted story: the runs of the first attempt stay in `runs.jsonl` and in the story's cap (ADR-0066); S-2 does not reset them.
- A restart that keeps the old red commit (cherry-pick, no new test author run): not taken, see S-2 Notes.
- Running the host tests under Stryker (they need macOS and `sandbox-exec`): not taken, see S-3 Notes.

## Stories
- S-1 — The hand records are committed on the integration branch
- S-2 — A story that has not landed restarts from the integration tip
- S-3 — The sandbox and git helper files are proved to the mutation line
- S-4 — The failed request check is found through the state-only commits on the tip

## Notes
Three stories (ADR-0056: 3 to 8). Type `bug`, component `kernel` (ADR-0067, rule 2). S-1 and S-2 are code stories, S-2 after S-1 because both edit `src/cli/commands/story.ts`; S-3 is a test-only story (`kind: tests`, REQ-016/S-6) that does not depend on them and runs last, so its mutation run sees the final code. ADR-0067 asks for one story per hotfix request (rule 3) and a loop-blocking defect (rule 1); none of the three defects stops a story, and the specs go through this PR to `main`, not through `fx spec amend` on an integration branch (rule 4). These deviations are authorised by the orchestrator's DECISION of 2026-12-14T16:12Z (coordination log): one request of three stories, one story per defect, each with its own ACs.

Evidence of each defect: FIX-86, the corrections and request checks of REQ-026's branch (`a62d2ec`, `2f01c9b`, `a7bfe10`, all hand commits); FIX-87, the decision lines 15:37Z to 15:50Z of the coordination log; FIX-80, the survivor list above. The ACs of S-1 and S-2 fail before the fix, on `main`: the commands leave the branch where it is (S-1) and `fx story restart` is an unknown command (S-2). The ACs of S-3 hold on the code and name the mutants they kill, as in REQ-024.

Rule 7 (ADR-0067), checked on 2026-12-14 against `git diff origin/main...fx/REQ-029/integration --name-only` (head `b19c5b2`): no kernel file of S-1, S-2 (`src/loop/request-check.ts`, `src/loop/request-pr.ts`, `src/cli/commands/story.ts`, `src/story/pr-body.ts`, `src/state/steps.ts`, `src/story/steps.ts`) is in that diff, which holds `src/check/coverage.ts`, `src/engine/sandbox-paths.ts`, `src/loop/fix.ts`, `src/story/fix.ts` and tests. One overlap: `.factory/mutation/equivalent.yaml` (that branch changed one `line:` of an entry); S-3 adds entries at the end of the file and names every entry by its mutant text, so a conflict is resolved keeping both sides' lines (rule 7). `test/unit/measure/equivalents.test.ts` is also in that diff; S-3 does not edit it. Re-check at the integration tip before the build.

Size, counting the specs-gate runs, which sit in the story cap (`checkCostCaps`, `src/measure/caps.ts:28`, ADR-0066): S-1 about 5 USD of build (seven files) plus 0.72 USD of specs runs and about 0.4 USD for the re-gate of this rework, about 6.1 USD; S-2 about 4.5 USD plus 0.40 and 0.4, about 5.3 USD; S-3 about 4 USD plus 0.94 and 0.3, about 5.2 USD. All three exceed the 5 USD story cap, so the build runs with `cost_caps.story` 8 and `cost_caps.request` 40 in the main working tree only, never committed and restored before `fx request check` (orchestrator DECISION of 2026-12-14T18:59Z; precedent FIX-94 and REQ-029/S-2, which cost 8). The request totals about 17 USD, under the 40 USD request cap. S-1 keeps its named split point (AC-2 and AC-5, with `prDecision` and `fx request pr`, into a story of their own) if a gate or a run says it does not fit; S-2's split point is AC-6 and AC-7. Integration tests drive the commands with `withStoryRepo`, `fakeClaude` and the helpers of `packages/kernel/test/support/story-repo.ts`; the fixture story is `REQ-010/S-1`, reserved for fixtures.

Defect found by the S-3 audit, not fixed by this request: `worktreeOf` (`src/story/worktree-git.ts:18`) does not recognise a worktree subfolder whose name holds a newline (`/p/repo.worktrees/w/a\nb`), so `git()` (`src/git/git.ts:30`) skips the worktree checks there. S-3 leaves the two mutants of that pattern alive on purpose and the specs session reports the defect to the orchestrator for the hotfix lane.

Build setup (F5 of the verification of PR #108): `fx/REQ-017/integration`, `fx/REQ-026/integration` and `fx/REQ-029/integration` are checked out in worktrees today, and S-1 refuses to commit on a checked-out branch (`STATE_COMMIT_CHECKED_OUT`). The REQ-034 build runs with `fx/REQ-034/integration` not checked out in any worktree: the builder works on a detached `HEAD` (`git worktree add --detach`), as the orchestrator decided on 2026-12-14T18:59Z.

**S-4 (added after the first request check of the build).** `fx request check REQ-034` failed on the integration branch: since S-1 the check's record sits under a state-only commit and `acceptanceFixPlan` (REQ-027/S-5) still wanted it at the tip, so `fx request fix` and `fx request accept` refused with `REQUEST_NOT_FAILED` (18 REQ-027 tests). S-4 widens that rule through the same `sameHeads` walk S-1 gave `fx request pr`. Code story, after S-1, outside the order of S-2 and S-3; ruled by the orchestrator (coordination log, 2026-12-15, option b of `factory-handoffs/diag-REQ-034-check.md`). Four stories (ADR-0056: 3 to 8).
