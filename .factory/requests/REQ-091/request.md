---
format: 1
id: REQ-091
type: improvement
title: "Lighter tests, same checks"
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-004]
---
## Need
Tests are there to protect something, never for the sake of having them (user, 2026-12-30; UN-50). The user accepted five rules that day ([ADR-0077](../../../docs/decisions/ADR-0077-useful-tests-only.md)): what to test, at which level, three tests for an acceptance criterion (AC), how a test is merged or removed, and where the next effort goes. The playbooks say them. Nothing in the kernel holds them yet:
- a story may raise its own limit of three tests for an AC, and 69 stories did; a test added by hand, or one that names no AC, is counted by nobody;
- the red step may delete or rename a test of another story, and nothing asks what replaces it. An AC whose test was replaced is then reported as untested for ever, by a command that nothing runs;
- the red step says nothing of a story test that did not run, as long as another one fails;
- nobody sees how many seconds and lines of tests a request adds.

The time is in the integration tests: 245 cumulated minutes for 1911 of them, 0.2 minute for the 2005 unit tests (audit of 2026-12-30). This request makes them lighter and removes none.

## Scope
- A story cannot raise the limit of tests for an AC, and a test that a change adds counts, whoever wrote it, and names what it protects: an AC, or an item by hand that a request declares. Whatever the form of the call, a test that the runner runs is counted or refused, within the limits that S-2 and S-3 name
- A test that disappears in the red step names its successor, and the coverage accepts that successor once the red was accepted; an AC that a change leaves without a test and without a successor is refused
- A story test that did not run in the red step is refused
- Each request shows the seconds of its tests and its test lines for each code line, and nothing blocks on them

## Out of scope
- The removal or the merge of the tests in excess that the audit found (85 candidates in the 40 slowest files): lot 3.25.
- The holes of the tests (faults on purpose, a fake agent that behaves badly, a whole request from end to end, the mutation trial of the loop): lot 3.26.
- A wrong text in a document that a review reports with a rule and no AC: it stays advisory, as today.
- Any limit on the seconds or on the lines of tests.
- Delays that a test could set in the product: they would give about 20 seconds of waiting (ESTIMATE), for a variable that only tests use.
- What a person does by hand in the pull request: the call of the new check in the preflight and in CI, the repairs of single tests, and the documents of the spec format.

## Stories
- S-2 — The red step loses no test in silence
- S-3 — A test that a change adds counts
- S-4 — Each request shows what its tests cost
- S-5 — A story cannot raise the budget of tests

## Notes
**Items this request cites**: SEC-061, SEC-115, SEC-116.
- SEC-061: two new inputs. The key `replaced_tests` of a story is checked at the edge, with its two keys and no other (S-2, AC-1); the git ref of `--since` is refused when it starts with `-` or when git does not know it (S-3, AC-2). The test reports are read by the reader that the request check has today (S-4, AC-4).
- SEC-115 (review item, H-1): the changed CI job keeps `permissions: contents: read`, `persist-credentials: false`, its pinned actions and its time limit; the workflow linter passes.
- SEC-116 (review item, H-1): the new CI step takes no secret and starts no agent: it reads files and git commits.

No probe: the request reads test files and git commits only, through functions the kernel already has; its one measure is a trial of our own test support, whose figures are below.

**Order.** S-3 and S-5 first, side by side: they share no file. S-3 creates the one place that reads the stories and the titles. Then S-2, after both, and S-4, after S-3: these two share no file either. The request is built after REQ-081, REQ-082 and REQ-083, which change the same files (`loop/request-check.ts`, `loop/red.ts`, `scripts/preflight.ts`).

**The trial** (2026-12-31, on the code of REQ-081, one test file at a time on a calm Mac, three rounds for three files and one round for two; the same 51 tests pass in each mode). Seconds of the file, as today, then with the copied test repository, then with one runner for each test file:

| Test file | Today | Copied repository | One runner |
|---|---|---|---|
| `restart` | 100.1 | 63.2 | 97.2 |
| `story-diff` (own files, so no copy) | 14.3 | 14.3 | 13.3 |
| `land-state` | 14.9 | 10.5 | 13.5 |
| `story-branch` | 137.0 | 91.1 | 124.0 |
| `land` | 132.5 | 58.0 | 119.5 |

On a macOS proof (12.5 minutes), whose load makes the same tests 2.2 times slower, the copy would save about 2 minutes, one runner alone about 16 seconds, and one runner on top of the copy about 5 (HYPOTHESIS: projected from the number of calls in the test files).

**No story S-1.** The number was kept for one runner for each test file. The trial shows no clear gain: most of what it saves is in the preparation of the test repository, which the copy removes. It stays out.

**By hand in the pull request** (no story).
- **H-1, the check runs.** `fx check coverage --since origin/main` in `scripts/preflight.ts`, and `--since HEAD^1` in the CI job of the unit tests, whose checkout is the merge commit with a depth of 2. Done when a branch with one test title without an ID fails both.
- **H-2, tests that prove what they say.** `test/integration/toolchain/workspace.test.ts` (the refused `eslint-disable` comment) hides a real error, so that it fails when the comment works; its lint tests call ESLint on the added file and no longer on the whole repository; `test/integration/spec/playbooks.test.ts` reads the 8 playbooks and no longer 2; the fixture repository has `max_green_runs: 2`, as the project. Done when each repaired test was seen failing on a deliberate break, with the seconds before and after.
- **H-3, copies and waits.** jscpd reads the test folders with a baseline of their own, so that only a new copy is refused; a lint rule refuses a new fixed wait of one second or more, and those of today are in `eslint-suppressions.json`. Done when a new copy and a new wait are each refused once.
- **H-4, the documents.** `docs/bootstrap/02-spec-format.md`: the key `replaced_tests`, a `test_budget` that only lowers the project's, the title of a test for an item by hand (`REQ-nnn/H-n`), as in `REQ-091/H-2 …`, and the line of `request.md` that declares the item (`- **H-n, …`). `docs/kernel/fx-commands.md` and `README.md`: the option `--since`. The playbooks of the spec writer and the test author name the key instead of `Notes` for the successor, and the test author's one says that a `skipped` test is refused. ADR-0077: its list `Not built yet` loses what this request builds, and its point 5 names the pair as a third way for an AC that loses its title. `scripts/macos-integration-tests.txt`: the new tests that run a fake agent.
- **H-5, a copied fixture**: the trial shows a clear gain. `test/support/story-repo.ts` builds the test repository once for a whole Vitest run (as committed, after the red step, after the green step) and copies it; a test that passes its own files, or that changed the repository before it asks for a step, still builds its own. Nothing of the product changes. The store is removed at the end of the run, also of a run that fails, and a store that cannot be built makes its tests fail with the reason. Done when the same tests pass, one after the other and side by side, and the pull request gives the seconds of these five files with and without the copy.

**Forecast.** 4 stories at 6.0 USD (`03-waves.md`, measured on W3): 24 USD. Gates: see the plan row of lot 3.24.
