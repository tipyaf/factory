---
format: 1
id: REQ-037
type: improvement
title: Toolchain self-check at start and before the red stage
wave: W2
components: [kernel]
rules: [CODE-002, CODE-003, CODE-004, TST-001, TST-004, TST-005]
---
## Need
`fx` assumes its runtime without checking it. On 2026-12-15 build sessions and the orchestrator ran `node packages/kernel/src/cli/main.ts` with Node 20 instead of 26 and got `ERR_UNKNOWN_FILE_EXTENSION` on `main.ts`: Node 20 cannot load a `.ts` file, so the error says nothing about the version, and each session lost time finding the cause. A missing `git`, `gh` or `pnpm`, or no macOS sandbox, is found only deep inside a step (`ENGINE_SANDBOX_UNAVAILABLE` is checked in `runAgent`, after the worktree is prepared). The test author of the red stage then pays a run to discover an environment that a script could have checked for free.

Proposal P-10 (toolchain self-check) and P-20 (precomputed stage context: check the test environment before RED), both agreed by the user on 2026-12-15 (docs/bootstrap/04-user-needs.md), P-20 folded into P-10.

## Scope
- **Decide** (S-1): pure functions that read a Node version range (`engines.node` of a `package.json`, or a `.nvmrc`), decide whether a version satisfies it, list which tools a command needs, and turn what was found into problems and **one** message that names each problem and how to fix it.
- **At start** (S-2): a plain-JavaScript launcher `packages/kernel/bin/fx.js`, which any Node can load, refuses a Node outside the kernel's `engines` with that one message before it loads TypeScript; `main.ts` then checks the tools the command needs (`git`, `gh`, `pnpm`, the sandbox) and stops with the same message, exit 2, before the command runs.
- **Before red** (S-3): the red step checks the environment the test author's commands will use (the `node` and `pnpm` first on the agent's `PATH`, the project's `engines` or `.nvmrc`, the worktree's dependency links, the sandbox) and stops before the agent runs when one is wrong, with a step record and no run.

## Out of scope
- Installing or switching anything (`nvm use`, `brew install`): the message says what to run; a person or the orchestrator runs it.
- The Claude Code version check: it exists (`ENGINE_VERSION_MISMATCH`, `checkVersion` in `engine/claude-code.ts`) and is not moved.
- The green, fix and review steps: they run after red in the same worktree, so the red check covers them; a check per step would repeat it.
- A project whose Node differs from the kernel's: the factory is the only project in W2, its root `package.json` and the kernel's ask for the same range (`>=26.14.0 <27`).
- Listing fixtures or helpers to the test author: `redPrompt` already lists the component's test helpers (`helpers`, `loop/red.ts:152`).

## Stories
- S-1 — The toolchain decision: Node ranges, required tools and one message
- S-2 — fx checks its runtime at start
- S-3 — The red step checks the environment before the test author runs

## Notes
Written against `main` at `c8b37e3`. Lot 2.13 of W2 (docs/bootstrap/03-waves.md). Built off the 2.5→2.11 chain, in a parallel build slot when one frees; it needs nothing from REQ-027 to REQ-033. File overlap: `loop/red.ts` (S-3) is touched by no request of the chain as specified today; `cli/main.ts` and `cli/run.ts` (S-2) by none.

Order. S-1: none; S-2: S-1; S-3: S-1. Build order S-1, S-2, S-3.

Shared decisions.
- **Pure in `src/story/toolchain.ts`** (S-1, a `business_logic` folder, CODE-004); I/O in `src/engine/toolchain.ts` (finding a binary on a `PATH`, reading its version, reading `engines` and `.nvmrc`), `src/cli/` and `src/loop/red.ts`. The launcher `bin/fx.js` is plain JavaScript and imports nothing of the kernel: Node 20 must be able to load it (S-2 says why it repeats one comparison).
- **Range forms** read: a space-separated list of comparators `>=`, `>`, `<=`, `<`, `=` or none, each followed by `major[.minor[.patch]]` with an optional `v`; a missing part counts 0. Anything else (`||`, `^`, `~`, `x`, a tag such as `lts/*`) is `TOOLCHAIN_RANGE_UNREADABLE`: the check never guesses. A `.nvmrc` holding one version `X.Y.Z` means `>=X.Y.Z <X+1` (same major, at least that version).
- **Codes**: `TOOLCHAIN_NODE_VERSION`, `TOOLCHAIN_TOOL_MISSING`, `TOOLCHAIN_RANGE_UNREADABLE`, `TOOLCHAIN_DEPENDENCIES_MISSING` (S-3), and the existing `ENGINE_SANDBOX_UNAVAILABLE` (`story/sandbox.ts:37`, reused as it is). An environment problem is not a check result: `fx` exits **2** (CODE-002, internal error); with `--json` stdout holds only `{ "problems": [...] }` (CODE-003).
- **The one message**: first line `fx cannot run here: <n> problem(s)`, then one line per problem, `- <what is wrong>. Fix: <what to run or install>`. The fix for a wrong Node names the version to use and `nvm use` in the folder that holds the `.nvmrc` when there is one.
- **Cost**: no agent run in any story; S-3 saves the test author's run (about 0.3 to 1 USD in lot 2.0b) each time the environment is wrong.

Size. Three code stories, each about 2.5 to 3.5 USD with its gates; request about 9 USD, under the 40 USD cap.
