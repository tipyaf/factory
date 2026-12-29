# Probe of REQ-080

2026-12-29, macOS (Darwin 27.2.0), git 2.45.2, Claude Code 2.1.307. Throwaway repositories only, no test suite, no model call, 0 USD.

| Case | What was seen |
|---|---|
| `git worktree remove`, no `--force`, on a worktree with an ignored file | exit 0, the file is gone |
| The same with an edited file marked `skip-worktree` | `git status --ignored -uall` is empty, `git ls-files -v` shows `S`, exit 0, the edit is gone |
| `git update-ref -d <ref> <old>` when the tip is another commit | refused, the ref stays |
| A submodule with a branch that was not pushed, checked out back on `main` | the status of the parent is empty |
| A commit on a detached head, then left | no ref holds it, the reflog names it |
| `git clone --shared` | the clone borrows its objects through `objects/info/alternates` |
| `claude --help` | `--no-session-persistence` is listed, for `--print` only |

## Not measured

Linux. A real engine run with the flag. A case-insensitive spelling of a path. A shallow clone.
