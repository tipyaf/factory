# `fx` command reference

- Data as of `e358909` (`origin/main`, 2026-12-12).
- Method: every usage line, option and summary below was captured from the CLI itself (2026-12-12, Node v26.14.0 — the version the repo requires, `packages/kernel/package.json:10`), running `packages/kernel/src/cli/main.ts` with `--help` only. The CLI has no `--help` flag: `fx --help` is rejected with `unknown option: --help` (`packages/kernel/src/cli/run.ts:29-31`), and each command prints its usage lines to stderr and exits 2 when given `--help` as an argument. The top-level command list was captured with `fx help --help` (the `help` command ignores trailing arguments, `run.ts:34-37`); `fx --version` prints `0.1.0`. One-line purposes come from the registry summaries (captured above) and, where no help text states a purpose, from source comments in `packages/kernel/src/cli/**`, cited as file:line. Nothing else is described here.

## Global usage

```
Usage: fx [--json] <command> [arguments]
```

(`fx help` output; produced at `packages/kernel/src/cli/run.ts:15`.)

| Global flag | Effect | Source |
|---|---|---|
| `--json` | Commands print a JSON document on stdout instead of human text (`run.ts:25`; per-command handling differs, see below). | `packages/kernel/src/cli/run.ts:22-25` |
| `--version` | Prints the kernel version (`0.1.0` at this commit) and exits 0. | `packages/kernel/src/cli/run.ts:26-28` |

Global flags must appear before the command name (`run.ts:23-33`). Exit codes shared by every command: `0` ok, `1` problems, `2` usage (`packages/kernel/src/cli/registry.ts:15`).

Commands (from `fx help` output): `help`, `check`, `gate`, `inbox`, `level`, `question`, `runs`, `spec`, `state`, `story` — registered in `packages/kernel/src/cli/commands.ts:12-24`. Commands added since that capture each have their own section below, with their own date.

## Commands that need a declared actor

A command that records a decision says who made it (REQ-056). Write the actor in front of the command: `FX_ACTOR=user fx ...` when you type it yourself, `FX_ACTOR=orchestrator fx ...` in a Claude session that pilots the work. **Never set it in a shell profile**: a Claude session started from that shell would inherit it and its decisions would be recorded as yours.

| Command | When the actor is checked | Record that names it |
|---|---|---|
| `fx gate override` | after the usage check, before any state file is read | `overrides.jsonl` |
| `fx story correct` | before the story is opened | `corrections.jsonl` |
| `fx story retry`, `fx story restart` | before the story is opened | `overrides.jsonl` |
| `fx spec amend` | before any write or agent run | `amendments.jsonl` |
| `fx spec breakdown`, `architect`, `write` (not with `--no-gate`) | before any agent run | `amendments.jsonl` |
| `fx design <REQ-nnn>` (not with `--no-gate`, not `validate`) | before the terminal check and any agent run | `amendments.jsonl` |
| `fx review accept`, `decide` (`decide --finding` and `--file`: `user` only; `--one-more-round`: `user`, or `orchestrator` that records the user's yes) | before the journal is changed | the journal of the review, outside the repository |
| `fx schedule run` | before the lease; its children inherit the value | none of its own |
| `fx question answer` on a `need` question (`user` only) | before `request.md` or the answer is written | `questions.jsonl` |

Every other command needs no actor, `fx story run` and `fx request run` included. A refusal exits 1 and writes nothing:

| Code | Cause |
|---|---|
| `ACTOR_MISSING` | `FX_ACTOR` is unset or empty. |
| `ACTOR_INVALID` | `FX_ACTOR` is neither `user` nor `orchestrator`. |
| `ACTOR_AGENT_RUN` | `FX_AGENT_RUN` is set: the command runs inside an agent run, where no decision is made. An agent run never receives `FX_ACTOR`. |
| `NEED_ANSWER_USER_ONLY` | `FX_ACTOR` is `orchestrator` on the answer of a `need` question. |

The actor is a declaration, not a proof, and the refusal inside an agent run stops a mistake, not an attack: the sandbox of the run is what denies the write to the main checkout.

## Commands that check the identity of git

When `.factory/project.yaml` holds `project.commit_addresses: no-reply` (REQ-065, [configuration.md](configuration.md)), each command that can end in a commit reads the author and committer identities of git (`git var`, in the main checkout) before anything else:

| Command | Subcommands |
|---|---|
| `fx story` | `red`, `green`, `review`, `fix`, `land`, `run`, `retry`, `correct`, `arbitrate` |
| `fx request` | `run`, `check`, `fix`, `accept`, `sync`, `pr` |
| `fx spec` | `amend`, `write`, `architect`, `breakdown` |
| `fx design` | `<REQ-nnn>` (`validate` commits nothing) |

An identity that is not [accepted](secret-guard.md#the-accepted-addresses), or cannot be read, ends the command with code 1 and `EMAIL_IDENTITY`: no agent is run, no record is written, no commit is made and nothing is pushed. A value of the key other than `no-reply` ends it the same way, with a message that names the key. Without the key there is no check. The other commands, `status` among them, do not change.

## `fx help`

- Usage: `fx help` (a bare `fx` with no arguments prints the same list, `run.ts:34-37`).
- Purpose: "List the commands" (`packages/kernel/src/cli/run.ts:9`, captured help output).
- Options: none.

## `fx box`

- Source: `packages/kernel/src/cli/commands/box.ts`. Added 2026-12-22 (W2 close-out) from the usage lines and source comments on `main` at `a493f1cb`.
- Usage:

```
usage: fx box status [--json] | fx box ci <sha> [--json] | fx box up | fx box upgrade | fx box shell | fx box reach | fx box accept-risk
```

- Purpose: check, start or enter the factory box, or check a commit in it (REQ-048, REQ-051).

| Subcommand or option | Effect |
|---|---|
| `status` | The repository's recipe version, the box's, and the problems between them. |
| `up` | Runs `box-up.sh`, then fails on any problem of the box status. Refused when the box is ahead, or when a newer recipe started in it (`BOX_AHEAD`), but only when its status can be read. |
| `upgrade` | Brings the box to the repository's recipe; refused when the box is ahead, or when a newer recipe started in it (`BOX_AHEAD`), and when its status cannot be read. |
| `shell` | Opens a shell in the box. |
| `reach list|add|remove` | Edits the host's reach list; the box is not touched. |
| `accept-risk` | A person in a terminal accepts, once, that project code runs on this computer outside the box. |
| `ci <sha>` | Checks a commit in the box and posts the commit statuses. |

## `fx check`

- Summary (captured): "Check test coverage of the ACs: check coverage [<REQ-nnn> ...]" (`packages/kernel/src/cli/commands/check.ts:282`).
- Usage (captured 2026-12-24, `check.ts:28`):

```
usage: fx check coverage [<REQ-nnn> ...] | fx check impacted <file> ... | fx check debt <REQ-nnn> | fx check secrets [--staged | --stdin | --files [<path> ...]] | fx check supply-chain | fx check audit | fx check sast [--tracked <file>] | fx check emails (--staged | --commits <head> [--without <rev>]... [--without-remote <name>]) | fx check scope --base <commit> [--head <commit>] [--json] | fx check accepted --base <commit> [--head <commit>] [--json]
```

| Subcommand | Arguments | Purpose | Source |
|---|---|---|---|
| `coverage` | `[<REQ-nnn> ...]` — zero or more request ids; with none, every request of the project is checked (`check.ts:312`) | "every AC is named by a test title, within the budget (REQ-008/S-2)" | `check.ts:279` |
| `impacted` | `<file> ...` — one or more files; errors with the usage line when none given (`check.ts:46-49`) | "the test files that import, directly or not, the given files (REQ-015/S-3)" | `check.ts:44` |
| `debt` | `<REQ-nnn>` — exactly one request id (`check.ts:70-74`) | "the advisory findings of the request's latest reviews (REQ-016/S-1)" | `check.ts:68` |

Options: `--json` is accepted in the command arguments (`check.ts:284`) as well as globally.

Three more subcommands come from REQ-057 (added 2026-12-23):

| Subcommand | Purpose | Exit codes |
|---|---|---|
| `secrets [--staged \| --stdin \| --files [<path> ...]]` | Looks for secrets ([secret-guard.md](secret-guard.md)): in the tracked files, in the added lines of the index, in one text, or in the whole text of the given files (a missing path is skipped). It prints the pattern or the variable, never the value. With `--json` each finding also has a `scrypt:` fingerprint, for the allow file. | 0; 1 on `SECRET_FOUND` or `SECRET_ALLOW_INVALID`; 2 on wrong usage, a git failure or an unreadable file |
| `supply-chain` | Refuses a version range (`SUPPLY_VERSION_RANGE`), a `uses:` not pinned by commit with its version in a comment (`SUPPLY_USES_UNPINNED`), a weakened install setting, a key of `pnpm-workspace.yaml` or of `pnpm` in the root `package.json` that is not on the short list of accepted ones, a tracked `.npmrc`, and any pnpm hook file or folder but the root `.pnpmfile.cjs` with its known content (`SUPPLY_SETTING`), and a file it cannot read, `package.yaml` and `package.json5` included (`SUPPLY_FILE_INVALID`). `minimumReleaseAgeExclude` may only list plain package names, each with one exact version at most. No network. | 0; 1 on a problem; 2 on wrong usage or a git failure |
| `audit` | Runs `pnpm audit` and refuses a high or critical advisory (`AUDIT_ADVISORY`), a report it cannot read (`AUDIT_UNREADABLE`) and a bad exception (`AUDIT_ALLOW_INVALID`). It needs the network. | 0; 1 on a problem; 2 on wrong usage |

An exception to the audit is an entry of `.factory/security/audit-allow.yaml`: `format: 1` and `allow`, a list of `{ advisory: "GHSA-...", reason, expires }`, at most 30 days ahead. It is only for an advisory that does not reach our code, and the reason says why ([ADR-0079](../decisions/ADR-0079-no-legacy.md)); the command does not check this.

One more subcommand comes from REQ-062 (added 2026-12-23):

| Subcommand | Purpose | Exit codes |
|---|---|---|
| `sast [--tracked <file>]` | Runs the pinned Opengrep with the rules of the kernel (`packages/kernel/sast/rules.yaml`) on every tracked JavaScript and TypeScript file, tests included, with no network. `--tracked` gives the list of tracked files for a sandbox that hides the repository. When a rule stopped at the depth limit, a `note:` line names it. It ends with `<n> problems in <n> files, <n> accepted`. | 0; 1 on a problem; 2 on wrong usage or outside a project |

What `check sast` needs: `opengrep` in `PATH`, of the version pinned in `packages/kernel/package.json`, with the SHA-256 written there for the platform. Pinned platforms: macOS arm64 and Linux arm64. The kernel never downloads it.

It refuses rather than pass when the scan did not happen or was reported partial: no binary or another one (`SAST_BINARY_MISSING`, `SAST_BINARY_MISMATCH`), a platform with no measured run (`SAST_PLATFORM`), rules that do not load or whose canary is not reported (`SAST_RULES_INVALID`, `SAST_CANARY_MISSED`), a list or a file it cannot read, or a file whose text the scanner would not read as it is stored, because it has the attribute `working-tree-encoding`, whatever its value, or because it holds a NUL byte, as UTF-16 text does (`SAST_LIST_FAILED`; where git cannot run, with `--tracked`, only the NUL byte is looked for), a file not scanned (`SAST_SCAN_INCOMPLETE`), a run that fails, takes too long or writes a report it cannot read (`SAST_RUN_FAILED`, `SAST_TIMEOUT`, `SAST_REPORT_INVALID`).

Two analyses are partial and still pass. A chain of calls longer than 3 from a source to a sink is not followed: Opengrep says so per rule, the command prints the `note:` line, and the exit code does not change. A flow through a function with a very large number of branches is lost with no warning at all (seen at 1,000 and 1,200 branches, verification of PR #213).

One more subcommand comes from REQ-065 (added 2026-12-24):

| Subcommand | Purpose | Exit codes |
|---|---|---|
| `emails --staged` \| `emails --commits <head> [--without <rev>]... [--without-remote <name>]` | Refuses a private e-mail address ([secret-guard.md](secret-guard.md#e-mail-addresses-fx-check-emails)). `--staged` judges the identities that git would give a commit now and the lines that the index adds. `--commits` judges each commit reachable from `<head>` and from no `--without` revision and no remote branch of `--without-remote`: its identities, names, message and added lines. No output holds a refused address. With `--json` as the other subcommands. | 0; 1 on `EMAIL_FOUND`, `EMAIL_IDENTITY` or `EMAIL_SCAN_FAILED` (an unknown revision, a value that starts with `-` and a git failure included); 2 on wrong usage |

A finding (`SAST_FINDING`) is accepted only through `.factory/security/sast-baseline.yaml`: `format: 1` and `accept`, a list of `{ rule, path, text, count, reason }`. `text` is the lines of the finding, each without the white space at its ends, joined by one space; `count` is the number of findings with this rule, path and text, so a new unsafe caller of an accepted helper needs a new review. An entry that matches nothing or another number is refused (`SAST_BASELINE_STALE`, `SAST_BASELINE_COUNT`, `SAST_BASELINE_INVALID`). Inline ignore comments and ignore files of the repository are not read.

Two more subcommands come from REQ-067 (added 2026-12-24; [code-quality.md](code-quality.md)). `--head` is `HEAD` when it is not given; both read commits, never the files of the checkout.

| Subcommand | Purpose | Exit codes |
|---|---|---|
| `scope --base <commit> [--head <commit>]` | Says what a change is (`document`, `tested-document` or `code`) and which checks it needs, each with its reason, by the table `.factory/check-scope.yaml` of the base commit. No table, a table or a list of changes it cannot read: `code`, and every check. | 0; 1 on `SCOPE_TABLE_INVALID` (the change breaks the table); 2 on wrong usage, or when `<base>` is not an ancestor of `<head>` or one of them is not a commit |
| `accepted --base <commit> [--head <commit>]` | Refuses a list of accepted findings (`eslint-suppressions.json`, `.knip-suppressions.json`, `.jscpd-baseline.json`) with a new entry or a higher count and no reason in `.factory/quality/accepted.yaml`. | 0; 1 on a problem (`ACCEPTED_...`); 2 on wrong usage, or when `<base>` is not an ancestor of `<head>` or one of them is not a commit |

## `fx clean`

- Source: `packages/kernel/src/cli/commands/clean.ts`, `loop/clean.ts`, `story/clean.ts`. Added 2026-12-29 (REQ-080/S-1).
- Usage: `fx clean [--apply]`, run in the main checkout. Any other argument exits 2.
- Purpose: list, then remove, the branches and worktrees that a merged request left. Without `--apply` nothing changes. It asks `origin` for the commit of the main branch and fetches nothing.

| Item | Goes when the remote main branch |
|---|---|
| `fx/REQ-n/S-m` | has the merge `land(REQ-n/S-m)` of its tip. |
| `fx/REQ-n/integration` | holds its tip and a landing merge of the request, and no story branch of the request stays. |
| worktree under `<repo>.worktrees/` on such a branch | the branch goes. |
| detached worktree there, in a folder `REQ-n` or `REQ-n-...` | holds its head, and the integration branch of the request goes. |

A worktree is kept, with its branch, when it has a modified or untracked file, an index entry marked `skip-worktree` or `assume-unchanged`, an ignored file outside `node_modules`, `.vitest` and `.fx`, a submodule, a `.git` entry below its root, a lock of git, or a check that cannot be made. A branch held by the main checkout or by a worktree elsewhere stays, as does one that a rebase or a bisect holds in any worktree. Each worktree is checked again once the lock of the list of worktrees is held, so no wait for that lock stands between the check and its removal.

**Content, not stored state.** `fx clean` and `fx clean checkout` trust neither what git stored about a file nor what the repository tells git to overlook. Beside `git status`, which tells what the index changes against `HEAD`, the program lists the files on the disk itself and compares them with the entries of `git ls-files -s`: names and contents as bytes, the type (file or link) and the executable bit. No setting of the repository (`core.ignoreCase`, `core.symlinks`, `core.fileMode`, `core.autocrlf`, a stored date) hides a file or a change from this. A file that no entry names, and a tracked file that differs, keep the folder and are named. Nothing is written.

A tracked file is unchanged when its bytes are the stored ones, or those that a checkout would write from them (`git cat-file --filters`: line endings, `ident`, `working-tree-encoding`). So a file saved with other line endings than a checkout gives, or text typed inside `$Id:...$`, keeps. Another spelling of a tracked name that the disk takes for the same file (case, form of an accent) is that file. A link or an executable bit that the disk or a setting did not keep reads as changed: a doubt keeps.

Every filter that the configuration names (`filter.<name>.*`, any scope, `lfs` included) is turned off by its name, so none runs, also when git removes the worktree. A file that a filter really changes, git-lfs files included, therefore reads as modified and keeps the folder, and the reason says `compared with every filter off`. A filter name that is not UTF-8 cannot be turned off and keeps.

**Not seen.** Empty folders, times, permissions other than the executable bit and extended attributes are not compared. The program does not enter `node_modules`, `.vitest` and `.fx`: there, only `git status` names what is not ignored.

Run from a linked worktree, the command acts on the main checkout, and that checkout's scheduler and sync guard it.

Each line says `remove` or `keep`, the kind, the name and the reason. The line of a worktree also names the commits that only the reflog of its `HEAD` names. `--json` prints `{ items, problems }`. A kept item is not a problem.

| Code (exit 1) | Cause |
|---|---|
| `CLEAN_REMOTE_UNKNOWN` | `origin` does not answer with the main branch. |
| `CLEAN_REMOTE_UNFETCHED` | The repository does not have that commit: run `git fetch`. |
| `CLEAN_RUN_LIVE` | `--apply` while a run is alive or cannot be told. |
| `ACTOR_AGENT_RUN` | `--apply` inside an agent run. |
| `CLEAN_FAILED` | git refused a removal, or the lock of the list of worktrees stayed held for 60 seconds; the other items still go. |

## `fx clean checkout`

- Source: `packages/kernel/src/cli/commands/clean.ts`, `loop/clean-checkout.ts`, `story/clean-checkout.ts`. Added 2026-12-29 (REQ-080/S-2).
- Usage: `fx clean checkout <folder> [--raw-to <folder>] [--apply]`. The folder is another checkout of this project: the program looks for none. A relative `<folder>` or `<d>` is read from the folder the command is typed in. A missing folder or another argument exits 2.
- Purpose: remove a whole checkout when nothing is kept there alone. Without `--apply` nothing is written or removed, and the command says what would be copied and removed, or why the checkout is kept.

The checkout is kept, and each reason is printed, for:

- a modified or untracked file, or an index entry marked `skip-worktree` or `assume-unchanged`;
- an ignored file outside `node_modules`, `.vitest`, `.fx` and `.factory/state/raw/`;
- a submodule, a `.git/modules` entry or a `.git` entry below the root;
- a stash or a linked worktree;
- a commit, of a ref, `HEAD`, a reflog or no ref at all, that the `origin` of the current checkout does not hold, or an annotated tag it does not have (the commit of a [copy of discarded files](#the-copy-of-discarded-files) that no ref names any more does not count);
- an `origin` or a current checkout that is, or borrows its objects from, the folder; an `origin` that does not answer;
- a file under `.fx/torn/` or `.fx/discarded/`, or `.fx/sync`;
- a run, a command or a scheduler lease that is alive or cannot be told;
- anything but outputs of runs in the raw folder;
- a raw output not older than 30 days, without `--raw-to`, or with other bytes at the destination;
- a check that cannot be made.

**Not checked.** The folder is removed whole. The hooks, `info/exclude` and the configuration of its `.git` go with it, and another clone that borrows its objects (`git clone --shared`) is not looked for: only the current checkout and its `origin` are asked. The list without `--apply` says so.

With `--raw-to <d>`, each raw output not older than 30 days goes to `<d>/<checkout folder name>/` (mode `0700`, marked by the file `.fx-raw-copy`), with mode `0600`, and is read back and compared. Every reason is then judged again, the checkout is removed, and `<folder>.worktrees` when empty. Only then are the outputs older than 30 days removed from the marked folders directly under `<d>`, each judged again just before; one that stays is named (`oldCopiesLeft`) and does not change the exit code.

`--json` prints `{ plan, removed, problems }`. Without `--apply` the exit code is 0, kept or not; with `--apply` it is 0 when the folder is gone and 1 when a reason keeps it.

| Code (exit 1) | Cause |
|---|---|
| `CLEAN_CHECKOUT_REFUSED` | The folder is not judged: it is, holds or lies inside the current checkout, is not a main checkout, is of another project, or is a link; or the destination is a link, lies inside the folder, or holds an unmarked or open folder of that name. |
| `CLEAN_CHECKOUT_COPY` | A copy failed or differs; nothing of the checkout is removed. |
| `CLEAN_CHECKOUT_FAILED` | A removal failed. |
| `ACTOR_AGENT_RUN` | `--apply` inside an agent run. |

## `fx clean log`

- Source: `packages/kernel/src/cli/commands/clean.ts`, `loop/clean-log.ts`, `story/clean-log.ts`. Added 2026-12-29 (REQ-080/S-4).
- Usage: `fx clean log <file> [--keep-days <n>] [--apply]`, `<n>` a whole number of at least 1, 7 by default. A missing `<file>`, a wrong `<n>` or another argument exits 2.
- Purpose: keep the recent entries of a log and archive the rest. Without `--apply` it says how many entries stay and how many move, and writes nothing.

An entry starts at a line that begins with a UTC time `YYYY-MM-DDTHH:MMZ` or `YYYY-MM-DDTHH:MM:SSZ` and holds the lines up to the next such line; the lines before the first entry are the header.

With `--apply`, when an entry is older than the delay, the file is renamed to `<file>.<YYYYMMDDTHHMMSSZ>.archive` beside it, so the archive holds every byte. The file is then opened for appending, with its old mode, and gets the header, a line that names the archive and the entries not older than the delay. A link made at `<file>` meanwhile is not followed: the run is refused and the archive keeps every entry. Nothing is truncated: a writer that makes the file again meanwhile keeps its lines, and one that holds the old file open writes into the archive. No archive is removed.

`--json` prints `{ counts }`, `{ archive }` with `--apply` (`null` when nothing moved), or `{ problems }`.

| Code (exit 1) | Cause |
|---|---|
| `CLEAN_LOG_REFUSED` | The path is not a regular file, is a link or lies under a `.factory` folder; the file has no entry; the archive name is taken; or a link was made at the path during the move. |
| `ACTOR_AGENT_RUN` | `--apply` inside an agent run. |

## `fx context`

- Source: `packages/kernel/src/cli/commands/context.ts`. Added 2026-12-22 (W2 close-out) from the usage lines and source comments on `main` at `a493f1cb`.
- Usage:

```
usage: fx context report [--by agent|step|request|target] [--target <id>] [--json] | context tune [--apply] [--json]
```

- Purpose: report on and tune the context of agent runs (REQ-035, ADR-0069).

| Subcommand or option | Effect |
|---|---|
| `report` | Figures of the recorded runs, grouped by `--by`, for one `--target` when given. |
| `tune` | Prints the proposed context settings; `--apply` records the tuning and the alerts not already recorded. |

### Agent runs keep no engine session

Added 2026-12-29 (REQ-080/S-3). The call of every agent run, on the host and in a container, has `--no-session-persistence`, so Claude Code saves no session of the run on disk. No run resumes a session: a restarted run is a new one with a handoff.

`scripts/context-cost.mjs` reads the session files of the repository, so it no longer counts the agent runs made after this change. The raw output and the record of each run are unchanged.

## `fx design`

- Source: `packages/kernel/src/cli/commands/design.ts`. Added 2026-12-22 (W2 close-out) from the usage lines and source comments on `main` at `a493f1cb`.
- Usage:

```
usage:
  fx design <REQ-nnn> [--no-gate]
  fx design validate <REQ-nnn>
```

- Purpose: design a request (REQ-032). The session needs [a declared actor](#commands-that-need-a-declared-actor), unless `--no-gate` is given.

| Subcommand or option | Effect |
|---|---|
| `<REQ-nnn> [--no-gate]` | The design session on a terminal. |
| `validate <REQ-nnn>` | A person's validation of a gated design dossier. |

## `fx gate`

- Summary (captured): "Run, show or override a stage gate: gate <stage>|status|override ..." (`packages/kernel/src/cli/commands/gate.ts:184`).
- Usage (captured, `gate.ts:21-26`):

```
usage: fx gate <stage> <REQ-nnn/S-n>
       fx gate status <REQ-nnn/S-n>
       fx gate override <stage> <REQ-nnn/S-n> --reason "<text>" --cause code|test|spec|environment|kernel
```

Stages: `specs` and `build` (`packages/kernel/src/gate/required-items.ts:2`, listed in the unknown-stage error at `gate.ts:161`). Targets must match `REQ-nnn/S-n` (`gate.ts:188`, `TARGET` from `packages/kernel/src/gate/checklist.ts`).

| Subcommand | Purpose | Source |
|---|---|---|
| `<stage> <REQ-nnn/S-n>` | Runs the gate for the stage and appends its record (`gate.ts:181`: REQ-003/S-4) | `gate.ts:159-179` |
| `status <REQ-nnn/S-n>` | Shows, per stage, "pass <time>", "(overridden)" or "no valid gate" (`gate.ts:50-53`) | `gate.ts:43-57` |
| `override <stage> <REQ-nnn/S-n> ...` | Records an override of a stage gate (REQ-003/S-5) | `gate.ts:72-101`, `gate.ts:181` |

Options for `override`: `--reason "<text>"` and `--cause code|test|spec|environment|kernel` (usage line, captured; parsed by `parseReasonAndCause`, `gate.ts:74`). It needs [a declared actor](#commands-that-need-a-declared-actor). `--json` is global only (`gate.ts:47`, `gate.ts:92`, `gate.ts:98` read `context.json`).

The `specs` gate of a request of W3 to W5 also checks its security items (REQ-057): the `Notes` of `request.md` hold a line `Items this request cites: SEC-nnn, ...` or a line `No security item: <reason>`. Problems: `SECURITY_ITEM_MISSING`, `SECURITY_ITEM_UNKNOWN`, `SECURITY_WAVE_UNKNOWN`, `SECURITY_PLAN_MISSING`, `SECURITY_PLAN_INVALID`, `SECURITY_CHECKLIST_MISSING`. A request with more than five stories gets the warning `REQUEST_STORIES_MANY`; `fx gate specs`, `fx spec amend` and `fx spec write` print it on stderr as `warning: ...`, and it does not change the exit code.

**Limits: a W3 to W5 request still passes with no security item in three cases.** Each needs a wrong label or an older record:

- its front matter says another wave (`W0`, `W1`, `W2` or `W6`) by mistake and no lot of the plan holds it yet. When its row is added to the plan later, the old gate record stays valid, because the plan is not among the fingerprints. The next run of the gate refuses it;
- its front matter has the same mistake, the plan file cannot be read, and the project names no checklist (`paths.security_checklist`);
- its specs gate passed before this check existed.

## `fx inbox`

- Summary (captured): "List what waits for the human: inbox [--json]" (`packages/kernel/src/cli/commands/inbox.ts:58`).
- Usage (captured, `inbox.ts:62`):

```
usage: fx inbox [--json]
```

- Purpose: lists what waits for the human (REQ-012/S-7, `inbox.ts:55`).
- Options: `--json`, accepted in the command arguments (`inbox.ts:60`). Any other argument is rejected (`inbox.ts:61-64`).

## `fx level`

- Summary (captured): "Check the promotion criterion of the autonomy level: level check" (`packages/kernel/src/cli/commands/level.ts:20`).
- Usage (captured, `level.ts:10`):

```
usage: fx level check [--json]
```

- Purpose: "Check the promotion criterion of the autonomy level" (REQ-012/S-2, `level.ts:17`).
- Subcommands: `check` — the only accepted form (`level.ts:24-27`).
- Options: `--json`, accepted in the command arguments (`level.ts:22`).

## `fx plan`

- Summary: "Check or render the lot tables of 03-waves from the plan: plan check, plan render" (`packages/kernel/src/cli/commands/plan.ts`).
- Usage:

```
usage: fx plan check [--json]
       fx plan render [--json]
```

- Purpose: the lot tables of `docs/bootstrap/03-waves.md`, between the lines `<!-- plan-table: <name> -->` and `<!-- /plan-table -->`, are generated from `.factory/plan.yaml` and the story files of `.factory/requests/` (REQ-044/S-2). The text outside the markers is never changed.
- Subcommands: `check` exits 0 when the plan has no problem and the file equals the rendered text; otherwise it prints each problem (`PLAN_TABLE_MISSING`, `PLAN_TABLE_UNKNOWN`, `PLAN_TABLE_MARKER`, `PLAN_TABLES_STALE` when only the text differs) and exits 1. `render` writes the rendered text into the file and exits 0, or prints the problems, writes nothing and exits 1.
- Options: `--json` prints one document `{ ok, problems }`.
- Exit codes: 0 all is well, 1 problems, 2 wrong usage.

## `fx question`

- Summary (captured): "Answer a question of an agent: question answer <Q-id> --text \"<answer>\"" (`packages/kernel/src/cli/commands/inbox.ts:81`).
- Usage (captured, `inbox.ts:87`):

```
usage: fx question answer <Q-id> --text "<answer>" [--json]
```

| Subcommand | Arguments | Purpose | Source |
|---|---|---|---|
| `answer` | `<Q-id>`, `--text "<answer>"` (non-empty text required, `inbox.ts:86`) | Appends an answer record for an agent question (REQ-012/S-7) | `inbox.ts:78`, `inbox.ts:92-99` |

Options: `--text "<answer>"` (required), `--json` accepted in the command arguments (`inbox.ts:83`).

### A question of the kernel (REQ-076)

- **Topic `need`**: the Need of the request is not enough. Only the user answers it, with `FX_ACTOR=user`; without it, or with `orchestrator`, the command exits 1 and records nothing. The text is added, word for word, as a new paragraph at the end of `## Need`. A text with a line that starts with `#`, that holds `<!--` or leaves a code fence open is refused. For a `feature` request with a validated design, the added text makes the design gate and its validation stale, and the question says so.
- **Topic `correction`**: something that the kernel no longer tries to correct by itself. Do what the question recommends, then answer. The answer adds nothing to the Need; on the `specs` stage it goes into the next run of the spec writer.

## `fx red-check`

- Source: `packages/kernel/src/cli/commands/red-check.ts`. Added 2026-12-22 (W2 close-out) from the usage lines and source comments on `main` at `a493f1cb`.
- Usage:

```
usage: fx red-check <REQ-nnn/S-n> --root <main checkout> [--stop-hook]
```

- Purpose: show the lint and type problems the kernel refuses in the red tests (REQ-050).

| Subcommand or option | Effect |
|---|---|
| `--root <main checkout>` | The checkout that holds the records and the configuration. |
| `--stop-hook` | The agent's Stop hook: exit 2 with the problems on stderr, else exit 0 with nothing printed, whatever goes wrong. |

## `fx request`

- Source: `packages/kernel/src/cli/commands/request.ts`. Added 2026-12-22 (W2 close-out) from the usage lines and source comments on `main` at `a493f1cb`.
- Usage:

```
usage: fx request run|check|fix|accept|sync|pr <REQ-nnn>
       fx request new <type> --title <text> --wave <W0..W6> --component <id> --need <text> [--screens changed|unchanged] [--json]
```

- Purpose: run the stories of a request in dependency order, or its checks (REQ-022, REQ-027), or create a request (REQ-066).

| Subcommand or option | Effect |
|---|---|
| `run` | Runs the stories in dependency order. A story whose run was ended at a limit (`RUN_TIME_LIMIT`, `RUN_OUTPUT_LIMIT`, `RUN_WORKTREE_LIMIT`, `RUN_MEMORY_LIMIT`, `RUN_CONTAINER_KILLED`) is stopped, not failed: the stories that do not depend on it still run, the others are listed as not started, and the command exits 1; with `--json`, `stopped` and `skipped` hold them (REQ-061). |
| `check` | The request-level checks on the integration branch. Its exit code is the check's own result also when the branch is checked out somewhere: `STATE_COMMIT_CHECKED_OUT` is then printed and the records are to be committed there. Records that hold a secret or that diverged are refused in that case too, with exit code 1. |
| `fix` | A fix round on the request-level findings. |
| `accept` | The request-level acceptance. |
| `sync` | Takes the local main branch into the integration branch. See [Taking main into the integration branch](#taking-main-into-the-integration-branch). |
| `pr` | Opens the request's pull request, or adopts the one that exists, and records it (see [The pull request](#the-pull-request)). Before the push it scans the title, the body and the added lines of each commit to push (`SECRET_FOUND`, `SECRET_SCAN_FAILED`), and it lists in the body each dependency the lockfile adds (`PR_LOCKFILE` when a lockfile cannot be read) (REQ-057). |
| `new` | Creates `.factory/requests/REQ-nnn/request.md` and prints the id and the path (`--json`: `{ ok, request, path }`). See [A new request](#a-new-request). |

### The turn of the machine

Wide checks take turns: one lock for each user of the computer, `machine-turn` in `~/.fx`, shared by every checkout. The system frees it when its holder ends, also when it is killed.

- **Who takes it**: `fx request check` (and so `fx request accept`), from before the first install until after the last check, before the acceptance gate, whether the checks pass or not; `scripts/preflight.sh`, once it knows that a test step will run, until it ends. It then reads the state of git again, so that it proves what stands after the wait. A change that runs no test takes no turn. Stories, gates and reviews go side by side.
- **While it waits**, a command prints at once, then every 5 minutes, `waiting for the machine turn: <command> of <checkout>, pid <pid>, since <time>`, or `unknown holder` when the record of the holder is absent or does not fit its form. It waits as long as it takes; a stop signal ends it. `fx schedule run` prints the same of a stage it started, `<REQ-nnn> <stage> is waiting for the machine turn: <holder>`, once for each holder.
- **Who never waits**: a command whose environment holds `FX_MACHINE=skip` or `FX_AGENT_RUN`. The kernel gives `FX_MACHINE=skip` to every command it runs in a sandbox, and the preflight to every command of its steps.
- **When the turn cannot be taken** (`~/.fx` cannot be made or written, its lock or its record fails): `fx request check` ends with the problem `MACHINE_TURN` and `scripts/preflight.sh` with the same message, both with exit code 1 and before any check. They do not go on without the turn, as two wide checks at once would then say nothing of each other. The message names the folder and the cause. To go on without the turn, while no other wide check runs, set `FX_MACHINE=skip`.
- **Why the limit**: two full runs at once gained nothing and pushed tests over their time limit (2026-12-30). It is looked at again when a measure shows that the machine carries two.
- **A limit left**: a killed command frees the turn while processes it started may still run.

### Taking main into the integration branch

`fx request sync <REQ-nnn>` merges the local main branch into `fx/<REQ-nnn>/integration` without a checkout (REQ-074/S-8). It fetches nothing. A record file that both sides changed gets the lines of both.

- **Output**: `fx/<REQ-nnn>/integration took main at <commit>`, or `already has main at <commit>` when there is nothing to take. With `--json`: `{ head, main, changed, problems }`.
- **Refusals** (exit 1, the branch is not moved): `REQUEST_NO_BRANCH` (one of the two branches is absent), `REQUEST_BRANCH_CHECKED_OUT` (merge there instead), `REQUEST_SYNC_CONFLICT` (one for each file that conflicts), `REQUEST_SYNC_FAILED` (git could not merge) and `REQUEST_BRANCH_MOVED` (run it again).

### The pull request

`fx request pr` needs a passing request check at the tip of the integration branch (state commits aside). It can be run again after a kill (REQ-074/S-8). It asks `gh pr list` for the pull requests from the integration branch to the main branch, and ignores those of another repository.

- **Merged** at the checked head: it prints the URL and exits 0. It pushes and records nothing.
- **One open** at the checked head, once the branch is pushed: it is adopted. None open: one is created, which needs a passing acceptance gate (`REQUEST_NOT_ACCEPTED`).
- **`PR_EXISTS`**: several are open, or the open one is at another head. Nothing is recorded.
- **The record**: `pr_opened` is committed on the integration branch and pushed. When that fails, the command reports `PR_RECORD_NOT_PUSHED`: the pull request is open, its record is not on `origin`. The message says what to run.

### A new request

`fx request new` needs no `FX_ACTOR` and no identity of git, starts no agent, commits nothing and writes no state record but the screen question below. It runs no project code, so it needs no box and no accepted risk.

- `--component` may be repeated; every other option appears once. `--screens` is for the type `bug` only.
- The number is the one after the highest `REQ-nnn` found in `.factory/requests` of the working tree, in the same folder of every local and remote-tracking ref (no fetch), and in the text of `.factory/plan.yaml`. `REQ-010` is skipped: it is reserved for test fixtures.
- Exit code 2, one line per problem and nothing written: a missing, repeated or unknown option; an unknown type; a title that is empty or holds a line break; a wave that is not `W0` to `W6`; a component that `.factory/project.yaml` does not declare; a need that is empty, has a line that starts with `#`, holds `<!--` or leaves a code fence open; a text that `fx spec check` would refuse.
- Exit code 1: the folder of the number already exists, or `.factory/project.yaml` is invalid.
- A bug in doubt leaves [the screen question](#the-screen-question-of-a-bug) in `questions.jsonl`.

### The screen question of a bug

For a bug with no `dossier/`, the screen decision is `design` (a screen changes), `skip` (none does) or `ask` (nothing says). On `ask`, the kernel appends `Does the bug of REQ-nnn change a screen? Answer changed or unchanged.` (id `Q-REQ-nnn-<n>`, recommended `changed`) unless one is already open. Answer it with `fx question answer`; `fx inbox` lists it. An answer other than `changed` or `unchanged` leaves the doubt, and the next ask appends a new question.

| Command | On the decision |
|---|---|
| `fx request new` | `ask`: appends the question. |
| `fx spec breakdown` (with `--no-gate` too) | Right after its own checks and before any agent run. `design`: `BREAKDOWN_WRITE_DESIGN_NOT_VALIDATED`. `ask`: appends the question, then `BREAKDOWN_WRITE_SCREEN_UNKNOWN`. `skip`: goes on. |
| `fx schedule status`, `plan` | `design` stage: `skip` is `skipped` with its reason; `ask` waits for the `screen answer`; `design` waits for the `design session`. A request with later evidence stays `skipped`; for a bug, a `breakdown.md` or an `architecture.md` with no passing gate of its stage and no story is not such evidence. A breakdown gate refused with `BREAKDOWN_SCREEN_UNKNOWN` is stale once a screen question is answered after it. |
| `fx schedule run` | As above, and appends the question of each request it does not ignore that waits for the `screen answer`. It starts nothing for it. |

### The preflight and the kind of the change

`scripts/preflight.sh` asks `fx check scope` what the change is, by the table of `origin/main`, and starts only the checks it needs.

- The step `scope` gives the kind and the reason. It fails only when the change breaks the table.
- `typecheck`, `lint`, `unused`, `sast`, `flaky`, `shellcheck` and `npx` follow the table; the other steps before the tests always run, `accepted` (`fx check accepted`) included.
- `sast` is `fx check sast`. It runs beside the light steps, and the tests start after its end. It fails where that command refuses, so a change it is needed for has no passing preflight on a machine without the pinned Opengrep.
- `test-linux` runs everything for code, the tests that read the document for a tested document, and nothing for another document. `test-macos` runs for code only.
- A step that is not needed is written `skip not needed for this change`. `scripts/preflight-check.ts` accepts that for the two test steps only when the step `scope` names a kind of document. For the seven steps that follow the table it accepts that skip whatever the kind, `code` included: a change of shell files only is code and needs no `sast`. So the script that writes the block applies the table, and the reviewer reads in the block which steps were skipped. A block whose `sast` step is missing, failed or skipped for any other reason is refused.
- On macOS, `test-macos` counts what it ran: `pnpm test:macos exit 0, <n> test files and <n> tests passed`. It fails when no test passed, because Vitest exits 0 when it finds none.
- The commit of `HEAD` and the state of the files are read at the start, before any step of the preflight, and at the end, after the last step. A run that takes the turn of the machine reads them again once it holds it, and this second reading is its start: a commit made during the wait is the one the run proves. `clean` passes only when both states are empty and the commit is the same; else it says what is true: uncommitted changes at the start, `HEAD moved during the run`, or other uncommitted changes at the end, whose paths are on stderr. A state that `git status` cannot read, at either time, fails `clean` too. The `head` line of the block is the commit of the start. A change made and undone during the run is not seen.
- `flaky` runs each changed test file 3 times. The runs go side by side, `VITEST_MAX_WORKERS` of them at most and never more than 8; one at a time when it is not a whole number of 1 or more. The runs of the files under `test/integration/host/` go last, one at a time. The output of each run is written whole on stderr when it ends, under its file, attempt and exit status. No run is done again.
- After a full test run, each file under an `integration` folder whose tests take over 90 s, in `test:linux` or in `test:macos`, is named on stderr (`preflight: slow test file: ...`). It is a report only: no step, block or exit status changes.

### The preflight after a request check

`fx request check` records `request_checked` in `.factory/state/steps.jsonl`, with the commit it checked and the platform it ran on. On macOS, `scripts/preflight.sh` does not run again the component tests that this record already passed.

It relies on the record only when all of this holds; in any other case it runs everything and prints the reason:

- the record passed on macOS, ran the unit and the integration tests of each component, and is the latest one for this code;
- the checked commit is an ancestor of the head, and the two differ only in `.factory/state/*.jsonl` and in the request's `checklists/acceptance.yaml`;
- `origin/main` was merged before the check;
- every test of a package is in the `test/unit` or `test/integration` folder of a component that `origin/main` declares in `.factory/project.yaml`, the only tests a request check runs.

It then runs the host tests (`test/integration/host/`) and the tests of `scripts/`, once each, after the same first checks as `test:linux` and `test:macos` (test files, toolchain pins, platform tests, gate canaries). Type check, lint and the other steps are the same, and `flaky` still runs every changed test file 3 times.

The block names the record (`relies request-check REQ-nnn <sha>`). The reliance serves the preflight only: it is never a proof for a merge. The record is a file of the branch, so `scripts/merge.ts` takes as the proof of the macOS tests only the log of a full `pnpm test:macos`, or the log of a preflight of that head whose `test-macos` step ran the whole list; each must count test files and tests that passed. A request pull request whose preflight was reduced still needs the separate `pnpm test:macos`. No hosted check reads the block: only `scripts/merge.ts` does.

`scripts/merge.ts` also refuses every pull request, documentation included, that has no review of the head it merges. It asks [`fx review gate`](#fx-review) of `main` in the read clone, with the folder that `FX_REVIEW_RECORDS` names: on `pass` the review of the kernel is enough, on `refused` or without a clear answer it refuses, and on `closed` only a report decides. The report is `verify-pr-<number>.md` in a folder of `FACTORY_PROOF_DIRS` (no other name is read, also for a second review), and its first line is exactly `VERDICT GO <full 40-character head sha>`. It refuses a missing or unreadable report, a NO-GO, another or a short sha, and a report with a second, different line that starts with `VERDICT`. When several folders hold the report, each one must pass. A new commit on the branch needs a new review, with one exception: when `main` was joined and nothing else changed, [`fx review keep`](#fx-review) keeps the GO of the kernel for the new head, and the gate answers `pass`. While the gate is `closed`, there is no exception: the report must name the new head.

For a code pull request `scripts/merge.ts` also runs `fx check sast` on the result of the merge, with the kernel, the rules and the pin of `main`, and refuses anything but 0 problems ([code-quality.md](code-quality.md)). The Opengrep that the pin names must be in `PATH` where the script runs. The scan is long, so the state of the pull request, its checks, its alerts and its distance to `main` are asked of GitHub once it has ended.

It also refuses its own code (the script, `check-records.sh` and what it imports) unless it is a commit of `main`, as the read clone knows `main`, with no uncommitted change, and `scripts/`, `packages/kernel/src`, `packages/kernel/sast` and `packages/kernel/package.json` are the same as `main` has now: a pull request is never judged by its own version of the gate, nor by an old one. The kernel of the read clone, which judges, is held to the same rule; when the script answers `update that checkout`, pull `main` there. Run it as `node "$FACTORY_READ_CLONE/scripts/merge.ts"`, or from a clean checkout of `main`.

Whether a pull request is code comes from `fx check scope`: the kernel of the read clone and the table `main` has now, on the result of the merge ([code-quality.md](code-quality.md#which-checks-a-change-needs)). Without a clear answer it is code.

What the reliance on a request check gives up:

- The request check runs inside the command sandbox, where the kernel applies no profile of its own. A test outside `test/integration/host/` that starts a command has not run with that profile applied. The host tests, which prove the sandbox, still run.
- The record is a file of the branch. Who can write the branch can write the record, as they can write the block. The preflight may then be reduced for no reason; the merge gate asks the full run all the same.
- Only a record written by a main checkout that holds this change has a platform. An older one gives a full run.

## `fx review`

- Source: `packages/kernel/src/cli/commands/review.ts`. Added 2026-12-24 (REQ-068, lot 3.15).
- Purpose: the review of a pull request, with a verdict computed by a script. A person or a session writes a file of findings; `fx` chooses what must be read, checks each statement of the file, computes the verdict and keeps the record. The text that the reviewer follows is `packages/kernel/playbooks/pull-request-review/review.md`, read from `main`; the form of the file is `findings.schema.json` beside it.
- Built with REQ-070: `run`, which does the whole review in the factory box, the proofs that the kernel runs again, and `compare`, which measures two versions of the review. Built with REQ-069: `keep`, which keeps a GO when only `main` was joined, and `gate`, which answers a merge from the records. `scripts/merge.ts` asks `gate` before each merge: a GO of `run` counts there once the gate is open for this version of the review and this kind of change; while it is `closed`, the report `verify-pr-<number>.md` decides. The script `review-in-box.sh`, named by the request, lives outside the repository, with the notes of the orchestrator.

| Action | Effect |
|---|---|
| `prepare --pr <n> --head <sha> --facts <file> --out <new folder>` | Computes the round, writes the inputs of the review in the new folder and `description.md` beside it, and adds the attempt to the journal. |
| `lint --repo <clone> --input <folder> --review <file>` | Checks the form of the file and each quote, for the reviewer. It gives no verdict. |
| `check --pr <n> --head <sha> --review <file> --log <file>` | Checks the file for the last attempt, computes the verdict and adds the record. One attempt gives one record at most. |
| `answer --pr <n> --head <sha> --file <file>` | One answer for each open finding of a NO-GO: `corrected`, `disputed` or `left`. |
| `accept --pr <n> --head <sha> --finding <id> --print <fingerprint> --changed-by-me yes\|no --reason <text>` | Accepts a medium or low finding. |
| `decide --pr <n> --head <sha> (--finding <id> --print <fingerprint> \| --file <path> \| --one-more-round) --name <name> --reason <text>` | Only the user lets a finding or an unread file pass (`REVIEW_USER_ONLY`). The user allows a fourth round; the command is run by the user, or by the orchestrator that records the user's yes under its own name and quotes it in `--reason`. The kernel does not check that yes: the journal keeps the actor and the reason. |
| `status --pr <n> [--head <sha>]` | The rounds, the verdict of now, and each open finding with its fingerprint. |
| `run --pr <n> --head <sha>` | The whole review: `prepare`, the session in the box, the proofs, `check`, the record. It starts on the machine that holds the records. |
| `keep --pr <n> --head <sha>` | Keeps the GO of the last record for a new head that did nothing but join `main`. It starts on the machine that holds the records, with the kernel of `main`. |
| `gate --pr <n> --head <sha>` | Says whether the records let this head be merged: `closed`, `pass` or `refused`. It changes nothing and fetches nothing. |
| `compare run --version <commit>:<model>:<effort>:<mode> (two or more) --runs <n> --max-usd <amount> [--cases <id,id>]` | Reviews each case of the branch `review-set` with each version of the review, `<n>` times, and keeps every trial. |
| `compare run --continue <id> --max-usd <amount>` | Runs only the trials of that comparison that are missing or not done. |
| `compare label <id> --file <labels.json> --by <name>` | Keeps the judgement of a person on each finding of the trials. |
| `compare show <id>` | The counts of each version. No text of a finding. |
| `prepare --trial`, `check --trial` | The same for any two commits, without a pull request and without a kept record. `check --trial` never exits with 0. A review text older than REQ-070 is refused (`REVIEW_SCHEMA`). |

**From a refusal to a GO.** `prepare`, the session, `check`: a NO-GO. Correct or dispute, push, then `answer` for the new head, `prepare` again (it says the round) and `check`. After round 3, the user can allow one more, once; the orchestrator may record the user's yes. The kind of a round is `code` when the change still touches a code file, else `documents`: a code file that the change put back does not count. In the round that puts it back, that file is still read, and the proofs run with the dependencies installed. A later round does the same only while the last one left the file unread; after that, the proofs of a change without another code file run without the dependencies. `prepare --pr`, `check --pr`, `run`, `keep`, `answer`, `compare run` and `compare label` are refused inside an agent run (`ACTOR_AGENT_RUN`): the session that reviews runs `lint` only. An attempt prepared before REQ-070 cannot be checked (`REVIEW_SCHEMA`): run `prepare` again, which uses no round.

**`fx review run`** reads the section `review` of `.factory/project.yaml` on `origin/main` ([configuration.md](configuration.md)). It needs the box (`limactl shell`), and it costs money: one session at most `session_usd`, one run at most `total_usd`, with the reserve that a session can pass its ceiling by one answer.
- The session gets a new folder in the box, removed at the end: a clone with the merge base and the head only, the inputs, and for a review of kind `code` the head with its dependencies. The files that the kernel puts in the box come from `origin/main`, never from the change. It has no network but the one of its model, no home folder, and no description until it wrote its guarantees.
- A session that was cut goes on in a new one, twice at most in a run, without using a round. A model that declined, or a session that failed, gives no verdict (exit code 2) and uses no round.
- **The proofs.** After the session, the kernel runs the command of each finding twice in the box, as the head is and without the defect. The proof is accepted only when the first shows the defect and the second does not; otherwise the finding is `plausible`. From round 2 on, a finding with an accepted proof is `closed` only when that proof is `gone` on the new head, another one only on a line of a file that changed since, and a high one is withdrawn only on a proof that the kernel ran. A review by hand runs no proof, so it cannot close a finding that has one.
- **The withdrawn findings.** `prepare --pr` and `run` add the fact `withdrawn-findings` to the facts: at most 20 findings that earlier reviews withdrew on the files of the change, the newest first, with the reason. It is data for the reviewer and never changes a verdict. A facts file that has a fact of this name already is refused (`REVIEW_FACTS`).

**`fx review keep`** keeps a GO after `main` was joined in the branch, without a new review. It needs a last record that is a `GO` (not a `DECIDED-BY-USER`) and a journal whose every record was made by `run`, and proves by script that:
- each commit after the reviewed head is a merge of `main`, and is the automatic merge that git makes with no setting and no attribute of the machine. One exception: a file `.factory/state/<name>.jsonl` joined by hand, when it holds exactly the lines of both sides, each side in its order. Lines are cut at the byte 0x0A only;
- the change of the pull request is the same before and after, file by file, without the line numbers. Before, it is measured from the merge base of the review itself;
- each proof that closed a finding is still `gone` on the new head. The box is used for these proofs only.

It prints `kept GO <new head> from <reviewed head>`, writes the report `kept-<n>.txt` beside the journal and adds an entry `kept`. The round and the state of the review do not change. Anything else drops the GO: any other commit after the review, even one of state records only, asks for a new review.

**`fx review gate`** prints one line, `REVIEW GATE <closed|pass|refused> <why>`. Read the word, never the exit code: only `closed` sends back to the report `verify-pr-<number>.md`, and `refused` stops the merge. The caller fetches `origin/main`, the head and the branch `review-set` first, and starts the command with the kernel of `main` in a clone where `origin/main` does not hold the head.
- **The gate is open** for the review text, the schema, the model and the effort that `main` asks for now, once a full comparison of that version reaches `review.gate` of `main` ([configuration.md](configuration.md)). Every full comparison made with the same setting and the same commit of the set counts, and the worst run decides. The threshold is read twice: over all the real cases, and over those of the kind of the change (`code` or `documents`). So a change of documents stays `closed` until a set with documents is measured.
- **`closed`** says why: no threshold is decided, this version was not measured, the threshold was not on `main` when the measure started, the measure is not finished, no case of this kind was measured, the threshold is not reached, or a round of the review was made by hand, by another model or at another effort.
- **`pass`** is for the head of the last record, with `GO` or `DECIDED-BY-USER`, and for a head that `keep` kept: the proof of the join is then made again from the commits.
- **`refused`** is for a `NO-GO`, for a head without a record, and for everything that cannot be read or proved: an error never sends back to the other report.

**`fx review compare`** says whether a new version of the review finds more than the old one. It costs money: one session or more for each case, version and run.
- **The set** is the branch `review-set` of the remote, which has no commit of `main`: `cases/<id>.json` holds the two commits of a pull request of the past, its title, its description and the sheet of its known defects. A *planted* case has invented defects, and its head is on `review-planted/<id>`. The branch is written by hand; no command writes it. It is read with git only, no trial gets a text of a sheet, and the clone in the box is refused when it holds an object of the set. The branch is public: who writes the review text must not read it, and no script checks that.
- **A version** is a commit that holds a review text and its schema, a model, an effort and a mode. All versions ask for the same model. The mode is `one` (one pass, as in `run`), `second-pass` (a second pass that gets the guarantees of the first, not its findings) or `joined` (two passes that know nothing of each other, joined in one file). `run` on a pull request accepts `one` only.
- **The money.** Before each trial, what the comparison spent since its start plus `total_usd` of the section `review` is compared with `--max-usd`; the two modes with two passes count it twice. Above it, the command stops with `COMPARE_BUDGET`. For `--continue`, the amount covers what was spent before too. A session that ends without saying its cost counts for `session_usd`.
- **A trial that could not run** (the box does not answer, another model answered) stops the comparison, and `--continue` runs it again. A review that gave no usable file is a result: all its defects are missed.
- **The labels.** After the last trial, `comparisons/<id>/to-label.json` in the folder of the records lists each finding with the defects of the sheet that it may be. A person writes the labels: `{ "format": 1, "labels": [{ "case", "print", "label", "reason" }] }`, where `label` is `{ "defect": "<id>" }`, `"new"` (true, and not on the sheet) or `"false"`, and `reason` has 10 characters or more. This person wrote neither the review text nor the sheet.
- **The rule for the labels**, for every measure after `20261226T175827Z-d8ef8929`. (1) One label for each finding; a finding that states two defects gets the more severe one, its reason names the other, and the other stays missed. (2) Before the measure, each defect of a sheet states one fault, and one that states several is split. A finding gets the label of a defect only when it states that fault; one that states a part of a defect that was not split is `new`, and its reason names the defect. (3) `"false"` only when the finding is shown wrong; a true finding that the sheet does not hold is `new`.
- **The counts** come from the labels alone, the real cases apart from the planted ones, each with its lowest and highest run. `show` names no better version. With one run it says that the spread is not measured.

**The verdict** is `GO`, `NO-GO` or `DECIDED-BY-USER`. Five reasons give a NO-GO: an open finding above `low`, a file left unread, a file that no log shows, a broken state record, and a session that did not finish or whose log was not given. No decision lifts the last two. A high finding or an unread file that the user let pass gives `DECIDED-BY-USER`, never `GO`; a medium finding that the user let pass counts as accepted, and gives `GO`.

**The records** are outside the repository, in the folder that `FX_REVIEW_RECORDS` names ([configuration.md](configuration.md)). `pr-<n>/journal.jsonl` holds one line for each attempt, record, answer and decision, each with the sha256 of the line before; every command stops on a changed line (`REVIEW_JOURNAL_BROKEN`). The files that a line names are beside it. The small `lock` files stay there, one more for each command that writes: do not remove them while a command runs. Known limits: someone who can write in the folder can write a whole new chain, and nothing shows that the last line was changed or removed.

| Exit code | When |
|---|---|
| 0 | `check`, `run` and `status` with GO or DECIDED-BY-USER; `gate` with `pass`; any other action that did its work |
| 1 | `check`, `run` and `status` with NO-GO; `gate` with `closed` or `refused`; every refusal of `keep`; `lint` on a file with a fault; `REVIEW_ANSWER`, `REVIEW_PRINT`, `REVIEW_DECISION`, `REVIEW_USER_ONLY`, `REVIEW_ACCEPT_OWN`, `REVIEW_DONE`, `REVIEW_ROUNDS_USED` and the codes of the actor; every refusal of `compare` but wrong usage |
| 2 | every other code, a file that `check` or `run` cannot use, and `run` and `status` when there is no verdict |

| Code | Cause |
|---|---|
| `REVIEW_RECORDS_FOLDER` | `FX_REVIEW_RECORDS` is absent, not absolute, a link, inside a git work tree, or open to other users |
| `REVIEW_BUSY` | another command writes for the same pull request |
| `REVIEW_PULL`, `REVIEW_FOREIGN` | the pull request is not open, not for `main`, or has another head; its branch is in another repository |
| `REVIEW_ATTEMPT` | no attempt waits for a record at this head: run `prepare` |
| `REVIEW_ANSWER` | an open finding has no answer for this head, or an answer does not hold |
| `REVIEW_DONE`, `REVIEW_ROUNDS_USED` | this head has its GO already; the three rounds are used |
| `REVIEW_NOTHING_TO_KEEP` | the last record is not a `GO` made by `run` alone, or this head has its GO already |
| `REVIEW_KERNEL` | the kernel that runs `keep` is not the one of `origin/main`, or one of its files was changed |
| `REVIEW_NOT_KEPT` | the head did more than join `main`, the change is not the same, or a proof is not `gone`: the message names the commit, the file or the finding |
| `REVIEW_SETTINGS` | the section `review` of `.factory/project.yaml` on `origin/main` is absent or wrong; nothing was prepared |
| `REVIEW_COMMIT` | a commit that was asked for is not in the repository, or the head and `main` have no merge base |
| `REVIEW_TEXT` | the commit of the review text has none, or the text names a variable that does not exist |
| `REVIEW_SCHEMA` | the commit of the review text has no schema, or one too old: the envelope does not fit it (also `compare`, and `prepare` or `check` with `--trial` and an older `--text`) |
| `REVIEW_MODEL` | another model than the one asked answered: the session does not count |
| `REVIEW_GUARANTEE` | the file lacks a guarantee that the session wrote before it saw the description |
| `REVIEW_CLOSE` | a finding is `closed` without a proof that is `gone` on this head |
| `REVIEW_WITHDRAW` | a high finding is withdrawn without a sound proof: it stays open |
| `REVIEW_SET_PRESENT`, `REVIEW_CLONE` | the clone in the box holds an object of the branch `review-set`; it has a ref, a remote or another store |
| `REVIEW_LEFT` | the folder of the review stays in the box: remove it by hand. The verdict does not change |
| `COMPARE_SET_MISSING`, `COMPARE_SET_HISTORY`, `COMPARE_CASE_INVALID` | the branch `review-set` is absent or has no case; it has a common commit with `main`; a case is wrong, and the message names it |
| `COMPARE_THRESHOLD` | `review.gate` on `main` has not its form: nothing is measured for a threshold that nobody can use |
| `COMPARE_MODEL`, `COMPARE_MODEL_ANSWERED` | the versions ask for different models; another model than the one asked answered |
| `COMPARE_BUDGET` | one more trial could pass `--max-usd`; what is done is kept |
| `COMPARE_TRIAL_FAILED` | a trial could not run; the message says why |
| `COMPARE_RECORD` | a file of `runs/` is not a whole record, after a run cut off while writing it: delete it, then run `compare run --continue`; its cost is then no longer counted |
| `COMPARE_CHANGED`, `COMPARE_UNKNOWN` | the set or a text changed since the comparison started; no comparison has this id |
| `COMPARE_LABELS`, `COMPARE_LABELS_MISSING`, `COMPARE_RUNS_MISSING` | the file of labels has a fault; a finding has no label; a trial is missing or not done |

## `fx runs`

- Summary (captured): "Report on recorded agent runs: runs report [--target <id>] [--by agent|target|step|request]" (`packages/kernel/src/cli/commands/runs.ts:30`).
- Usage (captured, `runs.ts:7`):

```
usage: fx runs report [--target <REQ-nnn or REQ-nnn/S-n>] [--by agent|target|step|request]
```

- Purpose: "Report on recorded agent runs" (REQ-005/S-4, `runs.ts:27`).
- Subcommands: `report` — the only accepted form (`runs.ts:32-37`).

| Option | Values | Source |
|---|---|---|
| `--target` | `<REQ-nnn or REQ-nnn/S-n>`; optional (`runs.ts:20`, `runs.ts:24`) | `runs.ts:7` |
| `--by` | `agent` (default), `target`, `step` or `request` (`runs.ts:15`, `runs.ts:21`) | `runs.ts:7` |

`--json`: global only for this command — `runs report` rejects any flag other than `--target`/`--by` in its own arguments (`runs.ts:17-22`) and reads JSON mode from `context.json` (`runs.ts:44`).

### `fx runs times`

Where the time of each story step goes (REQ-081/S-3). It only reads `times.jsonl` and `steps.jsonl`, and anyone may run it.

```
usage: fx runs times [--since <date>] [--target <REQ-nnn or REQ-nnn/S-n>]
```

It prints, in minutes, one line per story (total awake time, agents, checks, `other` for git, records and waits, and asleep), one line per step name, and the mean and median of the measured stories. A story is measured when it has a time record of `red` and one of `land` that ended well; a landed story without them is counted as `not measured`. With `--since`, the stories are split by the date of their landing into `before` and `since`, with the difference of the means: this is how a slowdown is seen. `--json` prints the same figures in milliseconds.

**The file.** For each step that `fx story run` runs (`adopt` when it adopted a commit or ran checks, `red`, `green`, `review`, `fix`, `land`), ended well or not, the loop appends one line to `.factory/state/times.jsonl`, committed with the other state files. A skipped step and a landing finished after a cut write none. A step that runs again after an arbitration has one line. The line of `land` is written after the state commit of the landing, so the next state commit holds it. A line that cannot be written is a warning only. Commands run by hand (`fx story red`, `green`, ...) are not timed.

**The sleep rule.** While a step is open, the kernel reads the wall clock every second. A gap of more than 60 seconds between two readings is sleep: the gap less one second counts as asleep, and not as agent or check time.

## `fx schedule`

- Source: `packages/kernel/src/cli/commands/schedule.ts`. Added 2026-12-22 (W2 close-out) from the usage lines and source comments on `main` at `a493f1cb`.
- Usage:

```
usage: fx schedule status [REQ-nnn] | fx schedule plan [--open-pr] | fx schedule run [--open-pr] [--wait] [--max-starts <n>] [--accept-state]
       fx schedule hold REQ-nnn [--reason <text>] | fx schedule resume REQ-nnn | fx schedule stop
```

- Purpose: start requests in an order the kernel computes, and show where each stands (REQ-033). `run` needs [a declared actor](#commands-that-need-a-declared-actor); the other subcommands do not.

| Subcommand or option | Effect |
|---|---|
| `status [REQ-nnn]` | Where each request stands; writes and starts nothing. |
| `plan [--open-pr]` | What one tick would start and why the others wait; writes and starts nothing. |
| `run` | The scheduling loop; `--max-starts` takes an integer from 1 to 100. `--accept-state`: see [Records that disappear](#records-that-disappear). |
| `hold, resume` | Holds or releases one request, with one step record. |
| `stop` | Creates the stop marker when a loop holds the lease. |

[`core service`](../core/core-commands.md#core-service) keeps `fx schedule run` going without a person.

### The main branch

`fx schedule run` keeps the checkout up to date (REQ-074/S-6).

- **At the start** it fetches the main branch from `origin`. A failure ends the run `refused` with `SYNC_FETCH_FAILED`. Without a remote `origin` it says so and goes on.
- **While it runs** it fetches at most once a minute; a failed fetch is a warning.
- **A checkout that is behind** starts nothing. Once no child and no command of a person runs, the scheduler moves it as [`fx state sync`](#fx-state) does. A refusal of that sync ends the run `refused`.
- **Outcome `updated`**: the checkout brought new code of the running kernel, or a new lockfile above it. The run ends so that the next one loads it. It exits 0, or 1 with problems.

### Which request goes first

- **Delivered**: a request counts as delivered when every story of it has landed and its integration branch holds nothing that the main branch lacks. State commits made after the merge do not count. A request with no integration branch needs only the first condition.
- **Two requests in flight** on the same files: only the worse ranked one waits. The rank is the order of `backlog.yaml`, then the request number.
- **Main moved**: while no pull request is recorded, when the main branch changed files of the request, or files under `.github/`, the scheduler runs [`fx request sync`](#taking-main-into-the-integration-branch) before the stage that is due. This needs no `--open-pr`.
- **Accepted again**: when the integration branch is no longer on the head that was checked, and no pull request is recorded, a passing acceptance counts as stale and the stage runs again.
- **After the pull request** is recorded, the scheduler never takes the main branch into it.

### A child that is lost

The reason `lost` of a `schedule_ended` record (REQ-074/S-3) is used in two cases: nobody saw the end of the child (its scheduler died), or it failed less than 5 minutes after the computer slept while it ran.

- A `lost` stage is started again. A second `lost` end in a row of the same stage blocks the request, until `fx schedule resume`.
- A `lost` end whose records show that the stage passed has the code `STAGE_PASSED` and blocks nothing.

While a child of a dead scheduler still lives, a guarded command of a person is refused (`SCHEDULER_RUNNING`).

### A request that waits for an answer

While a stage of a request has an unanswered question, the request waits for it (REQ-076). The answer ends the wait: no `fx schedule resume` is needed. Specs of the spec writer that have no passing specs gate and no later amendment are taken up again by `fx spec write`.

### Records that disappear

The scheduler remembers the lines of `gates.jsonl`, `steps.jsonl`, `questions.jsonl` and `amendments.jsonl` in `.fx/scheduler/seen.json` (REQ-074/S-5). When lines are gone, the run ends `refused` with `SCHEDULE_STATE_SHRUNK`. Restore the file, or run `fx schedule run --accept-state`: the files as found become the new base.

A last line that was cut in the middle of a write is left out by the readers and named `STATE_TORN_LINE`. The next write sets it aside in `.fx/torn/`.

## `fx spec`

- Summary (captured): "Check or amend spec files: spec check [request-folder] | spec amend <target> --reason <text>" (`packages/kernel/src/cli/commands/spec-check.ts:45`).
- Usage (captured, `spec-check.ts:9`):

```
usage: fx spec check [request-folder]
       fx spec amend <REQ-nnn/S-n> --reason "<text>"
```

| Subcommand | Arguments | Purpose | Source |
|---|---|---|---|
| `check` | `[request-folder]` — optional path; must be an existing directory (`spec-check.ts:59-63`) | "checks rules and one request folder, or every request (REQ-002/S-6)" | `spec-check.ts:42` |
| `amend` | `<REQ-nnn/S-n>`, `--reason "<text>"` (both required, `spec-check.ts:16`) | Amends a story spec and re-gates (`amendSpec`, `spec-check.ts:25`; prints "amended ... re-gated ...", `spec-check.ts:36`) | `spec-check.ts:11-40` |

Options: `--reason "<text>"` for `amend`; `--json` is accepted globally and as a trailing argument of `amend` (`spec-check.ts:12-14`). `amend` needs [a declared actor](#commands-that-need-a-declared-actor), and so do `fx spec breakdown`, `architect` and `write` without `--no-gate`.

### Correction and questions (REQ-076)

```
fx spec breakdown <REQ-nnn> [--no-gate] [--ask]
fx spec write <REQ-nnn> [--no-gate] [--ask]
```

- **A refused specs stage** that the spec writer can correct goes back to it with the problems, for at most 2 correction runs, counted since the latest answered question. A story that passed and did not change is not paid again. A usage limit or a cost cap stops the command and asks nothing.
- **The Need, before the planner.** When `breakdown` is in `gates.verify` and `--no-gate` is not given, `fx spec breakdown` first asks the verifier for `need-described` on `request.md`; the planner runs only when it passes. The verdict is kept for the same text of the Need, and a kept pass removes the item from the specs gate.
- **`--ask`** (the scheduler passes it) turns some refusals, not all, into a question (`fx inbox`), and the command then exits 0. Without it, none of these questions is written and the command exits 1 with the problems. With `--no-gate`, `--ask` does nothing.
  - `fx spec breakdown` asks about the Need only: the verifier refused it (topic `need`), or gave no valid verdict in 3 runs (topic `correction`).
  - `fx spec write` asks about the specs when a person must correct the refusal, when the writer could correct it but its 2 correction runs are spent, or when the specs gate still has no valid verdict after 2 more tries.
  - **Exit 1 and no question, with `--ask` too:** a usage limit; a cost cap; a refused breakdown or plan; and a problem that no answer corrects, such as a commit of the specs refused with an `AMEND_*` or `ACTOR_*` code (a commit refused with `SECRET_FOUND` or `SECRET_ALLOW_INVALID` is asked about, and the command then exits 0), a writer run that ended in error or could not start, an unsafe copy, or files that changed in the main checkout during the run. A refusal of `fx spec write` that also holds a problem a person must correct is asked about, unless a usage limit or a cost cap is in it.
  - The scheduler blocks a request whose command exits 1 until `fx schedule resume REQ-nnn`; a usage limit of a run of the spec writer or of the verifier only pauses it. One during the planner run of `fx spec breakdown` gives `BREAKDOWN_WRITE_FAILED`, and the request is blocked like after any other refusal.
  - The [screen question](#the-screen-question-of-a-bug) of a bug is another matter: `fx spec breakdown` asks it with or without `--ask`, and exits 1.

## `fx state`

- Summary (captured): "Update the main checkout, keeping the local records: state sync" (`packages/kernel/src/cli/commands/state.ts:13`).
- Usage (captured, `state.ts:8`):

```
usage: fx state sync
```

- Purpose: "Update the main checkout, keeping the local records" (REQ-006/S-7, `state.ts:10`).
- Subcommands: `sync` — the only accepted form (`state.ts:15-18`).
- Options: `--json` is global only (`state.ts:26` reads `context.json`).

A sync that is killed loses nothing (REQ-074/S-6). It first saves what it is about to replace under `.fx/sync/`; the next `fx state sync` or `fx schedule run` puts it back. Until then, and while a sync runs, each guarded command of a person is refused with `SYNC_UNFINISHED`. `fx state sync` itself is refused only while another one runs.

## `fx status`

- Summary: "Show where each lot stands, from the records of main and of the integration branches" (`packages/kernel/src/cli/commands/status.ts`).
- Usage:

```
usage: fx status [--wave W<n>] [--in-flight] [--clone <path>]... [--ci] [--json]
```

- Purpose: computes the state of each lot of `.factory/plan.yaml` (REQ-044/S-3's rules) from git, read only: no fetch, no network, nothing written. The main source is `origin/<main>` when that ref exists, else `<main>`; branch sources are every `fx/REQ-<n>/integration` ref (local and `origin`) of the repository and of each `--clone` folder.
- Output: the line `main <ref> <sha>`, then one line per lot in plan order: `<lot> <state> <done>/<expected> <reason> last <lastActivity or ->`.
- Options: `--wave W<n>` keeps the lots of one wave. `--in-flight` prints instead the lots-in-flight table of the orchestrator handoff, or `no lot in flight`. `--clone <path>` (repeatable) adds the integration branches of another clone; a folder that is not a git repository is wrong usage. `--ci` adds `ci` to each `pr_open` request of the `--json` document, from `gh pr view <url> --json state,statusCheckRollup`: `{ state: success | failure | pending | unknown, pr }`, or `{ state: unknown, error }` when `gh` fails or is not found (the command still exits 0); without `--ci`, `gh` is never run, and `fx status` needs `git` only. `--json` prints one document `{ main: { ref, sha }, lots, requests }`; each request also holds `sources`, the record sources that hold one of its step records.
- Exit codes: 0 the facts were read, 1 plan problems or `STATUS_RECORDS_INVALID` (a record line that is not JSON, with its source, file and line), 2 wrong usage.

### `fx status check`

- Usage: `fx status check [--clone <path>]... [--json]`.
- Purpose: checks the plan, the records and the request folders of the main branch against each other (the invariants of `docs/bootstrap/03-waves.md`, "Exit-check invariants": 1, 2, 4, 5, 10 and the lot limits; 3 and 6 to 9 are S-6's). The documents and the gate records that judge them (invariant 6) are those of the checked-out files. Invariant 6 (`EXIT_GATE_STALE`) reads the specs gate of each story of a `specified` or `building` request, and the architecture gate of each request that has an `architecture.md`, until all its stories have landed on main. Read only; no record is written or repaired. `today` is the UTC date of the clock.
- Output: one line per problem, `<code> <file or target> <message>`, or `exit check: 0 problems`. `--json` prints one document `{ ok, problems }`, each problem `{ code, path, message, line? }`.
- Codes: `EXIT_REQUEST_NOT_PLANNED` (a W0, W1 or W2 request folder in no lot), `EXIT_REQUEST_MISSING` (a lot names a request with no folder), `PLAN_TABLES_STALE` and the plan table problems (the generated tables differ from the file), `EXIT_PR_RECORD_MISSING` (`request_checked` with no `pr_opened` on main), `EXIT_PARTLY_LANDED_ON_MAIN` (some, not all, stories of a request `landed` on main), `EXIT_RECORD_SCHEMA` (a line of a `.factory/state/*.jsonl` file of main outside the schema, with its file and line), `EXIT_LEVEL_MISMATCH` (the latest record of `steps.jsonl`, `runs.jsonl` or `gates.jsonl` has a level other than `project.autonomy_level`), `LOT_OVER_LIMIT` (a lot not merged past its `limit.by` or above its `limit.build_usd`).
- Exit codes: 0 no problem, 1 problems, 2 wrong usage.
- Workflow: `.github/workflows/exit-check.yml` ("Exit check") runs it on every `push` to `main`, weekly (`schedule`) and on `workflow_dispatch`.

## `fx story`

- Summary (captured): "Run the story loop: story start|red|green|land|review|fix|run|status|retry <REQ-nnn/S-n>" (`packages/kernel/src/cli/commands/story.ts:73`).
- Usage (captured, `story.ts:17`):

```
usage: fx story start|red|green|land|arbitrate|review|fix|run|status <REQ-nnn/S-n>
       fx story retry <REQ-nnn/S-n> --reason "<text>" --cause code|test|spec|environment|kernel
```

- Purpose: "Run the story loop" (REQ-004, `story.ts:70`). Targets must match `REQ-nnn/S-n` (`story.ts:65`).

| Subcommand | Purpose | Source |
|---|---|---|
| `start` | Story-loop step (`startStory`) | `story.ts:27` |
| `red` | Story-loop step (`redStep`) | `story.ts:28` |
| `green` | Story-loop step (`greenStep`) | `story.ts:29` |
| `land` | Story-loop step (`landStep`) | `story.ts:30` |
| `arbitrate` | Story-loop step (`arbitrateStep`); accepted by the parser though absent from the summary line | `story.ts:31`, `story.ts:67` |
| `review` | Story-loop step (`reviewStep`) | `story.ts:32` |
| `fix` | Story-loop step (`fixStep`) | `story.ts:33` |
| `run` | Runs the story through the loop until it lands (`runStory`) | `story.ts:51-62`, `story.ts:87` |
| `status` | Prints the story status lines (`storyStatus`) | `story.ts:89-93` |
| `retry` | Retries a story after a defect; requires `--reason "<text>"` and `--cause code\|test\|spec\|environment\|kernel` (usage line, captured; parsed by `parseReasonAndCause`, `story.ts:66`) | `story.ts:88` |

The checks of the green step (also run by the fix rounds and the `build` gate at landing) ask every story test to pass. In the check `impacted tests` (the other test files that import a changed file, REQ-015/S-3) a test may skip itself: each file still needs a passed test, and a test that failed or is `todo`, or a file that did not load or is reported as failed, fails the check. Each skipped test is named with its file and title in the output of the check. Every `green` and `review_fixed` record also names them (`skipped`), and so does the line the command prints: after a developer run, after a fix round that its tests close or that closes when it is resumed, and for an adopted `green`. An adoption from a `committing` record runs no check: it copies the `skipped` that the developer loop wrote there. The `build` gate at landing and the acceptance fix run the same checks and name no skipped test in their records (`landed`, `acceptance_fix`) or in the lines they print. No check runs when a cut landing is finished.

A landing refused because of the story tests or the impacted tests names the failures after `story tests fails` or `impacted tests fails`, in the output and in the reason of `story-tests-green` in the `build` record: a failed test by its file and title; a file that could not load, or is reported as failed although none of its tests failed, with the first line of the runner's message; a test whose status refuses the check, with that status; a file with no passed test. When there is none of these, the problems of the run are named by the test command, its exit code and the file, never by its output. At most 10 are named, then `and N more`. Each path, title and message goes whole through the secret scan of the records: one that holds a secret is replaced by `[not shown: it holds a secret]`; the others are shown on one line, without control or format characters, cut at 300 characters, with only the file name of an absolute path. When the rules of the scan cannot be made (for example an allow file that is not valid), nothing is named.

Within one `fx story run`, what has just run on the same content does not run again. The `build` gate of the landing uses the results of the last checks when they all passed and changed nothing, and the developer step of the green step gets the output of the red run instead of running the story tests first. Any change of content, settings, environment or tools makes them run. Nothing is kept from one command to the next, so `fx story land` run by itself checks everything. The `build` record in `gates.jsonl` says which happened in its field `reuse`.

### Work that was committed and not recorded

A kill between a commit of the story loop and its record does not make the next run pay the same agent again. `fx story run`, and so `fx request run`, first reads the commits of the story branch (REQ-074/S-1). No agent runs for this.

- **A landing cut after its merge** is finished: the `landed` record, the state commit, the removal of the worktree. A file that you changed or added in that worktree is kept: see [the copy of discarded files](#the-copy-of-discarded-files).
- **A missing `red`, `green`, `ruling` or `review_red` record** is written from the commit that the kernel made (see below for the proof). The output line is `adopted <step> from <commit>`, followed by `; ` and each test that the record of an adopted `green` names as skipped; with `--json`, `fx story run` prints `{ step: "adopted", target, record, commit }` and `fx request run` puts `{ name: "adopted", record, commit }` in `stories[].entries`, each with `skipped`, the list of these tests, when there is one. A `review_red` commit is adopted only if its proofs and checks still pass.
- **What proves a commit of the kernel** (REQ-078/S-4): before each `test(<T>): red`, `feat(<T>): green`, `test(<T>): review` and `test(<T>): dispute n` commit, the kernel appends a `committing` step to `.factory/state/steps.jsonl`, which a sandboxed agent cannot write. It holds the step the commit will prove, the parent and the tree of the commit, and the facts of the record (`story`, `n`, `changedTests`, `supportChanged`; `skipped` for a green commit). A commit is the kernel's only when such a record matches it, and the facts come from that record. The `Fx-Record` line of the message is still written and read, but proves nothing.
- **A red or a ruling with no `committing` record** is not adopted: `STORY_BRANCH_MOVED` and a `branch_moved` defect. So is any `test(<T>): red` commit with no `red` record and no `Fx-Record` line. Take the commit off the story branch, then run `fx story retry`, or restart the story.
- **A review round with no `committing` record** is not adopted: the fix step takes the commit back and the test author runs again.
- **A green commit with no `committing` record** is adopted only if the checks of the green step pass on it. Else it is taken back, with a `discard` record: `a green commit that fails the checks of the green step taken back`. Under another commit its checks cannot be run: `STORY_BRANCH_MOVED` and a `branch_moved` defect name it; take the commits on top of it off the story branch, then run `fx story retry`.
- **A change outside the writable paths** of the step's agent, in any commit since the last one that a record proves, refuses the adoption before any check, also when the kernel's record matches.
  - Only the commit to adopt makes the change: it is taken back, with a `discard` record: `a commit with changes outside the writable paths taken back: <paths>`.
  - Another commit makes it: it may be yours, so the branch stays as it is and a `branch_moved` defect names the commit and its paths (`STORY_BRANCH_MOVED`). To keep it before a green, name the paths in `predicted_files`, run `fx spec amend`, then `fx story retry`; a path under `test/` cannot be kept this way. To drop it, take it off the story branch, then `fx story retry`. A retry alone gives the same defect again.
  - For a green, the paths are those of "any other" subject in [the paths of the commits](#the-paths-of-the-commits). For a red, a ruling and a review round they are the test folder (and, for the red of a test-only story, its predicted files outside `src/`).
- **`GREEN_MISSING`**: `fx story land` refuses a story with no `green` record (a test-only story has none). Run `fx story run`.

A moved branch or a changed test (REQ-078/S-1): `fx story restart` accepts an open `branch_moved` or `test_tampering` defect even when the integration branch did not move, and the messages of these two defects name both ways out. To drop the attempt, run `fx story restart <REQ-nnn/S-n> --reason "<text>" --cause <cause>`: the old tip of the story branch stays in a backup tag, and the next `fx story run` starts again at the integration tip. To keep a commit, put it on the integration branch first, then run that command. A commit made on a detached `HEAD` of the worktree is kept in a second tag, `backup/<REQ>-<S>-<7>-head`, which the command prints after the first one (`head_tag` with `--json`). A restart refuses uncommitted and untracked files (`STORY_UNCOMMITTED`): keep what you need, then run `git reset --hard` and `git clean -fd` in the worktree of the story. It refuses what `git status` shows: an ignored file, or an edit of a file marked `assume-unchanged` or `skip-worktree`, does not stop it and goes with the worktree. It first takes the lock of the list of worktrees, then reads the worktree and the branch: a commit made while it waited goes into the backup tag, and a file left uncommitted or untracked stops it. A lock that stays held for 60 seconds fails the command (`RESTART_GIT_FAILED`), and nothing is recorded or removed. The scheduler never runs `fx story restart`.

### The copy of discarded files

A step of a story starts from the last commit, so it throws away the changed files of the story worktree: what an interrupted run left, or what you changed there by hand before the step. A landing does the same when it removes the worktree. Before anything is thrown away, the files are committed on a local ref, `refs/fx/discarded/<REQ-nnn-S-n>/<time>-<commit>`. The step prints the ref on stderr and its `discard` record names it in `kept`; a landing prints it on its own line and writes no record.

A step also throws files away while it works: before an agent tries again, after the proofs and checks of a fix round, when it takes a commit back, and when it takes back what changed outside the writable paths of an agent. What you change in the worktree meanwhile goes with them, so the same copy is made first, on `refs/fx/discarded/<REQ-nnn-S-n>-step/<time>-<commit>`. The step prints the ref; a `discard` record, when there is one, names it. Such a copy holds the work of the agent too. Your change is thrown away all the same: stop the run before you edit.

| To | Run |
|---|---|
| list the copies | `git for-each-ref refs/fx/discarded/` |
| see the files of a copy | `git show --stat <ref>` |
| get a file back | `git restore --source=<ref> -- <path>` |
| delete a copy | `git update-ref -d <ref>`, and remove the folder of the same name in `.fx/discarded/` when there is one |

- The five latest copies of each story stay, and apart from them the five latest of a `-step` folder (the copy made after a question or a dispute is among the first five); a discard that ends well deletes the older ones, each with the files moved for it. One that fails after its copy names the ref in its error and deletes none.
- **A file git cannot copy is moved**: one that cannot be read, or whose text does not fit the encoding that `.gitattributes` gives it. It goes, as it is, to `.fx/discarded/<REQ-nnn-S-n>/<time>-<commit>/<path>` in the main checkout (`<REQ-nnn-S-n>-step` for a copy made while a step works), and the command goes on. A line on stderr and the message of the copy's commit name it. Look at it, then remove that folder. When a step takes back what changed outside the writable paths, such a file is moved only from a path that is put back (or that differs from it by letter case only); any other one inside the writable paths stays.
- **A discard that git does not end stops the command** (`WORKTREE_NOT_CLEAN`): git puts no file back that a sparse checkout or a `skip-worktree` mark leaves out, nor removes a folder that you put in its place. A plain file that you put there does not stop the command: git removes it in a sparse checkout, once it is in the copy, and leaves it under such a mark (in the copy too, when another file changed). Any other tracked file that is missing at the end stops it too, whoever removed it: the next commit would remove the file. A file that a sparse checkout or a `skip-worktree` mark leaves out can be missing with no error, and no commit of a step removes it. The error names the first ten of these paths, says how many more there are (`git status` in the worktree shows them, but for one that an `assume-unchanged` mark hides), and names the copy; no older copy is deleted. A file that git writes only in part, on a full disk for example, is named too. After its reset, the discard asks git for each file that is still missing on its own, so one that git cannot write keeps no other from being written; with thousands of missing files this takes some time (about 11 seconds for 1,000 on a Mac). Move away what stands at each path, its folder too, then run the command again. Each run that stops so makes a copy, and these count among the five latest: look at the first one before a later discard deletes it. A landing goes on, since it removes the whole worktree. All this holds after the reset. The reset itself is one run of git for all files: when it fails at one of them (a required filter that fails, or a file that git cannot write, for example), the command, a landing too, stops with the error of git and not with `WORKTREE_NOT_CLEAN`, and other files can stay missing that the error does not name; correct the cause, then run the command again.
- When the copy cannot be made, nothing is thrown away and the command stops (`WORKTREE_NOT_COPIED`). The same code stops it when a file can be neither copied nor moved, for example one that cannot be read and whose name is not UTF-8: that file stays in the worktree, and the error names the copy of the others. Correct the cause, then run it again.
- **Not copied**:
  - a file that you change between the copy and the discard that follows it at once;
  - an ignored file that is not staged. It stays in the worktree, except at a landing. One that stands below or in place of a file or a folder that is put back is copied, since git removes it. When only your own new `.gitignore`, not staged, hides it, the discard of that `.gitignore` shows it to git: the next discard throws it away, after a copy;
  - a rule that you add to `.git/info/exclude` while an agent works: the file is put back as it was before the run;
  - a staged text when the file on disk has another one or is gone;
  - a file marked `skip-worktree`, when no other file changed and a landing removes the worktree;
  - what is left of a worktree whose removal was cut after its `.git` was gone.
- The copies stay on this machine: no command of `fx` pushes them, nor does a push of branches or tags. `git push --mirror` would. `fx clean checkout` keeps a checkout that holds one, also after the landing of its story, and names the ref. To let the checkout go: while nothing runs there, look at the copy, then delete it as above. The commit of a deleted copy does not keep the checkout: its email, `discarded@fx.invalid`, tells it from the work of a person. A file in `.fx/discarded/` keeps the checkout too.

### The paths of the commits

A story does not land on a commit that changes a path its author may not write (REQ-078/S-2).

- **Which commits**: every commit of the story branch that neither the integration branch of the request nor the local main branch (`main_branch`, left out when it does not exist) has, merges included, whatever their subject. A commit that reverts an earlier one does not hide it. For a merge, only what differs from the automatic merge is read, resolved conflicts included. A merge of more than two parents is refused as it is.
- **Where**: `fx story run`, after the adoption and the open defect, before any agent; `fx story land` and the land step of the run, before the `build` gate. Nothing is removed from the branch.

| Subject of the commit | It may change |
|---|---|
| `test(<T>): red` | `<component>/test/**`; for a story of `kind: tests`, also its predicted files outside `<component>/src/` |
| `test(<T>): dispute <n>`, `test(<T>): review` | `<component>/test/**` |
| any other | `<component>/src/**`, the predicted files outside `src/` and `test/`, and the files of `<component>/test/integration/host/` that are no declaration file |

A refused commit gives `STORY_BRANCH_MOVED`. Take it off the story branch, then run `fx story retry`; when its author is not the test author and no refused path is under `test/`, you may instead name the paths in `predicted_files` with `fx spec amend`.

`fx story land` also reads the story branch once: it checks and merges that commit, and refuses with `STORY_BRANCH_MOVED` when the branch or the `HEAD` of the worktree has left it.

**Which refusals of a landing record a defect**, so that `fx story restart` can run:

| Refusal | Defect |
|---|---|
| The branch checks, the moved commit, the paths of the commits, the commit order | `branch_moved` |
| The integrity of the tests alone | `test_tampering` |
| A failed check of the gate, or a secret in the story's diff, with a commit made outside the story loop on the branch | `branch_moved`, which names that commit |
| `RED_MISSING` alone, `STORY_UNCOMMITTED`, `GREEN_MISSING`, a failed check or a secret with no such commit | none |

Note: a test-only story has no `green`, `review` or `fix` step; running one of them fails with `STORY_KIND_TESTS` (`story.ts:21-22`, `story.ts:94-96`).

Options: `--json` is global only (`story.ts:37` reads `context.json`).

`correct`, `retry` and `restart` need [a declared actor](#commands-that-need-a-declared-actor).

Options of `fx story correct` (REQ-072/S-2):

- `--commit <commit>`: 7 to 64 hexadecimal characters that name a commit of the checkout, else `CORRECT_COMMIT`.
- `--closes <entry id>`: the entry of the error ledger that the correction closes, as `core errors` prints it: `E-` and 12 hexadecimal characters, with an optional `-<number>`, else `CORRECT_CLOSES`. The kernel does not check that the entry exists. The entry is closed only when the correction also has `--commit`.

A refused command writes nothing and exits 1.

### A test that ran out of time

In the red step, a test, a hook of a test or a file that exceeds its time limit is `RED_TEST_TIMEOUT`: it counts neither as failing nor as passing. When every problem of the gate has this code, the gate runs once more before any agent run (REQ-086/S-3).

- **What counts**: only the error that Vitest itself raises. For a test, failed, a message that starts with `TestTimeoutError: Test timed out in <n>ms` or `HookTimeoutError: Hook timed out in <n>ms`, or that is the sentence of Vitest for `aroundEach`, which has no class; for a file, the whole sentence of Vitest and nothing else. An assertion, a label or a thrown error that quotes the text is a failure as any other, and a test that passed at a retry has passed.
- **A hook inside a `describe`** (`beforeAll`, `afterAll`) that runs out of time is not recognised: Vitest writes nothing of it in its report. When no test of the story fails, the gate refuses the red. It names the file, with `the report gives no message and no cause` and examples of causes, in a tests-only story unless a test of that file ran out of time; in a code story only when nothing else explains the refusal: beside a story test that passes before any code is written, a file that cannot load or a test out of time, it gives that problem alone. It runs no second gate for the hook; a test out of time that is the only problem still brings one. **When another test of the story fails, the gate of a code story passes**: the tests that the hook kept from running are skipped in the report, as those of `it.skipIf` are, and it does not name them. Put such a hook at the top of the file, or raise its limit.
- **A limit left**: Vitest gives no class for the error of a file. A hook at the top of a file that throws an error with exactly the sentence of Vitest counts as out of time, and so does a test that throws the one of `aroundEach`. The classes exist since Vitest 5; an older one does not name a test out of time.

### The check of the tests after red

The latest `red`, `review_red` or accepted `ruling` record of the story decides alone, and never an earlier one. It holds one sha256 fingerprint of the files under the component's `test/` folder (host tests left out) and the commit that holds them (REQ-056). A record written before REQ-056 holds one hash per file and is still read.

| Code | Cause |
|---|---|
| `TEST_CHANGED`, `TEST_DELETED`, `TEST_ADDED` | The fingerprint differs; the comparison with the recorded commit names the files. |
| `RED_COMMIT_UNREADABLE` | The fingerprint differs and the recorded commit cannot be read, so no file is named. |
| `RED_COMMIT_MISMATCH` | The fingerprint differs, but the files do not differ from the recorded commit: the record does not describe its commit. |
| `RED_RECORD_INVALID` | The latest record has no fingerprint, or a malformed fingerprint or commit. There is no fallback to an earlier record. |
| `RED_MISSING` | The story has no such record. |

- **The fingerprint alone decides; the commit only names the files.** When the fingerprint matches, the check passes even if the recorded commit cannot be read. An unreadable commit is therefore refused only when the fingerprint differs.
- **A clone on a kernel older than REQ-056** cannot read a new record: it reports `RED_MISSING` although the red step was done. It refuses, so nothing passes unseen. Update the clone; do not run the red step again.
