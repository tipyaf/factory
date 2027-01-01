---
format: 1
id: REQ-095
type: improvement
title: "The tests that need macOS are found by the computer"
wave: W3
components: [kernel]
rules: [CODE-001, CODE-002, CODE-004, TST-004]
---
## Need
Some tests of the factory work only on a Mac. Today a person writes the name of each one in a list, `scripts/macos-integration-tests.txt`. This list costs time and money, and hides faults:
- **It is forgotten.** A new test that is missing from the list is refused at the very end of a story, after its agents were paid. This happened twice for REQ-081/S-4 on 2026-12-30.
- **It makes requests wait for each other.** Two requests that add a test change the same file, so the scheduler does not build them side by side.
- **It hides tests that never ran on a Mac.** A test that checks both systems has a part for macOS. When nobody lists it, the proof made on the Mac does not run this part, and nothing says so. 41 files were in this case on 2026-12-31 (an upper bound: a few only quote the words).
- **It is not alone any more.** Since 2027-01-01 the Vitest configuration of the Mac names two more files itself, because they have a part for macOS and work on Linux too. Whoever reads the list alone does not see them.
- **The refusal does not help.** It says "impacted tests fails", without the name of a test, although the kernel has the names.

## Scope
- The tests that need macOS are computed at each run, from the text of the tests; there is no list to keep
- A test whose text does not show it says it itself, in one line with its reason, and a wrong line is refused
- A test that has a part for macOS also runs in the proof made on the Mac
- A file that the proof made on the Mac runs today cannot leave it, as long as the repository holds a test file of its name in any folder, without a test that fails and names it
- A landing refused for failed tests names them

## Out of scope
- Moving tests from the Mac to Linux: ADR-0071 does it, and fewer tests then need the Mac.
- Finding by computation that a test fails on Linux for a reason its text does not show: the line says it, and a forgotten line is seen in CI on Linux, as today.
- Running the macOS part of a test for a change of documents only: such a change has no proof on the Mac today either.

## Stories
- S-1 — The tests that need macOS are computed
- S-2 — The list leaves, and the commands ask the computation
- S-3 — A test with a part for macOS runs on the Mac too
- S-4 — A refused landing names its failed tests

## Notes
**Items this request cites**: SEC-011, SEC-023, SEC-061, SEC-069, SEC-115, SEC-116, SEC-150.

- SEC-011: a refused landing now writes the titles of failed tests in a record. A path, a title or a message in which the secret scan finds a secret is not shown, also in a real landing, and the output of a command is never quoted (S-4 AC-3 and AC-4).
- SEC-023: no SQL is added.
- SEC-061: the request adds two inputs, both written in the repository. The signs in `.factory/check-scope.yaml`: a value of the wrong form is refused, and every check then runs (S-1 AC-3). The line in a test file: a wrong one is refused by name (S-1 AC-2). The titles of the tests, which S-4 puts in a message, are cleaned and cut (S-4 AC-1 and AC-3).
- SEC-069: no file upload is added.
- SEC-115 (review item): S-2 and S-3 change only comments in `.github/workflows/ci.yml` and `.github/workflows/macos.yml`, those that speak of the list and of the workflow a test belongs to. The steps, `permissions`, `persist-credentials` and `timeout-minutes` stay as they are, and the linter of the workflows runs on this change.
- SEC-116 (review item): no secret, no model key and no command is added to a workflow, so CI still runs no agent.
- SEC-150 (review item): this list; each item names its AC, is a review item, or says that nothing of it is touched.

SEC-089 is not cited: the sandbox of the commands and of the agents does not change.

Probe: probe.md

**Order.** Each story follows the one before it, but for S-4, which needs only S-2. REQ-081, which had to come first, is in `main`. The request is built before REQ-092, REQ-093 and REQ-094.

**The open requests that name the list** (read on 2027-01-02; the stories of REQ-092, REQ-093 and REQ-094 are not in the repository yet and were read as drafts on 2026-12-30). Those not named in the order above may be built before or after this one:

| Request | What it says | What to do |
|---|---|---|
| REQ-085/S-4, REQ-086/S-1 to S-3, REQ-089/S-4, REQ-092/S-1, REQ-094/S-1 to S-3, REQ-097/S-1 to S-3, REQ-098/S-1 | the list is a predicted file | nothing: S-2 says why a list written again does no harm |
| REQ-086 (H-3), REQ-091/S-2, REQ-093 | a person adds the new tests to the list | nothing to add: the computation finds them, or the test gets the line of S-1 |
| REQ-089/S-1 AC-7 | the guard reports a test that is not on the list | once this request is in `main`, it is amended before it is built: no list can miss a name then, and what stays to prove is that the computation reads the `.tsx` support files |
| REQ-098/S-1 | the tests of the watcher move to a host folder, and no file outside `.factory/` may name the old path (AC-10) | if it is built second, the path moves too in the record of S-1 and in the test of S-3 AC-2; if it is built first, nothing (S-3, Notes) |

One that is merged first brings its names into the list, and S-1 AC-5 compares them with the computation. One that is merged after meets a conflict on the deleted file: the person deletes it again. They then run `pnpm exec vitest list --filesOnly -c vitest.integration.macos.config.ts` and see that it gives each file that the other request had put in the list, or in the macOS configuration by its path; a file that is not there gets a line.

**Each time `main` is merged into the branch of this request**, the person lists the macOS files of `main` with the same command, in a checkout of `main`, and adds to the record (S-1) those that it does not name. `main` put two files in the configuration by their path in two days, and the list does not show them. The test of the record then names each file that the merge would lose, and that file gets a line.

**Forecast.** 4 stories at 6.0 USD (`03-waves.md`, measured on W3): 24 USD. Gates: 5, 6 USD (HYPOTHESIS).
