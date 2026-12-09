---
format: 1
id: REQ-015
type: improvement
title: Kernel fixes from W1, the story loop
wave: W2
components: [kernel]
rules: [CODE-001, CODE-002, CODE-003, CODE-004, TST-001, TST-002, TST-004, TST-005]
---
## Need
The W1 review counted 13 human corrections on 50 stories, none about wrong production code: the loop stopped on problems the agent in charge could not fix or see (`docs/bootstrap/reviews/W1.md` sections 2.2 and 3). The subscription's usage limit ended stories in defects that a human then retried (finding 4); type errors in red tests reached a developer who may not edit tests (finding 1); stories broke existing tests that only the full suite found (finding 2); a developer run changed a file outside its writable paths and nothing noticed (finding 3); developer runs were spent on failures out of their reach (finding 10); and every agent receives the tokens of the environment of `fx` (finding 5). This request is the first half of lot 2.0, decided on 2026-12-09 (review section 7, decisions 3 and 5): built by the loop at L1, before any W2 lot.

## Scope
- A usage-limit refusal pauses the story until the reset time, without a defect; `fx story run` resumes it. Refused red attempts are recorded.
- The red gate type-checks the red's test files, leaving out the errors of code not written yet.
- The tests that import a changed source file run with the story's checks; `fx check impacted` lists them for the spec writer.
- After a developer, reviewer or verifier run in a story worktree, the paths it changed outside its writable paths are restored and recorded.
- A developer check that fails only in files the developer may not write ends the step at once: a dispute for a story test, otherwise a defect.
- Agents receive an allowlisted environment, after a probe that the subscription login works with it.

## Out of scope
- File system and network isolation of agent runs (Docker sandbox, ADR-0008, W3).
- Planning work against the usage window (W2 scheduler).
- Running the full suite at landing: it stays once per request, before the PR (ADR-0016).
- Tests that run the command line as a child process are not found by the import graph of S-3 (see its Notes).

## Stories
- S-1 — Usage-limit pause and refused red attempts
- S-2 — Red type check of the test files
- S-3 — Tests impacted by a change run with the story
- S-4 — Changes outside the writable paths are restored
- S-5 — A failure out of the developer's reach stops the step
- S-6 — Agents receive an allowlisted environment

## Notes
Lot 2.0a. Depends on REQ-006 to REQ-014 (W1); REQ-016 (lot 2.0b) comes after this request is merged. Story order follows the order of value of the review's section 6: S-1 to S-3 remove the three most frequent override causes; S-4 and S-5 come from findings 3 and 10 and share the developer's writable paths; S-6 is last because it may move to W3 (see its precondition).

`.factory/project.yaml` already sets `story_loop.max_green_runs: 2` (decision 3 of the W1 review, set with these specs): this lot is built with two developer runs per step. Fixture projects of existing tests set `max_green_runs: 3` and keep their run counts.

Integration tests build their repositories with `withStoryRepo`, `fakeClaude`, `redDone`, `jsonLines` and `appendLine` of `packages/kernel/test/support/story-repo.ts`; the fake `claude` writes files, prints an output fixture and logs its arguments and prompt for each run. Fixture stories use `REQ-010`, which is reserved. The fixture project has no `packages/kernel/tsconfig.json`, its root `tsconfig.json` covers only `packages/kernel/src`, and it has no ESLint configuration; a test that needs a type check or a different stack profile adds or overrides those files through the `files` argument of `withStoryRepo`.

Fail-before-code: each story's `Notes` say how each AC fails on the kernel of `main` at `eee4384` (review section 6, process changes: the lot's sessions keep this check by hand until REQ-016/S-2 lands). Existing tests whose expectations a story changes are listed in its `Notes` under "Existing tests to update", for the test author to update in the red commit.
