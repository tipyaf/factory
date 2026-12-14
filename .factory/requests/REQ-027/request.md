---
format: 1
id: REQ-027
type: feature
title: Request gates and the acceptance stage
wave: W2
components: [kernel]
rules: [CODE-002, CODE-003, CODE-004, TST-001, TST-004, TST-005]
---
## Need
W2 runs a request from validated design to pull request with the human only at design and PR review (`docs/bootstrap/03-waves.md`, W2 exit). Lot 2.3 (REQ-022) gave the kernel the request level of the build: `fx request run`, `fx request check`, the attribution of failing tests to stories, `fx request pr`. What that level still lacks is the acceptance stage of ADR-0016 and `docs/design/09-testing-acceptance.md`, a gate on the whole request and one fix round for the story a failure belongs to. `docs/analyses/lot-2-6-scope.md` holds the reading of the kernel at `d9e826f`, `docs/analyses/request-target-map.md` the code that assumes a story target, `docs/analyses/acceptance-sources.md` what the design already fixes.

- **Gates take story targets only.** One regex (`TARGET`, `gate/checklist.ts:6`) validates the checklist `target` and every `fx gate` argument; `runGate` splits the target into a request and a story and reads `checklists/<stage>-<story>.yaml` (`gate/run.ts:83-86`); `STAGES` is `specs` and `build` (`gate/required-items.ts:2`). `docs/bootstrap/02-spec-format.md` already names `checklists/<stage>.yaml` for request gates "(from W2)".
- **The request check is a step record, not a gate.** `fx request check` appends one `request_checked` record (`story/request.ts:59-72`) and writes no checklist, so nothing downstream fingerprints it: a story spec or `request.md` changed after the check leaves `fx request pr` as willing as before (`story/pr-body.ts:81-93`). The design's rule, that changing a validated artifact invalidates every downstream gate (`docs/design/03-gates-questions.md:10`), does not hold at the request level.
- **A failed request check has no fix round.** The failing tests are attributed to stories (`story/request.ts:36-48`) and then the human runs the round by hand; REQ-022 left it to this lot. ADR-0016 says each attributed story gets one fix round, then the suite runs again; ADR-0039 says the developer fixes it. A fix round exists for review findings only (`story/fix.ts:9-14`), and a landed story has no worktree (`loop/land.ts:142`).
- No failing test has ever been attributed on a real request: the 5 `request_checked` records of `main` hold one failure, a request check with no failing test (REQ-022's `mutation-dry-run`). Stories 5 and 6 are proved by fixtures only.

## Scope
- The `acceptance` stage and its gate on a request target: checklist `checklists/acceptance.yaml`, four required items, upstream files `request.md` and every story file (S-1).
- `fx gate acceptance <REQ-nnn>`, `fx gate status <REQ-nnn>` and `fx gate override acceptance <REQ-nnn>` (S-2).
- `fx request check` writes the acceptance checklist from its checks and appends the gate record (S-3).
- `fx request pr` opens only on a valid, passing acceptance gate (S-4).
- `fx request fix <REQ-nnn>`: one fix round of each story the latest failed request check names, by the developer on a branch cut from the integration tip, landed back on it (S-5).
- `fx request accept <REQ-nnn>`: the check, one fix round per attributed story, the check again (S-6).

## Out of scope
- A request-level `specs` gate (spec writer, `request.md` as the gated file, specs gates stale when `request.md` changes): lot 2.7. Lot 2.6 takes a request target for the `acceptance` stage only, and `fx gate specs REQ-nnn` is refused.
- E2E journeys, UI acceptance checks and spec promotion, the other items of the acceptance gate in `docs/design/03-gates-questions.md:20`: no E2E runner exists, mockups are W4's and the spec writer is lot 2.7's. Mutation testing stays a profile request check.
- Request-level AC IDs, review findings, test titles, commit subjects and prompts: a fix round is always about a story (`docs/analyses/request-target-map.md`).
- A second fix round, or a second pass of `fx request accept`: ADR-0016 gives each story one round; what the round does not fix goes to the human.
- Committing the checklist and the records the check writes: they stay uncommitted in the main checkout like the `request_checked` record today (W2 findings, "state records left uncommitted"); `fx state sync` keeps the acceptance checklist as it keeps the `build` ones (S-3).
- Running the acceptance stage from the scheduler (lot 2.11) and merging the PR (ADR-0052).
- Test authoring in the acceptance fix round: the failing tests already exist and are protected (ADR-0011); a test that is wrong is a dispute for the human here.

## Stories
- S-1 — The acceptance gate on a request target
- S-2 — fx gate takes a request target
- S-3 — fx request check records the acceptance gate
- S-4 — fx request pr needs a valid acceptance gate
- S-5 — One fix round of an attributed story
- S-6 — fx request accept

## Notes
Lot 2.6 builds after lots 2.3 (REQ-022, merged) and 2.5 (REQ-025): its row in `docs/bootstrap/03-waves.md` says `2.3, 2.5`. Two files overlap with REQ-025: `story/steps.ts` (REQ-025/S-1 and S-3 against S-5 here: the new `StepName`) and `cli/commands/gate.ts` (REQ-025/S-3 and S-4 against S-2 here). S-6 changes neither; S-3, S-5 and S-6 share `cli/commands/request.ts`. Building after lot 2.5 has landed avoids the conflicts. Specs written against `main` at `d9e826f`.

Order. S-1 first; S-2 and S-3 need only S-1; S-4 needs S-2 (its tests build a gate record with `fx gate acceptance`); S-5 needs S-3; S-6 needs S-5. S-3, S-5 and S-6 all change `cli/commands/request.ts`: they land in that order.

Size. Six code stories, within ADR-0056's three to eight (the row says about 5; `fx gate` taking the target in its own story, S-2, is the sixth). Estimate: 14.4 USD of builds (6 × 2.40) and 1.7 USD of gates, under the 40 USD cap; each story under 5 USD. S-5 is the uncertain one: a new agent loop on a landed story with no real record to calibrate on. If its build runs past 5 USD the story is split, not capped higher.

Shared decisions.
- The acceptance checklist is `.factory/requests/<REQ-nnn>/checklists/acceptance.yaml`, its `target` is `REQ-nnn`, its items are `stories-landed`, `tests-green`, `profile-checks-pass` and `coverage-complete` (S-1). The checks of `fx request check` map to them by name: `install`, `unit tests` and `integration tests` to `tests-green`; `test check <id>`, `rule <id>` and `request check <id>` to `profile-checks-pass`; `coverage` to `coverage-complete` (S-3). The stage has no semantic item: no verifier runs.
- The stage has no earlier-stage rule. A request's stories' `build` gates are invalidated by a spec amendment (`loop/amend.ts`); requiring them valid would block every amended request, so `stories-landed` reads the `landed` records, as `fx request check` does (`story/request.ts:75-78`).
- A new problem code, `TARGET_STAGE_MISMATCH`, for a stage and a target of different kinds. New step: `acceptance_fix` (S-5).
- ADR-0068's items apply from W3; none is a story of this lot. SEC-089 (the engine sandbox, REQ-026) covers S-5's agent run, which goes through `runAgent` like every other; SEC-013 (`fx request pr` scans its body) is lot 3.0's (`docs/analyses/lot-2-6-scope.md`).

Integration tests build their repositories with `withStoryRepo`, `fakeClaude`, `fx`, `jsonLines`, `appendLine`, `redDone` and `greenDone` of `packages/kernel/test/support/story-repo.ts`; unit tests of the gate use `memoryFs` (`test/support/memory-fs.ts`); fixture stories use `REQ-010`, which is reserved. A fake `gh` is a script named by `FX_GH_BIN` (`test/integration/story/request-pr.test.ts`). The request-check fixtures (landed stories, a failing test) are in `test/integration/story/request-check.test.ts`.

The loop runs the main checkout's kernel, so none of these stories applies to this request's own build; lot 2.6 is run by lot 2.4's tools (`fx request run`, `fx request check`, `fx request pr`). Fail-before-code: each story's `Notes` say how each AC fails on `main` at `d9e826f`. The red gate demands that every test naming an AC of a code story fails before its code (`RED_NOT_FAILING`): a rejection case that already holds today shares its test with an assertion that does not.
