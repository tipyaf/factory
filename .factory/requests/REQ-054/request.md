---
format: 1
id: REQ-054
type: bug
title: Kernel hotfix - a sandbox refusal (exit 126) of a story's command fails the step
wave: W2
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Hotfix request of the ADR-0067 lane (one story), chosen by the orchestrator on 2026-12-22: merge condition 2(iii) of PR #186 fails on `main`. `runStoryTests` (`packages/kernel/src/loop/story-tests.ts`) ignores the exit code of `runSandboxed` and reads only the JSON report. When a test command changes a protected path the sandbox returns 126 (`ENGINE_SANDBOX_PROTECTED_CHANGED`), but a good-looking report wins: seen in a box, a test command that writes `.gitmodules` gives `fx story green` exit 0 and a commit, in the red step too. This breaks assumption (iii) of REQ-045: no tree is committed after a 126.

## Scope
- S-1: a command of the story loop that ends with 126 fails its step; nothing is committed and nothing is read as a test result.

## Out of scope
- `loop/sandboxed.ts` protections, the box (`cli/commands/box.ts`, `check/box-*.ts`, `loop/box-*.ts`) and `story/sandbox.ts`: unchanged.
- A command that fails with any other code: unchanged.

**Manual step (a person, host test).** Files of `scripts/macos-integration-tests.txt` do not run on Linux, where the kernel itself returns 126 for a protected change. After the story lands, a person commits `packages/kernel/test/integration/host/story-tests-refused.test.ts` (Linux only): `runStoryTests` with a runner that writes a passing report and `.gitmodules` gives `TEST_RUN_REFUSED` with `ENGINE_SANDBOX_PROTECTED_CHANGED`, no result, and the file removed.

## Stories
- S-1 — A refused command fails the step

## Notes
**The readers of `runSandboxed`** (`main` `3a53cbae`, each read on 2026-12-22):
- `runStoryTests` (story tests; callers `loop/red.ts`, `loop/green.ts`, `loop/fix.ts`, `loop/acceptance-fix.ts`): the defect. Fixed by S-1.
- `lintFiles` (`loop/red.ts`): same defect, a clean ESLint report wins over the code. Fixed by S-1.
- `replayWithOutput` (`loop/review.ts`): same defect, 126 counts as "finding reproduced" at review and as an open finding that goes to the developer in a fix round. Fixed by S-1.
- `redTypeCheck` (`loop/red.ts`): same defect in one case (a command that ends with 126 after printing diagnostics of other files passes); a refusal of the kernel already fails. Fixed by S-1.
- `runTestChecks`, the profile rules of `loop/green.ts`: not the defect; any non-zero code fails.
- `loop/request-check.ts` (runners, checks, install): not the defect; any non-zero code fails the check.
- `cli/commands/box.ts` with `check/box-ci.ts`: not the defect; 126 is an error state.

**Threat note.** S-1 only adds refusals. It does not say which command changed the path, and it does not add protected paths. A command that exits 126 by itself (not executable) is treated as refused. On macOS the Seatbelt profile denies the write itself, so the command sees an error and decides its own exit code: this request acts on the code 126 only, on every platform.

**Overlap** (ADR-0067 rule 7): PR #186 (REQ-051) changes `cli/`, `loop/request-check.ts`, `loop/box-*.ts`, `check/box-*.ts`, `story/sandbox.ts`, `story/schedule-guard.ts`; S-1 changes none. Both extend `scripts/macos-integration-tests.txt`. This request merges first.
