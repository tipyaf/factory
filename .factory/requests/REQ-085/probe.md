# Probe of REQ-085

2026-12-30, macOS (Darwin 27.2.0), git 2.45.2, gh 2.86.0. Throwaway repositories and read-only calls to GitHub, no test suite, no model call, 0 USD.

| Case | What was seen |
|---|---|
| `git merge-tree --write-tree` of two commits that change one line, in the repository that holds them and has a `merge` driver for that file | exit 0, the driver ran (it wrote its marker file) |
| The same in an empty bare repository that borrows the objects, with the environment and options of `apart()` (no global or system configuration, `--attr-source` on the empty tree) | the file is reported in conflict, exit 1, no marker file |
| There, `commit-tree` on a merged tree, then a second `merge-tree` on that commit | both exit 0 |
| `git diff --raw --no-renames` of two commits | a moved file is `D` of the old path and `A` of the new one; a link has mode `120000`, a submodule `160000` |
| `gh api repos/{owner}/{repo}/rules/branches/main`, then its ruleset | one ruleset with `update` and `required_status_checks`; `strict_required_status_checks_policy` is false; `current_user_can_bypass` is `always` |
| `gh pr view --json state,mergeCommit` of a merged, an open and an unknown number | `MERGED` and the commit; `OPEN` and no commit (`mergeStateStatus` is `BLOCKED`); exit 1 and no output |
| `gh api repos/{owner}/{repo}/commits/{merge commit}` | `.parents[0].sha` is the first parent |

## Not measured

The factory box and its sandbox (S-2, S-4). `gh pr merge` itself. A `main` that asks an up-to-date branch. Linux.
