---
format: 1
id: REQ-026
type: bug
title: Agents run in Claude Code's OS sandbox
wave: W2
components: [kernel]
rules: [CODE-002, CODE-004, TST-001, TST-002, TST-003, TST-004, TST-005]
---
## Need
Security finding FIX-14 (HIGH, verifier of PR #94; ADR-0068 section 1.5, risk R-1, SEC-089): every agent run of the story loop can read any file of the user's macOS account and reach any network host. `buildInvocation` (`packages/kernel/src/engine/claude-code.ts`) allows the `Read` tool and `Bash` with no path limit; its permission rules restrict edits only, and a `Read` deny rule does not stop a `node -e` or `python3 -c` started from `Bash`. On the machine where agents run, the SSH keys, the `gh` login and the engine's own login already exist.

Measured on 2026-12-14 with the pinned Claude Code 2.1.307 and the kernel's exact flags, driving the real CLI with a local fake model server (no model cost): `cat`, `node -e`, `python3 -c` and the `Read` tool read a canary file under `~/.ssh`; `gh auth token` prints the token of `~/.config/gh/hosts.yml`; `curl` reaches any host; a `.claude/settings.json` in the worktree, once the workspace is trusted, adds permission rules to the run. The macOS keychain holds the `gh` token (`gh:github.com`) and the engine login (`Claude Code-credentials`), both readable through `/usr/bin/security` by any process of the user.

The user requires a very secure factory: this request is built through the hotfix lane (ADR-0067) before lot 2.5's build and before anything of W3. It applies the first measure of ADR-0068 section 5.1.

## Scope
- Every agent run turns on Claude Code's OS sandbox (Seatbelt on macOS) for its `Bash` tool and every process it starts: strict, no escape hatch, failing closed; reads under the user's home folder denied except the worktree, the installed dependencies, the Node.js installation and git's configuration; writes limited to the worktree; no network.
- The `Read` tool reads only the worktree; the run loads no settings file of the worktree, the project or the user.
- The kernel refuses to start an agent run where the sandbox is not available, with `ENGINE_SANDBOX_UNAVAILABLE`.
- CI runs on macOS with the pinned Claude Code, so the tests that drive the real CLI in its sandbox run on every pull request.

## Out of scope
- The container per run of W3 (ADR-0068 section 5.2, SEC-090): the sandbox is the boundary until then.
- Agents on Linux: the kernel refuses (the factory runs its agents on the user's Mac); Claude Code's Linux sandbox (bubblewrap) comes with the container or its own request.
- The engine process itself: Claude Code's sandbox covers `Bash` and its children, not the CLI process, which reads its own login and talks to Anthropic outside it (ADR-0068 risk R-3).
- `sandbox.credentials` (masking of credential files and variables): not in the pinned 2.1.307 (documented from 2.1.341); the denial of the whole home folder covers it.
- Commands the kernel runs outside agents (proof commands, request checks, the full suite, git): they run as today, outside the sandbox.

## Stories
- S-1 — Agents run in the OS sandbox

## Notes
Hotfix lane (ADR-0067): next free id, type `bug`, component `kernel`, wave W2, one story, its own PR to `main`. Specs PR first (this one), then `fx story run REQ-026/S-1` on `fx/REQ-026/integration`. It deviates from ADR-0068 section 5.1 in two places, both stricter or forced by the pinned CLI, for the orchestrator to carry into ADR-0068: reads are denied on the whole home folder with an allowlist, rather than on a list of credential folders; and the network allowlist is empty, since no agent command needs a host (the engine reaches Anthropic from its own process, outside the sandbox; agents install nothing, `fx request check` installs offline from the kernel).

Research, sources and the probe harness: the story's `Notes` and the specs PR. The fail-before-code baseline is `main` at `b6d3935` (PR #94 merged; REQ-025 specified, not built).
