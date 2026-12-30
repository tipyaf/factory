# ADR-0012 — Test what matters: a test budget

- Status: Accepted, amended by ADR-0077
- Date: 2026-12-06

## Context
Too many tests cost CI time, tokens and maintenance, and freeze the implementation.

## Decision
- **Per AC**: one happy case and one rejection case. An extra test only for a named kind: boundary value, concurrency, timing, security.
- **Lowest level that proves the behavior**: unit for pure logic, integration when the real database or API is needed, E2E for user journeys during acceptance testing.
- **Not tested**: framework or library behavior, trivial accessors, wiring without logic.
- **Budget configurable per project**: max tests per AC. A script checks it; going over sends the tests back to the test author to trim. (Corrected on 2026-12-30: this line also promised a check of the test lines per code line and of the length of a test. That script was never written; ADR-0077 reports the first figure and blocks nothing.)
- **Traceability**: every test carries the ID of the AC it proves; every AC has at least one test (checked by script).

## Consequences
- Mutation testing (ADR-0014) catches gaps left by a too-thin suite; the budget prevents the opposite excess.
