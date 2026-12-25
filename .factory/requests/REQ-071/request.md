---
format: 1
id: REQ-071
type: bug
title: Kernel hotfix - a run folder that cannot be removed never replaces the result of an agent run
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
This is a kernel hotfix (ADR-0067). Evidence: `fx story run REQ-070/S-2` stopped on 2026-12-25 at 03:30:45Z with exit code 2 and `EACCES: permission denied, unlink '/private/tmp/fx-agent-sYj7BJ/claude-501/w/1798169333632/ro/f'`. The paid review (2.73 USD) had ended with success, and no `review` step was recorded.

The cause is in the kernel. `runAgentOnce` (`packages/kernel/src/engine/claude-code-run.ts`) removes the temporary folder of the run in a `finally`, with `removeTempDir` (`packages/kernel/src/engine/sandbox-paths.ts`), which calls `rm` with `recursive` and `force`. The reviewer had made a folder of mode 0500 there, with a file in it: `rm` cannot empty such a folder, `force` does not cover `EACCES`, and the error thrown in the `finally` replaces the result of the session. Any session that leaves a read-only folder stops its story the same way, and a new start pays the session again.

## Scope
- The temporary folder of an agent run is removed although the session left folders in it without the write permission.
- When it cannot be removed, the result of the run is kept, whether it is a success or an error, and one warning line names the folder that is left.
- What an agent wrote in that folder is hostile: giving a permission back never follows a link and never changes anything outside the run's folder.

## Out of scope
- The sandbox, the hidden paths, and when the folder is made and removed: unchanged.
- The folder of a container run (`removeRunFolder`) and the temporary folder of a command (`removeCommandTempDir`): neither replaces a result today.
- A folder that its owner cannot read (mode 0000, 0100, 0200 or 0300), an immutable flag, an access list that denies the removal: the folder is left, with the warning.
- The removal of run folders left by earlier runs.

## Stories
- S-1 — Remove a run folder with locked folders in it, and never lose the result of the run

## Notes
**No security item:** no item of the checklist is about the removal of a run's temporary folder. The threat is written in S-1, with what is covered and what is not, and each protection has its canary test.

**Overlap.** The stopped lot (REQ-070, branches `fx/REQ-070/integration` and `fx/REQ-070/S-2`) does not touch the file of S-1, checked with `git diff --name-only` on 2026-12-25.
