---
format: 1
id: REQ-022
type: feature
title: Request run, stories in order, request checks and the pull request
wave: W2
components: [kernel]
rules: [CODE-001, CODE-002, CODE-003, CODE-004, TST-001, TST-002, TST-004, TST-005]
---
## Need
W2 chains the stages of a whole request, from validated design to pull request, with the human only at design and PR review (`docs/bootstrap/03-waves.md`, W2 exit). Today every step after the stories' specs gates is done by a session by hand, for every lot: running `fx story run` story after story in dependency order, then on the integration branch the full suite once (ADR-0016), the profile rules and `fx check coverage`, finding which story a failing test belongs to, and opening the PR with its body. This request gives the kernel the request level of the build: the per-request integration branch exists since W0; the run of its stories, its checks and its PR are scripted, so every later W2 lot is run by them.

## Scope
- `fx request run <REQ-nnn>`: the request's stories in dependency order, until all have landed or one stops.
- `fx request check <REQ-nnn>`: on the integration branch, once all stories have landed: the component's tests, the profile's test checks and rules, the profile's request checks (the factory's: Stryker's initial test run) and the AC ↔ test coverage of the request; a record of the result.
- Failing tests attributed to the request's stories by the AC IDs of their titles.
- `fx request pr <REQ-nnn>`: push the integration branch and open the pull request with a body made from the records.

## Out of scope
- The fix round of a story named by a failed request check: the human runs it (the acceptance stage of lot 2.6 automates it).
- Merging the pull request: the human merges at L1 and L2 (ADR-0052).
- Running stories of a request in parallel, and several requests at once: the scheduler (lot 2.11, ADR-0024).
- The specs stage before the build: specs gates stay as they are (`fx gate specs`, `fx spec amend`).

## Stories
- S-1 — Stories in dependency order
- S-2 — Request checks on the integration branch
- S-3 — Failing tests attributed to stories
- S-4 — The pull request of a request

## Notes
Lot 2.3, after lots 2.1 (REQ-020) and 2.2 (REQ-021) are merged; S-2 uses the profile's `test_checks` of REQ-020/S-2. Its first stories end the reviewer's trial at effort medium (ten reviewed stories from REQ-020/S-1 on), and its stories run under the cache trial of lot 2.2 (`docs/bootstrap/03-waves.md`). This lot itself is still run, checked and opened by hand; lot 2.4 is the first run by `fx request run`, `fx request check` and `fx request pr`.

Integration tests build their repositories with `withStoryRepo`, `fakeClaude`, `redDone`, `greenDone`, `jsonLines` and `appendLine` of `packages/kernel/test/support/story-repo.ts`; fixture stories use `REQ-010` (two stories, `S-2` depends on `S-1`), which is reserved. A fake `gh` is a script named by `FX_GH_BIN`, as `FX_CLAUDE_BIN` names a fake `claude`.

Fail-before-code: each story's `Notes` say how each AC fails on `main` at `f26fb27`; REQ-020 and REQ-021 do not add the `request` command or any function these ACs name.
