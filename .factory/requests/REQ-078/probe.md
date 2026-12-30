# Probe: what git shows of a merge, and the tree of a commit before it exists

git 2.45.2, a repository made for the probe.

| Command | Seen |
|---|---|
| `git log -1 --format= --name-only --no-renames --remerge-diff` on a merge of two parents whose merge commit adds `x` | `x` only: the files that the other side brings are not listed |
| The same on a merge of three parents whose merge commit adds `y` | no path, and `diff: warning: Skipping remerge-diff for octopus merges.` |
| `git write-tree` after `git add -A`, then `git commit`, then `git rev-parse HEAD^{tree}` | the same id |
| `git add -A` with a file staged outside `t/`, `git write-tree`, then `git commit -m … -- t` | the two ids differ |

So: a path check that reads merges with `--remerge-diff` sees nothing of a merge with more than two parents, and must refuse it (S-2). A tree recorded before a commit of some paths only is the tree of that commit only if nothing else is staged (S-4).
