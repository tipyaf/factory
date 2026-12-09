---
format: 1
id: REQ-016
type: improvement
title: Kernel fixes from W1, review, specs and records
wave: W2
components: [kernel]
rules: [CODE-001, CODE-002, CODE-003, CODE-004, TST-001, TST-002, TST-004, TST-005]
---
## Need
The second half of lot 2.0 (`docs/bootstrap/reviews/W1.md` section 6, decisions 3 and 4 of 2026-12-09). The review step found 13 real bugs in W1 but multiplied the cost per story by 3.5, much of it spent proving test gaps with a mutation run per finding, a per-story mechanism ADR-0014 and ADR-0017 abandoned; its fix round can also push an AC over its test budget (findings 3 and 6). Six ACs could not fail before any code and were amended by hand, with uncommitted edits and hand re-gates (findings 1 and 8). And the records miss what the W2 review needs to count corrections by cause: the cause of an override, a per-step and per-request cost view, and a coverage check without its standing false positive (findings 9 and 12).

## Scope
- The fix round's red gate checks the test budget; the reviewer does not prove findings with mutation runs; such findings and other advisory findings are listed as the request's debt by `fx check debt`.
- The fail-before-code rule in the spec writer's playbook and in the verifier's judgement of the specs gate.
- `fx spec amend`: an amended story is checked, re-gated with its dependents, committed on the integration branch and recorded.
- Override records carry a cause.
- `fx runs report --by step` and `--by request`; coverage accepts a template title that starts with a full AC ID.
- `fx state sync` takes the target's records when they extend the local ones.
- Test-only stories (`kind: tests`): a red whose tests pass on the current code, no green step, landed as the red commit alone.

## Out of scope
- The reviewer's trial at effort medium (decision 4): a settings change in `.factory/project.yaml` after this request, measured on 10 stories.
- The request owning the W1 hotfix behaviours (section 6, story 8): REQ-017, made of `kind: tests` stories, after this request.
- The mutation-debt request of test-only stories (decision 3): specified after REQ-017.
- The specs stage with the spec writer agent (W2).
- Changing what `fx level check` counts (decision 1: no change to ADR-0052's rule).

## Stories
- S-1 — Fix round budget and reviewer proofs without mutation runs
- S-2 — The fail-before-code rule
- S-3 — fx spec amend
- S-4 — Override records carry a cause
- S-5 — Runs by step and by request, template titles
- S-6 — Test-only stories

## Notes
Lot 2.0b. Depends on REQ-015 (lot 2.0a), merged first: its stories run under REQ-015's usage-limit pause, red type check, impacted tests and checks of writable paths. Story order follows the review's order of value (stories 5, 6 and 7 of its table; its story 7 is split here in S-4 and S-5, and its refused red attempts are in REQ-015/S-1 with the rest of finding 4). S-6 was added after the lot 2.0 specs PR (#19), when option A of its question was chosen: story 8 of the review becomes S-6 here (the kind) and REQ-017 (the hotfix behaviours and the equivalent mutants).

Integration tests build their repositories with `withStoryRepo`, `fakeClaude`, `redDone`, `jsonLines` and `appendLine` of `packages/kernel/test/support/story-repo.ts`; fixture stories use `REQ-010`, which is reserved; in the fixture, `REQ-010/S-2` depends on `REQ-010/S-1`.

Fail-before-code: each story's `Notes` say how each AC fails on the kernel of `main` at `eee4384` (S-6: `ddc6afc`, which changed no kernel code); REQ-015 does not change what these ACs rely on. Existing tests whose expectations a story changes are listed under "Existing tests to update".
