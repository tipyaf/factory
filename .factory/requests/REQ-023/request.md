---
format: 1
id: REQ-023
type: improvement
title: Request checks with installed dependencies, and agents with the tools they use
wave: W2
components: [kernel]
rules: [CODE-002, CODE-003, CODE-004, TST-001, TST-002, TST-004, TST-005]
---
## Need
Two kernel fixes found by lot 2.3 and the token study, needed before `fx request run` builds lot 2.4.

`fx request check` (REQ-022/S-2) links the main checkout's `node_modules` into its worktree, as a story's worktree does. Stryker's sandbox does not follow pnpm's package links, so the factory's request check `mutation-dry-run` (`pnpm mutation --dry-run`) fails in `<repo>.worktrees/REQ-nnn` with `Cannot find package 'ai'`: every request check of the factory fails whatever the request. In lot 2.3 a real `pnpm install --offline --frozen-lockfile` in that worktree (about 1.5 s, from the local store) made it pass. `docs/bootstrap/03-waves.md` had left this link out of W2; the request checks now depend on it.

Every agent run loads 23 tools, 17 skills and 53 slash commands although the kernel passes `--strict-mcp-config --setting-sources project`, and agents call only Bash, Read, Write and Edit (2 539, 303, 229 and 190 calls over 370 raw logs, no other tool ever called; `docs/analyses/token-consumption.md`, section 2.2). A probe measured `--tools=Bash,Read,Write,Edit` at 22.8 k tokens fewer on a first turn; the study estimates 26 to 36 % of the story loop's notional cost saved (recommendation 1).

## Scope
- `fx request check` installs its worktree's dependencies with the stack profile's install command, instead of linking them, when the profile has one; the factory's profile gets `pnpm install --offline --frozen-lockfile`.
- Every agent run gets the tool list Bash, Read, Write, Edit (`--tools`).

## Out of scope
- Story worktrees: they keep their linked dependencies; Stryker does not run in them (the reviewer's proofs run no mutation, REQ-016/S-1).
- A tool list per agent in `.factory/project.yaml`: every agent uses the same four tools; a key comes with the first agent that needs another tool.
- The orchestration sessions' plugins and MCP servers (the study's recommendation 2): a settings change, not a kernel change.

## Stories
- S-1 — Request checks install the dependencies
- S-2 — Agents run with the tools they use

## Notes
Lot 2.3b, after lot 2.3 (REQ-022, PR #73) is merged and before lot 2.4: both stories change code REQ-022 adds (`src/loop/request-check.ts`) or every agent run of lot 2.4. The two stories are independent. Two stories, under the three of ADR-0056: the request is kept small on purpose so lot 2.4 starts on these fixes; it is not a lot of its own in the plan's count.

The loop runs the main checkout's kernel, so S-1's fix does not apply to this request's own `fx request check` before it is merged: its `mutation-dry-run` check fails for the known reason, and the human runs the check by hand in a worktree with installed dependencies, as in lot 2.3. S-2's saving is measured on lot 2.4's runs: the first-turn context in the raw logs (the study's 20.6 k median) and the cost per run against lots 2.0 to 2.3.

Integration tests build their repositories with `withStoryRepo`, `fakeClaude`, `jsonLines` and `appendLine` of `packages/kernel/test/support/story-repo.ts`; fixture stories use `REQ-010`, which is reserved. The fake `claude` (`test/support/fake-claude.ts`) logs the arguments and prompt of every call.

Fail-before-code: each story's `Notes` say how each AC fails on `main` once lot 2.3 is merged (integration tip `1fe52a4` of PR #73).
