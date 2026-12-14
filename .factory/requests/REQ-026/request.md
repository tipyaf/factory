---
format: 1
id: REQ-026
type: bug
title: Agents and the code they write run in the OS sandbox
wave: W2
components: [kernel]
rules: [CODE-002, CODE-004, TST-001, TST-002, TST-003, TST-004, TST-005]
---
## Need
Security finding FIX-14 (HIGH, verifier of PR #94; ADR-0068 section 1.5, risk R-1, SEC-089): every agent run of the story loop can read any file of the user's macOS account and reach any network host. `buildInvocation` (`packages/kernel/src/engine/claude-code.ts`) allows the `Read` tool and `Bash` with no path limit; its permission rules restrict edits only, and a `Read` deny rule does not stop a `node -e` or `python3 -c` started from `Bash`. On the machine where agents run, the SSH keys, the `gh` login and the engine's own login already exist.

Measured on 2026-12-14 with the pinned Claude Code 2.1.307 and the kernel's exact flags, driving the real CLI with a local fake model server (no model cost): `cat`, `node -e`, `python3 -c` and the `Read` tool read a canary file under `~/.ssh`; `gh auth token` prints the token of `~/.config/gh/hosts.yml`; `curl` reaches any host; a `.claude/settings.json` in the worktree, once the workspace is trusted, adds permission rules to the run. The macOS keychain holds the `gh` token (`gh:github.com`) and the engine login (`Claude Code-credentials`), both readable through `/usr/bin/security` by any process of the user.

Sandboxing the agents alone does not close R-1 (FIX-33 of the orchestrator's verification of PR #97): the kernel itself runs the code the agents write, minutes later and outside any sandbox. The story's tests, the impacted tests, the stack profile's rules and test checks, the red step's lint and type checks, the reviewer's proof commands and every check of `fx request check` (install, runner checks, request checks) run in the worktree with the whole home folder readable and the network open: a prompt-injected test author writes a test that reads `~/.ssh` and sends it away, and the kernel runs it. The orchestrator decided that this is not an accepted residual risk: those commands run under the same policy. And the kernel's own git, which stays outside the sandbox, follows a worktree's `.git` file and nested repositories, both of which sandboxed code can write: a rewritten `.git` or a nested repository's configuration (`core.fsmonitor`) makes the kernel's next `git status` run a command of the agent's choosing (FIX-43, measured). So do the worktree's hooks and monitor named by a relative path in the main checkout's configuration (`core.hooksPath=.githooks`, set by the secret guard of PR #98), a `.gitmodules` that overrides the kernel's `diff.ignoreSubmodules`, and, once a person has run `git lfs install`, an agent's `.gitattributes` and `.lfsconfig` (FIX-48, FIX-49, measured).

The user requires a very secure factory: this request is built through the hotfix lane (ADR-0067) before lot 2.5's build and before anything of W3. It applies the first measure of ADR-0068 section 5.1 and extends it to the code agents write.

## Scope
- Every agent run turns on Claude Code's OS sandbox (Seatbelt on macOS) for its `Bash` tool and every process it starts: strict, no escape hatch, failing closed, every weakening key pinned off. Reads under the home folder are denied except the worktree, the installed dependencies and the Node.js and `pnpm` installations; the user's temporary folder (`/private/var/folders`) and the folders other Claude Code sessions keep under `/tmp/claude-<uid>` are denied too. Writes are limited to the worktree and never reach the main checkout. No network, no Unix socket, no local port. git runs without the user's global configuration.
- The `Read` tool reads only the worktree; the run loads no settings file of the worktree, the project or the user.
- The kernel refuses to start an agent run where the sandbox is not available (`ENGINE_SANDBOX_UNAVAILABLE`), or where a folder it would make readable is the home folder, above it, or a folder that holds secrets (`ENGINE_SANDBOX_PATH_UNSAFE`).
- A worktree gets its own `node_modules` folder, whose entries link to the main checkout's, so the tools' caches and temporary files (Vitest, Vite) land in the worktree, not in the main checkout.
- Every command the kernel runs on a worktree's code runs under an equivalent Seatbelt policy that the kernel writes itself and applies with `/usr/bin/sandbox-exec`: the story's tests, the impacted tests, the rules and test checks of the stack profile, the red step's lint and type checks, the reviewer's proof commands, and the install, runner and request checks of `fx request check`.
- The kernel's git refuses a worktree whose `.git` no longer points to that worktree's own repository (`WORKTREE_GIT_TAMPERED`), does not read that file again once checked, and never looks into a nested repository; no agent and no sandboxed command can write a worktree's `.git`.
- The kernel's git runs no hook, file system monitor or LFS filter of a worktree: every call names the main checkout's hooks folder by its absolute path and turns off `core.fsmonitor` and the `lfs` filter. It refuses a worktree that holds a nested repository or a `.gitmodules` the main checkout does not have (`WORKTREE_NESTED_REPO`), and no agent and no sandboxed command can write a worktree's `.gitmodules` or its copy of the hooks folder.
- Tests that apply a sandbox themselves (host tests) live in each component's `test/integration/host/` folder: the loop and the request check never run it, and no agent and no sandboxed command can write it.
- CI runs on macOS with the pinned Claude Code, downloaded from Anthropic's release store and checked against a SHA-256 committed in the repository, so the tests that drive the real sandbox run on every pull request.

## Out of scope
- The container per run of W3 (ADR-0068 section 5.2, SEC-090): the sandbox is the boundary until then.
- Agents and kernel commands on Linux: the kernel refuses (the factory runs its agents on the user's Mac); Claude Code's Linux sandbox (bubblewrap) comes with the container or its own request.
- The engine process itself: Claude Code's sandbox covers `Bash` and its children, not the CLI process, which reads its own login and talks to Anthropic outside it (ADR-0068 risk R-3).
- `sandbox.credentials` (masking of credential files and variables): documented from 2.1.341; the denial of the whole home folder covers it.
- Sandboxing the kernel's own git commands and the `gh` call of `fx request pr`: they run the user's tools on the repository, not code of the worktree, and need the user's configuration and the network. Agents cannot change their configuration: the main checkout, its `.git` included, is denied to agents (S-5) and to sandboxed commands (S-3). What a worktree could still make that git run is closed by S-6 (a redirected `.git`) and S-8 (hooks, monitor and LFS filter named by a relative path or a worktree file, nested repositories); other keys of the user's configuration that name a program are trusted (S-8, Limits).
- Running the suite by hand or in CI: a person or GitHub's runner runs it as today, outside the sandbox. On an agent's branch before it merges, `pnpm test` by hand runs agent-written code with the user's rights, and the user's own git in a story worktree follows its `.git` and nested repositories: inspect the branch first, or let CI run it (a limit for ADR-0068).

## Stories
- S-1 — Agents run in the OS sandbox
- S-2 — A worktree holds its own dependency folder, and CI proves the sandbox
- S-3 — The story loop runs agent-written code in the sandbox
- S-4 — The request check runs agent-written code in the sandbox
- S-5 — The main checkout and other sessions are out of an agent's reach
- S-6 — A worktree cannot redirect the kernel's git
- S-7 — The reviewer's proofs run in the sandbox, and agents cannot add host tests
- S-8 — The kernel's git runs no hook, monitor, filter or nested repository of a worktree

## Notes
Hotfix lane (ADR-0067): next free id, type `bug`, component `kernel`, wave W2, its own PR to `main`. Eight stories rather than the lane's usual one, on the orchestrator's decisions (FIX-33, FIX-45 and the decision on FIX-48/FIX-49: split rather than exceed the 5 USD cap per story; REQ-021/S-2, smaller than any two of these together, cost 4.44 USD). Dependencies: S-5 on S-1 (it extends its policy); S-2 on S-1 and S-5 (the readable and hidden paths); S-3 on S-1 and S-2 (S-1's guard and paths, S-2's layout, which its real-command test needs); S-4 on S-3 (`runSandboxed`); S-6 on S-1, S-3 and S-5 (both policies); S-7 on S-3, S-4 and S-6 (`runSandboxed`, the request check, the protected paths); S-8 on S-6 and S-7 (the kernel's `git` and both policies' protected paths, `replayProof` included). Build order: S-1, S-5, S-2, S-3, S-4, S-6, S-7, S-8. All eight land in the same request PR, so `main` never has one without the others. Specs PR first (this one), then `fx story run REQ-026/<story>` in that order, on `fx/REQ-026/integration`. While this request is built, the kernel that runs the loop is `main`'s, without any sandbox: the stories' own tests, host tests included, run unsandboxed, as every test does today.

A sandbox cannot be applied inside another one on macOS (measured: `sandbox_apply: Operation not permitted`, exit 71). Tests that apply a sandbox themselves therefore cannot run under the kernel's: they live in each component's host folder, `test/integration/host/`, which the loop and the request check leave out of every test run and which agents cannot write (S-7); `pnpm test` (CI, on macOS) runs them with the integration configuration, like every other test file. A folder rather than a file name (FIX-44): agents choose file names, not the folders they may write. The other way round, a kernel that already runs inside a sandbox (an agent running the loop's own tests) runs its commands in that sandbox, provided it denies the home folder (S-3).

`fx request check` no longer runs Stryker's dry run (S-4): Stryker listens on every interface, which the sandbox denies; CI still runs it on every pull request.

It deviates from ADR-0068 section 5.1 in three places, all stricter or forced by the pinned CLI, for the orchestrator to carry into ADR-0068: reads are denied on the whole home folder with an allowlist, rather than on a list of credential folders; the network allowlist is empty, since no agent command needs a host (the engine reaches Anthropic from its own process, outside the sandbox; agents install nothing, `fx request check` installs offline); and the kernel's own commands on agent-written code are sandboxed now, ahead of the container (SEC-090).

Research, sources, measurements and the probe harness: the stories' `Notes` and the specs PR. The fail-before-code baseline is `main` at `b6d3935` (PR #94 merged; REQ-025 specified, not built).
