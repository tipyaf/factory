---
format: 1
id: REQ-006
type: improvement
title: Kernel fixes from W0
wave: W1
components: [kernel]
rules: [CODE-001, CODE-002, CODE-003, CODE-004, TST-001, TST-002, TST-004, TST-005]
---
## Need
The W0 review found defects in the story loop that would make W1 measurements wrong or W1 lots impossible to build at L1: every step record of `fx story run` carries the same time (finding 8), `fx story retry` leaves no trace in the gate records (finding 9), state records are never committed (finding 7, decision 2, ADR-0062), every agent runs on the engine's default model (finding 13, decision 5, ADR-0063), and the developer can write only under `src/`, so playbooks and scripts cannot be built by the loop. This lot fixes them first, as the first real loop runs at L1 (lot 1.0 of `docs/bootstrap/reviews/W0.md` section 6).

## Scope
- One time per record, taken when the record is written.
- `fx story retry` also appends a `build` gate record.
- Model and effort per agent from `project.yaml`, passed to the engine.
- Requested model and effort kept on run records.
- Predicted files outside `src/` writable by the developer.
- State records committed with the landing, on the integration branch.
- `fx state sync`: bring `main` into the main checkout after a lot's PR is merged, keeping local records.
- Existing test files changed by the test author run with the story's tests.

## Out of scope
- Playbook headers and default efforts from playbooks (lot 1.1, REQ-007).
- Model fallback chains (ADR-0026, W3).
- Restricting `Bash` writes during a run (Docker sandbox, ADR-0008).

## Stories
- S-1 — Each record carries the time it is written
- S-2 — fx story retry writes a build gate record
- S-3 — Model and effort per agent
- S-4 — Run records keep the requested model and effort
- S-5 — The developer may write predicted files outside src
- S-6 — State records committed with the landing
- S-7 — fx state sync after a merged PR
- S-8 — Existing tests changed at red are story tests

## Notes
Built at L1 by `fx story run` from the main checkout, whose kernel is the W0 kernel: until this lot's PR is merged, its own state records are committed by hand on the integration branch (ADR-0062). Fixture stories in tests use `REQ-010`, which is reserved (`docs/bootstrap/02-spec-format.md`); `withStoryRepo`, `fakeClaude` and `jsonLines` in `packages/kernel/test/support/story-repo.ts` build the integration test repositories, and the fake `claude` logs its arguments and prompt for each run. Agent names are those of the playbooks: `test-author`, `developer` (later `reviewer`, `verifier`). Efforts accepted by the pinned Claude Code (2.1.307): `low`, `medium`, `high`, `xhigh`, `max`.

W1 stories change W0 behaviour that W0 tests pin. Two conventions keep a headless build possible: a new input of an existing function is optional, so existing callers and tests still compile; and a story whose change breaks the expectation of an existing test names that test file in its `Notes` under "Existing tests to update", for the test author to update in the red commit (only the test author changes tests, ADR-0011).
