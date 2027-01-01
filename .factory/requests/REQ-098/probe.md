# Probe of REQ-098 (2027-01-01, macOS 27.2.1, Node 26.14.0, 0 USD)

Run on the points that rest on the operating system (the command sandbox) and on the test runner, before the request gate.

| Question | What ran | Result |
|---|---|---|
| Do the tests of this repository pass in the command sandbox? | every runner, measures.md | with the host folders left out, all pass (6 tests skipped) but those of `scripts/test/integration/watch-run.test.ts` |
| Do the added and changed tests of merged pull requests pass, and does the report name each file given? | four merge commits, measures.md | yes: no test failed, every file named with a passed test |
| Can a command in the sandbox write outside what it is given? | `runSandboxed` on a worktree of the branch, a script that writes a file and runs `ps` | the worktree and the `scratch` folder: written. Another temporary folder and a folder of the home folder: `EPERM` |
| Can it read the process table? | the same run | no: `ps` ends with `EPERM` |

Not probed: Linux, and a command inside an outer sandbox.
