# Probe of REQ-095 (2026-12-31, code at 4c4f915e)

All trials on macOS 27.2 (arm64), Node 26.14.0. No wide suite was run for this probe.

## Tried
| Probe | Result |
|---|---|
| S-1: the computation as a pure function on the text of every `.ts` file of the repository | 19 to 26 ms |
| S-1: its result with today's signs, against the list of 159 files | 147 found, no file outside the list |
| S-1: with the signs `chflags` and `gate-canaries` added | 151 found, no file outside the list |
| S-1: with the sign `"mutation", "--dry-run"` | rejected: it also takes `host/toolchain/mutation.test.ts`, which works on Linux |
| S-1: with the sign `["mutation", "--dry-run"], repoRoot` instead | kept: 152 found, no file outside the list; it takes the dry run alone |
| S-1: the 7 files under `packages/kernel/test`, outside `host/`, that need a line, run by `runSandboxed`, as the loop does | all pass, no test skipped, 65 s, of which 61 s for `test-runner.test.ts` |
| S-2: `vitest list --filesOnly` with each configuration, in a copy of the repository | 240 and 195 files, about 1 s each |
| S-2: the same with a configuration that throws | exit 1, with the message |
| S-3: with `process.platform` and `DARWIN` as words of a platform | the 41 files measured, and `schedule-folders-race.test.ts` |
| S-3: these 41 files on the Mac, 4 workers | 39 kernel files 45 s; the two core files, alone, 6 s and 38 s; all pass |
| S-3: the time added to the proof on the Mac | about 1 minute (computed: 210 s of tests on 4 workers), for a proof of 731 s |

## Read in the code
| Where | Fact |
|---|---|
| `check/check-scope.ts:270` | an absent `platform_tests` is read as "no macOS test": to remove the key alone would be a silent fault |
| `loop/check-scope.ts` | the table comes from the base commit, the text of every file from the head |
| `loop/review.ts:87`, `story/review.ts:234` | the list is cut in the tree where proofs are replayed, because it names tests that are not there |
| `scripts/preflight.ts:407` | a missing list is skipped without a word |
| `story/green.ts:99` | the developer can write a predicted file of `scripts/`, never one of `packages/kernel/test/`; the test author writes there |
| `engine/claude-code-run.ts:224` | no agent can write a file of a `host/` folder |
| `loop/request-check.ts:85` | the request check runs every test of the component outside `host/`: a test that reads the real repository can refuse another request |
| `loop/land.ts:92`, `:260` | the record of the gate is written before the scan for secrets |
| `loop/land.ts:73`, `loop/green.ts:53` | the landing keeps the name of the check only; the results of each test are at hand |

## Tried again on 2027-01-02, at `52534811` (after REQ-081 and pull request 288)
| Probe | Result |
|---|---|
| S-1: the computation with the signs of S-1, against the list of 167 files | 159 found, no file outside the list; the 8 others are those that get a line |
| S-1: `vitest list --filesOnly` with the macOS configuration, on the repository | 205 files in less than 1 s: the list, the top of the host folders, `discard-copy.test.ts` and `watch-run.test.ts` |
| S-3: the files for both outside the host folders, with `process.platform` and `DARWIN` | 44: the 41 measured, `schedule-folders-race.test.ts`, `given-request.test.ts` and `shared-checkout.test.ts`; neither `discard-copy.test.ts` nor `watch-run.test.ts` |
| S-3: the test files that hold `precomposeunicode` | `discard-copy.test.ts` alone |

## Not probed
- The time on the Mac of `given-request.test.ts` and `shared-checkout.test.ts`.
- `test-runner.test.ts` on the Linux of the hosted CI: it passes in the factory box, and the reason why it was listed was not recorded.
