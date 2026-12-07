---
format: 1
id: REQ-001
type: new_app
title: Toolchain and CLI
wave: W0
components: [kernel]
rules: [CODE-001, CODE-002, CODE-003, TST-002, TST-003, LANG-001]
---
## Need
Every later story needs one workspace where code is type-checked, linted, tested and mutation-tested the same way, and one command-line entry point `fx` that the kernel's commands hang from.

## Scope
- pnpm workspace with the `packages/kernel` package, current Node LTS pinned.
- Strict TypeScript, linter with zero warnings.
- Test runner for unit and integration tests, tests only under `test/`.
- Mutation testing with a JSON report.
- The `fx` CLI with version, help, the `--json` flag and the exit code convention.

## Out of scope
- Any `fx` subcommand beyond `--version` and `help` (REQ-002 onwards).
- CI configuration on a hosting service (wave 2).

## Stories
- S-1 — Workspace with strict TypeScript and lint
- S-2 — Test runner with tests under test/ only
- S-3 — Mutation testing with a JSON report
- S-4 — The fx command-line entry point

## Notes
The git repository and its remote are created by hand before this lot; its URL then replaces `TO_BE_SET` in `.factory/project.yaml`.
