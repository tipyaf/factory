# 09 — Testing and acceptance

## Test ownership (ADR-0011)
Tests are written before code by the **test author**, from the spec only. The developer never writes or edits tests (read-only mount + fingerprint check). Disputes are evidenced and arbitrated; only the test author fixes a test.

## What to test (ADR-0012, ADR-0077)
- Per AC: one happy case and one rejection case; an extra test only for boundary, concurrency, timing or security. At most 3 by default, configurable. Every test carries its AC ID.
- The author looks first at what the existing tests already prove.
- One run of the whole command line for a story; every other detail at the lowest level that shows it.
- The wording of a document gets no AC and no test, except a value the program reads or a safety instruction. The review of the pull request reads it.

## Merging or removing a test (ADR-0077)
A test goes only when its successor is named, the successor fails on a deliberate break of the code, its AC is not left without a test, and the review of the pull request accepts it. A fix round neither merges nor removes a test; it puts one back, unchanged and under its own title, from the text in the finding, when the review asks for it. At each wave close-out the slowest test files are read again.
- **The AC of the test that goes**, also in an older request: it keeps a title of its own, or an amendment changes the AC itself (`fx spec amend`, whose gate runs again). If neither is possible, the test stays.
- **The review inside a story** only advises on these points today: a finding stops the story only when it cites an AC of that story.

## Test levels
| Level | When | Rules |
|---|---|---|
| Unit | Pure logic with branches | Fast, no I/O |
| Integration | Needs the real database, cache or API entry point | Real dependencies (containers); no mocks of our own services in integration directories (script-scanned) |
| E2E | One per essential user journey | Real stack, nothing of ours mocked, role/label/text selectors, no fixed waits, data created through the API with factories |
| Characterization | Existing untested area about to change | Protected like TDD tests (ADR-0030) |

Forbidden everywhere: skip, xfail, exclusion from the run, `|| true`, lint/type suppressions on produced code (ADR-0022).

## Acceptance (per request, ADR-0016)
1. Full suite once on the integration branch.
2. E2E journeys.
3. **UI acceptance without screenshots** (ADR-0015): mockup states and exact texts as AC; design-system compliance script; structure comparison script; reviewer reads the delivered-vs-validated gap.
4. Mutation testing, non-blocking, survivors become test-author stories (ADR-0014).
5. Spec promotion.

## Flaky tests (ADR-0043)
A test with different results on the same commit is flagged **flaky** by script, an alert is raised and a test-author story is queued to fix it. No quarantine, no exclusion. The failing run is retried once to classify, and the retry is recorded.

## Stopping a run
A test run is stopped for a named cause shown by facts (lost, blocked, endless loop, useless result, danger), never because
it lasts: unit and integration tests and their hooks have no time limit, and they write none of their own. Causes, facts and the
record of a stop: [ADR-0076](../decisions/ADR-0076-stop-for-a-cause.md). A time that a test asserts, or that the product
promises, is behaviour and stays. What still stops a run by its duration (the box, hosted CI, agent runs, mutation, some
waits in the tests) is listed there.

## Mobile
**Proposed**: same principles with emulators/simulators driven by the project's own runner; scope decided when the first mobile project arrives (open decision).

## Security
Static analysis, dependency vulnerabilities and secret scanning run as executable rules on each story diff (ADR-0022) and again in the project CI.
