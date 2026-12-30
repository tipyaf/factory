# Probe of REQ-095 (2026-12-31, code at 4c4f915e)

All trials on macOS 27.2 (arm64), Node 26.14.0. No wide suite was run for this probe.

## Tried
| Probe | Result |
|---|---|
| S-1: the computation as a pure function on the text of every `.ts` file of the repository | 19 to 26 ms |
| S-1: its result with today's signs, against the list of 159 files | 147 found, no file outside the list |
| S-1: with the signs `chflags` and `gate-canaries` added | 151 found, no file outside the list |
| S-1: with the sign `"mutation", "--dry-run"` | rejected: it also takes `host/toolchain/mutation.test.ts`, which works on Linux |
| S-1: the 7 files under `packages/kernel/test`, outside `host/`, that need a line, run by `runSandboxed`, as the loop does | all pass, no test skipped, 65 s, of which 61 s for `test-runner.test.ts` |
| S-2: with `process.platform` and `DARWIN` as words of a platform | the 41 files measured, and `schedule-folders-race.test.ts` |
| S-2: these 41 files on the Mac, 4 workers | 39 kernel files 45 s; the two core files, alone, 6 s and 38 s; all pass |
| S-2: the time added to the proof on the Mac | about 1 minute (computed: 210 s of tests on 4 workers), for a proof of 731 s |

## Read in the code
| Where | Fact |
|---|---|
| `check/check-scope.ts:270` | an absent `platform_tests` is read as "no macOS test": to remove the key alone would be a silent fault |
| `loop/check-scope.ts` | the table comes from the base commit, the text of every file from the head |
| `loop/review.ts:87`, `story/review.ts:234` | the list is cut in the tree where proofs are replayed, because it names tests that are not there |
| `scripts/preflight.ts:407` | a missing list is skipped without a word |
| `story/green.ts:125` | the developer can write a predicted file of `scripts/`, never one of `packages/kernel/test/`; the test author writes there |
| `loop/land.ts:73`, `loop/green.ts:51` | the landing keeps the name of the check only; the results of each test are at hand |

## Not probed
- The computation on the branch of REQ-081: one of its new files, `cli/schedule-old-records.test.ts`, was not found by today's signs and will need a line.
- `test-runner.test.ts` on the Linux of the hosted CI: it passes in the factory box, and the reason why it was listed was not recorded.
