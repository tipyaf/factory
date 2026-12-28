# Probe of REQ-074 (2026-12-28, macOS 27.2.1, git 2.45.2, Node 26.14.0, gh 2.86.0, 0 USD)

Run before the paid stages of the specs, on the points that rest on the operating system or an outside tool.

| Question | Command | Result |
|---|---|---|
| Is the start time of a process the same text for every reader? (S-4) | `ps -o lstart= -p <pid>` with `LC_ALL=fr_FR.UTF-8`, `LC_ALL=C`, then `TZ=UTC` | No: the day and month names follow the locale, the hour follows the time zone. It must be read with `TZ=UTC` and `LC_ALL=C`, as `readProcesses` (`engine/process.ts`) does already, which S-4 uses |
| Does `caffeinate -i -w <pid>` end with its target? (S-7) | `caffeinate` on a `sleep 3` | Yes |
| Does `process.execve` keep the pid and the children? (S-7) | a script that starts a `sleep`, then replaces itself | Yes: same pid, the child lives |
| Does a child that writes to files go on after its parent is killed? (S-3) | a detached child that writes 80,000 characters, its parent under `SIGKILL` | Yes: it wrote all and ended by itself |
| Does git fail at once instead of asking? (S-6) | `GIT_TERMINAL_PROMPT=0 git ls-remote` on a local server that answers 401, without a credential helper | Yes: `terminal prompts disabled` |
| Does `gh` give the fields of the adoption, for a merged pull request too? (S-8) | `gh pr list --head <branch> --base main --state all --json number,url,state,headRefOid,isCrossRepository` on pull request 237 | Yes: `MERGED`, its head, `isCrossRepository` false |

**Seen in the trial** (R-A2-4, 2026-12-28): the signals, the process groups and the end of a scheduler. See the table in `request.md`.

**Not tried, so not promised**: a real sleep of the Mac (S-3 gives the clock as an input), `ssh` with `BatchMode` against GitHub, a `gh` that answers late after a push, and Linux.
