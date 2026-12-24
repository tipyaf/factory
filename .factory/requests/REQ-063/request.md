---
format: 1
id: REQ-063
type: bug
title: A test report of a wrong shape is a stable problem, not an internal error
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Row V191-3 of `docs/bootstrap/reviews/W2-debt.md`, found by the verification of PR #191. The kernel reads the JSON report of a test runner in `readStoryRun` (`packages/kernel/src/loop/story-tests.ts`). Its private function `parseReport` checks only that the text is a JSON object; the entries are then read without a check. A report such as `{"testResults": {}}` stops `fx story red` with a raw `TypeError` and exit code 2. Since REQ-055/S-1, a text that is not a JSON object is already the stable problem `RED_NO_RESULT`; an object of a wrong shape has to be the same.

The correction has two parts. The first is a pure reader of the report that checks its shape: the one story of this request. The second is its use in `readStoryRun`, a few lines, with integration tests that start `fx`. That part cannot be built where this request runs (next paragraph) and is made by hand, test first, in the same pull request.

This request is also the acceptance run of lot 3.3 (REQ-061, section "Acceptance of the lot"): its one story is built in the box, with the test author, the developer and the reviewer in a container. On Linux the command sandbox cannot run a test that starts `fx` (row N-42 of the debt list), and the tests that reach `src/loop/story-tests.ts` do.

## Scope
- S-1: `readTestReport`, a pure function that gives the report of a test runner, or `undefined` when the text does not have the shape the kernel reads.

## Out of scope
- The use of `readTestReport` in `readStoryRun`, and the removal of `parseReport`: by hand in the pull request of this request, after the story, with its own integration tests. The module has no caller until then.
- `requestResults` of `packages/kernel/src/loop/request-check.ts`, which reads the same format for the full suite: REQ-062 changes that file.
- A report of the right shape with values that say something false.
- Any change of `checkRed`, of its problem codes or of its messages.

## Stories
- S-1 — A reader of the test report that checks its shape

## Notes
**No security item:** the report is written by the project's own test runner, in the command sandbox, and is only read as data; the reader accepts fewer texts than today's `parseReport` and opens nothing.

**Overlap.** The live lots REQ-060 (`packages/core`) and REQ-062 (`check/sast*`, `loop/sast.ts`, `loop/request-check.ts`, `check/box-*`, `loop/box-*`) do not touch the file of S-1.
