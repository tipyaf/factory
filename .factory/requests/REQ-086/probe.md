# Probe of REQ-086 (2026-12-30, code at 37b98b3a)

What the request touches outside the kernel's code: the load and memory of the machine, the test runner, and a file of the home folder. No test suite was run for this probe.

## Measured
| Probe | Result |
|---|---|
| Two builds of 4 test workers each, 12 cores (2026-12-29, coordination notes) | load 204; two proofs lost to the 180 s limit |
| Three integration runs at once, a 6-CPU virtual machine (`box/MEASUREMENTS.md`) | 2.9 times one run: no gain |
| Two heavy runs side by side against one after the other | 26 min against 24 |
| `sysctl -n kern.memorystatus_vm_pressure_level`, this Mac, while proofs ran | 2 (warning), and 2 again the same day: an ordinary state, so the rule holds at 4 only |
| The lock of the module of REQ-083 (S-1), measured in its probe | a second process is refused; free at once after `SIGKILL` of the holder |

## Read in the code (under `packages/kernel/src/`)
| Where | Fact |
|---|---|
| every `vitest*.config.ts` | no `maxWorkers`: Vitest takes all cores but one |
| `engine/env.ts:5`, `:49` | `VITEST_MAX_WORKERS` is dropped from a test command and from an agent run |
| `story/test-report.ts:7`, `loop/story-tests.ts:157` | the failure message of a test is not read |
| `story/red.ts:110-135` | a test that ran out of time is `failed`: a good red |
| `story/schedule-plan.ts` | a usage pause holds only the request that met it |
| `story/config.ts:176` | the ceiling is 1 when the key is absent |
| `loop/schedule-run.ts:52-53` | the plan is read again every 30 s while a command runs |

## Prior art
| Source | Kept or not |
|---|---|
| [GNU make jobserver](https://www.gnu.org/software/make/manual/html_node/POSIX-Jobserver.html), used by Cargo too: tokens in a pipe that each tool writes back | not kept: a killed holder loses its token, and the runs here are not children of one `make` |
| [GNU `sem`](https://www.gnu.org/software/parallel/sem.pdf): named slots in the home folder | the shape kept (a slot per user); the program not added |
| [Ninja `-l`](https://ninja-build.org/manual.html): no new job above a load | kept: the load holds a new start |
| [Vitest `maxWorkers`](https://vitest.dev/config/maxworkers): default is the parallelism minus one; 5.1.2 reads `VITEST_MAX_WORKERS` after its config | kept |

The lock module of REQ-083 (S-1) needs no rule of staleness and no new package: the system frees a lock when its holder ends.

## Not probed
The memory rule on Linux. The form of Vitest's time-out message in the JSON report (S-3, AC-3 checks it). The load that two real builds give with the worker share (H-1).
