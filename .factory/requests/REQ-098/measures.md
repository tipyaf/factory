# REQ-098 measure: one run of all test runners in the command sandbox

Date: 2027-01-01. Commit d05b3b7f (the code of main d2797f62). One Mac, 12 cores, 18 GB, no other test run at the same time.

Method: a one-off script called the install and the sandbox of the request check (`installChecks`, `runSandboxed`), with the commands of the profile, on a worktree of the commit. Two lanes ran at the same time: kernel (8 vitest workers), then spike, core, app and `scripts` one after the other (3 workers). The host folders were left out. The checkout that held the worktree was under the temporary folder, not under the home folder.

| Runner | Seconds | Exit | Files given / named by the report | Passed | Failed | Skipped |
|---|---|---|---|---|---|---|
| install | 1.8 | 0 | | | | |
| kernel unit | 10.8 | 0 | 340 / 340 | 1945 | 0 | 0 |
| kernel integration | 1379 | 0 | 343 / 343 | 1833 | 0 | 6 |
| spike unit | 1.4 | 0 | 6 / 6 | 29 | 0 | 0 |
| spike integration | 3.0 | 0 | 1 / 1 | 4 | 0 | 0 |
| core unit | 2.6 | 0 | 25 / 25 | 107 | 0 | 0 |
| core integration | 290 | 0 | 29 / 29 | 129 | 0 | 0 |
| app | | | no test file | | | |
| scripts unit | 2.4 | 0 | 6 / 6 | 85 | 0 | 0 |
| scripts integration | 465 | 1 | 4 / 4 | 39 | 17 | 0 |

- **Total: 1392 s (23 min)** with the two lanes. The sum of the runners is about 36 min: that is the order of magnitude of a run one runner after the other, as the request check does. This second figure is a sum, not a measure.
- No file had only skipped tests.
- All 17 failures are in `scripts/test/integration/watch-run.test.ts`: the watcher reads the process table with `ps`, which the command sandbox refuses. Part of the 465 s is this file waiting for the watcher.
- Not measured: a second run on the same Mac (cache), the kernel integration tests with the default number of workers, Linux.
