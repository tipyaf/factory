---
format: 1
id: REQ-082
type: improvement
title: "Faster proofs and lighter test files"
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
The proof of a pull request takes too long, and two of its results can be wrong (audit of the processes, UN-42; user, 2026-12-30).

- The preflight runs each changed test file 3 times, one after the other: 5 minutes at the median and 9.6 at the mean of a full run (model of the audit).
- Integration test files that take 100 to 250 s alone set the time of every check that runs them, and leave the other workers idle at its end.
- The preflight reads the commit and the clean state at its start only. A commit or an edit made while it runs is not seen, and its block then names a commit that was not the one tested.
- When an agent run ends with two result events, its record keeps the duration and the turns of the last one only (3 of 1176 runs).

## Scope
- The preflight fails when the commit or the files of the repository moved while it ran
- The preflight runs the repeated test runs side by side, with the same files, the same 3 runs and the same verdict
- The preflight names the integration test files that are slow
- A record of an agent run holds the duration and the turns of the whole run

## Out of scope
- Fewer tests, fewer runs, a higher time limit, a retry of a failed run.
- Proposals 3, 6, 7 and 8 of the audit.
- The records already written: they are not rewritten.
- A blocking check of the duration of a test file: it would fail by the load of the machine.

## Stories
- S-1 — The preflight proves the commit it names, and repeats the tests side by side
- S-2 — A run that ends twice keeps its whole duration and all its turns

## Notes
**No security item:** S-1 changes how the preflight script reads the state of the repository, when its repeated test runs start and which slow files it names; S-2 changes two sums in the reader of a run's output. Neither starts an agent run or changes a sandbox, a permission or a network rule, and the repeated runs are the same commands with the same environment.

**Probe**: probe.md

**Order.** S-1 and S-2 do not depend on each other; H-2 comes after S-1. The request is built after REQ-081, whose S-4 removes two waits of 58 s from the slowest file: the split of H-1 is decided from what is left. Lot 3.19 (REQ-079) comes after this lot.

**Forecast.**

| Figure | Value | Source |
|---|---|---|
| Build of 2 stories | 12 USD | 6.0 USD a story, `03-waves.md`, measured on W3 |
| Gates | 3 USD | HYPOTHESIS |
| Work by hand (H-3; H-1 and H-2 moved out, UN-42) | not estimated | HYPOTHESIS: the trial of H-2 alone runs 60 to 80 minutes on the Mac |
| Gain, repeated runs side by side | 5 minutes at the median, 9.6 at the mean, of a full preflight, less the time of the longest runs | audit, row 2 (model) |
| Gain, split of the slow files (H-1, not in this request's pull request) | about 2.7 minutes a story | audit, row 9 (model, computed for files over 60 s in the macOS list) |
| Gain, state read at the end | no minute: a proof that holds (the session's own proof script does it today) | audit, row 1 |
| Gain, records of runs | no minute: a right measure | probe.md |

**Files over the limit, measured** (single-file runs kept in the logs of 2026-12-29): `cli/schedule-run` 250 s (about 130 after REQ-081 S-4, computed, not run), `cli/review-compare` 150 s, core `cli/service-copy` 129 s, `story/fix-resume` 120 s, `story/run` 118 s, `story/request-pr` 101 s. No run alone yet (summed test time in the newest list log): `toolchain/workspace` 195 s, `loop/review-run` 247 s, `story/request-fix` 185 s, `story/green-support-dispute` 152 s. So the split is wider than the four files of the lot's first statement.

**By hand** (no story, no agent writes them: the split of the slow test files is not a Scope item of this request). H-3 is part of this request's pull request. H-1 and H-2 are not: they are still to do, under UN-42, whose lot is 3.11 of `plan.yaml`. Each item says when it is done; "the pull request" in H-1 and H-2 is the one that does the item.

- **H-1, no slow test file.** A split of a test file has no behaviour that a criterion can name, and a test author would write thousands of unchanged lines again. Done when all of these hold.
  1. First `cli/schedule-run`, `story/fix-resume`, `story/run` and `story/request-fix`; then every other integration file whose summed test time in the log of the newest full preflight (`test:linux` and `test:macos`) is over 90 s. Each of them is run alone, one at a time, on an idle Mac, after REQ-081 S-4 is merged; each one over 75 s alone is split so that every part takes 75 s or less alone. A file of 75 s or less is not split.
  2. A file that no split brings to 75 s or less (one test, or each test over 75 s) is listed in the pull request with its time and that reason.
  3. No test is added, removed, skipped or renamed: the output of `vitest list --staticParse=false` for each integration config, the file part removed, sorted, repeats kept, is the same before and after (the default parses the files without running them and does not see a lost row of `it.each`); and the parts of a split file pass as many tests as that file did.
  4. No assertion changes: the lines that hold `expect(`, leading spaces and a leading `export` removed, import lines left out, sorted, repeats kept, are the same in the old file (before) and in its parts and the lines that the split adds to `test/support` (after). The pull request shows the comparisons of items 3 and 4 as computed.
  5. Shared set-up of the parts is in `test/support`, once; `pnpm lint` and `pnpm unused` pass, and the pull request says that the diff holds no copied set-up (the duplicate check reads `src` only).
  6. `git grep` of each old file name finds no list that still names it; `scripts/macos-integration-tests.txt` names each part that needs macOS, and `check-platform-tests.ts` passes.
- **H-2, the trial of the repeated runs side by side.** Done when, on a head with 20 changed test files or more and `VITEST_MAX_WORKERS=8`, the step `flaky` gives for each file and run the same verdict as the same commands run one after the other in a shell loop, and the step takes less time than that loop. No test has a time limit (ADR-0076). If a verdict differs, or the step is not faster, the constant `REPEATED_RUNS_AT_ONCE` of S-1 is lowered until both hold, and the pull request says the number. The pull request gives both times of the step and, for each test, its measured time side by side against alone.
- **H-3, the report of a manual run is ignored.** Done when `.gitignore` holds `.vitest/`: the JSON reporter of Vitest writes there, and the preflight would read such a file as a change of the run.

**Lot 3.19.** `plan.yaml` of this branch does not hold lot 3.19 yet: its specs branch adds `3.21` to the `depends_on` of 3.19 when it takes `main` in.
