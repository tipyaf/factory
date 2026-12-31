# Probe of REQ-084

2026-12-31, macOS (Darwin 27.2.0), git 2.45.2 (Homebrew) and git 2.54.0 (Apple). Throwaway repositories only, no test suite, no model call, 0 USD. `F` is `.factory/state/steps.jsonl`, `D` is `.factory/state/REQ-001/steps.jsonl`.

| Case | What was seen |
|---|---|
| `main` moves `F`, whose lines are all of `REQ-001`, to `D`; a branch appended a `REQ-002` line to `F`; merge of `main` | no conflict: git reads a rename and the `REQ-002` line lands in `D` |
| The same with `-X no-renames`, or with `merge.renames=false` | 2.45.2 ignores both and follows the rename; 2.54.0 leaves `F` in a modify/delete conflict (index stages 1 and 2) |
| `F` keeps a `factory` line on `main` after the move; the branch appended a request line | content conflict, `F` unmerged in three stages |
| A commit that splits a flat file into two folder files | `git diff -M` shows the larger part as a rename (`R089`); `--no-renames` shows two additions and one deletion |
| A new, untracked folder file | `git status --porcelain` shows the folder only; `-uall` and `git ls-files -o` show the file |
| Two sides create the same folder file | add/add conflict (index stages 2 and 3) |
| A branch and `main` added the same lines, the branch one more; after the hand join, `main` removes one of them; merge of `main` | no conflict, and the file of the branch loses that line |
| `git ls-tree -r` of the state folder, then one `git cat-file --batch` | one process gives the three files; a path the commit does not hold gives `<name> missing` |
| `git merge-base --is-ancestor <commit> main` | exit 0 for an ancestor, 1 for a commit never merged, 128 for a commit the repository does not hold |

## Not measured

Linux. A case-insensitive file system. A shallow clone. The cost of `cat-file --batch` on the files of this repository.
