---
format: 1
id: REQ-008
type: feature
title: Build checks
wave: W1
components: [kernel]
rules: [CODE-001, CODE-002, CODE-003, CODE-004, TST-001, TST-002, TST-003, TST-004, TST-005]
---
## Need
A story lands today when its tests pass and type check and lint are clean. Design section 03 asks more of the build → land transition: stack profile rules on the diff and no forbidden pattern (ADR-0022), the test budget (ADR-0012), AC ↔ test coverage. The W0 review adds: coverage was computed by an ad hoc script (section 2), decisions were proved only by integration tests and escaped mutation (findings 1, 2), and surviving equivalent mutants could not be recorded (finding 11). Lot 1.2.

## Scope
- AC ↔ test coverage: a pure check and the `fx check coverage` command.
- The test budget in the red gate.
- Forbidden patterns on the story diff, and the stack profile's rule checks, in the green checks and the `build` gate.
- Changed source files classified as decision (`business_logic`) or I/O (`io`).
- The `specs` gate requires a unit AC when a story predicts a decision file.
- Equivalent mutants recorded with a reason, and excluded from the score.

## Out of scope
- Test lines per code line and maximum test length (ADR-0012 budget keys other than `max_tests_per_ac`).
- Secret scanning and dependency audit rules (need tools in the stack profile; later wave).
- Turning surviving mutants into test author stories (ADR-0014, W5).

## Stories
- S-1 — AC to test coverage check
- S-2 — The fx check coverage command
- S-3 — Test budget in the red gate
- S-4 — Forbidden patterns on a diff
- S-5 — Source files classified as decision or I/O
- S-6 — Build checks at green and landing
- S-7 — The specs gate requires a unit AC for decision files
- S-8 — Equivalent mutants recorded with a reason

## Notes
Depends on REQ-006 and REQ-007 (`testBudget` of REQ-007/S-3; predicted files outside `src/` writable, for `scripts/mutation.ts`). New pure checks go under `packages/kernel/src/check/`, a `business_logic` folder of the kernel since the W1 specs. Glob patterns of `business_logic` and `io` are relative to the component path and are matched with `matchesGlob` of `node:path`. Fixture repositories in integration tests declare neither `business_logic` nor `io` unless a test adds them; checks that need them are skipped for such components, so the W0 integration tests keep passing. The W0 build checklist item `typecheck-lint-clean` becomes `profile-rules-pass` (type check and lint are rule CODE-001 of the stack profile).
