---
format: 1
id: REQ-064
type: bug
title: The red and green gates refuse a faulty test run, and send a fault of a support file back
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
Four faults of the story loop, all in `packages/kernel`. Two let a faulty test run pass a gate; two stop a story on a fault that the loop can send back to the test author by itself. This request corrects the first, the second and the fourth; the third stays open (Out of scope).

1. **Row V210-1** of `docs/bootstrap/reviews/W2-debt.md` (verification of PR #210). The green gate counts a test file as passed when each of its tests passed, even if the report marks the file `failed` (an `afterAll` that throws). The exit code of the test command is read for 126 only, so an unhandled rejection is not seen at all.
2. **Row V210-2** (same source). The green gate never checks that each test file it asked for has a result. The red gate accepts a story of which one test file has no result, when another one has a failing test.
3. **From REQ-060/S-4** (one story run lost, 1.62 USD). The linter at red leaves out every unsafe-type message of a file that imports a module not written yet, so a message with no link to that module is seen only at green.
4. **Same source.** At green, a fault of the linter or of the type check in a support file of the story's own red (`test/support/…`) stops the story with a `stuck` defect. The same fault in a test file opens a dispute, which the test author settles.

A test-only story has no green step: the red gate is its only gate, and faults 1 and 2 pass it in the same way.

### Measured with vitest 5.1.2 on 2026-12-23
| Case | Exit code | `success` | What the report says of the files |
|---|---|---|---|
| all passed | 0 | true | `passed` |
| `afterAll` throws in the file | 1 | false | file `failed` with a message, its test `passed` |
| `afterAll` throws in a `describe` | 1 | false | file `failed`, empty message, its test `passed` |
| unhandled rejection in a test file | 1 | true | file `passed`, its test `passed` |
| global teardown throws | 1 | true | file `passed`, its test `passed` |
| no file matches, no `passWithNoTests` | 1 | false | `testResults` is an empty list |
| no file matches, `passWithNoTests` | 0 | true | `testResults` is an empty list |
| the command does not start (unknown option, missing package) | 1 | | no report |
| coverage on with a threshold, plus `--coverage.enabled=false` | 0 | true | `passed` |

So the exit code alone is not a verdict. The kernel gives every story test file to every runner, and a runner that no file matches can end with 1.

## Scope
- S-1: a test run counts at green, and at red for a test-only story, only when no file is reported failed, the command ended well and each story test file has a result; at red, each story test file has a result.
- S-2: a fault that lies only in the support files of the story's red opens a dispute, as one in its test files does.

## Out of scope
- Fault 3, the unsafe-type message that the linter leaves out at red. After S-2 such a message costs one dispute (one more run of the test author and of the developer) and no longer the story. A correct filter needs a reader of the source text that follows names from statement to statement: more code to maintain than one known case pays for. Its debt row, written by the pull request of REQ-060, stays open.
- `packages/kernel/src/loop/request-check.ts`: it uses the exit code already, and REQ-062 changes that file.
- The test gate of the fix round (`roundTestGate`) and the first test run of the acceptance fix: the developer step or the request check that follows judges the same files.
- The type check at red (`redTypeProblems`), which leaves out codes and not files.
- Any change of the shape that `readTestReport` accepts (REQ-063).

## Stories
- S-1 — A test run with a hidden failure or a missing file is refused
- S-2 — A fault in a support file of the red opens a dispute

## Notes
**No case accepted today is refused without a reason.** Two causes make a test command fail on a part of the test files and pass on all of them: a coverage threshold and a runner that no file matches. S-1 leaves both accepted, with a test for each. Every other cause of a non-zero exit code is refused already by the request check, which runs the same commands and uses the exit code.

**Where it is built.** An impacted test of these files starts `fx`, which the command sandbox of Linux cannot run (row N-42): built on the Mac, never in the box.

**No security item:** the reports and the linter's output are written by the project's own tools in the command sandbox and are read as data; no path, command or sandbox rule opens. The one new command argument is fixed text.

**Overlap.** The live lots REQ-060 and REQ-062 change none of the predicted files. The debt rows of faults 3 and 4 are written by the pull request of REQ-060.
