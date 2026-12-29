# Probe of REQ-077 (2026-12-29, this Mac, Apple git 2.54.0 (Apple Git-157), 0 USD)

Run before the specs, on the points that rest on the operating system or an outside tool.

## Apple's git launcher in the sandbox of a command (S-1)

Profile of the product (`commandProfile`), 10 runs each, median, machine under load.

| Command | `/usr/bin/git` | `$(git --exec-path)/git` |
|---|---|---|
| `git --version`, no sandbox | 9 ms | 5 ms |
| `git --version`, sandbox | 1564 ms | 12 ms |
| `git rev-parse HEAD`, sandbox | 1609 ms | 12 ms |

- 13 git calls by name in one sandboxed shell: 21.7 s with the `PATH` `/usr/bin:/bin`, 0.12 s with the `git-core` folder first.
- The launcher prints `couldn't create cache file '/var/folders/.../T/xcrun_db-*'`, then starts `xcodebuild`.
- `DEVELOPER_DIR` and `xcrun_nocache=1` do not help (about 1.5 s).

## The two folders (S-1)

| Question | Command | Result |
|---|---|---|
| What do they hold besides `git` and `git-*`? | `ls <folder> \| grep -v '^git'` | `mergetools`, and `scalar`, a link to `../../bin/scalar` |
| Is it the same git? | `git --version` of both | Yes: the same version text |
| Is it the same configuration? | `git config --list --show-scope` with `GIT_CONFIG_GLOBAL=/dev/null`, launcher and both folders | Yes: the same two settings (`credential.helper`, `init.defaultbranch`), from the `gitconfig` of the developer folder |

## Not measured

- A Mac with the Command Line Tools only.
- The effect on the time of a whole request check: where Homebrew's git comes first in the `PATH`, as on this Mac, checks are already fast, except a test that sets its own `PATH`.
