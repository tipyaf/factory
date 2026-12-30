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
- **It hides tests that never ran on a Mac.** A test that checks both systems has a part for macOS. When nobody lists it, the proof made on the Mac does not run this part, and nothing says so. 41 files are in this case (an upper bound: a few only quote the words).
- **The refusal does not help.** It says "impacted tests fails", without the name of a test, although the kernel has the names.

## Scope
- The tests that need macOS are computed at each run, from the text of the tests; there is no list to keep
- A test whose text does not show it says it itself, in one line with its reason, and a wrong line is refused
- A test that has a part for macOS also runs in the proof made on the Mac
- A landing refused for failed tests names them

## Out of scope
- Moving tests from the Mac to Linux: ADR-0071 does it, and fewer tests then need the Mac.
- Finding by computation that a test fails on Linux for a reason its text does not show: the line says it, and a forgotten line is seen in CI on Linux, as today.
- Running the macOS part of a test for a change of documents only: such a change has no proof on the Mac today either.

## Stories
- S-1 — The tests that need macOS are computed
- S-2 — A test with a part for macOS runs on the Mac too
- S-3 — A refused landing names its failed tests

## Notes
**Items this request cites**: SEC-023, SEC-061, SEC-089.

- SEC-023: no SQL is added.
- SEC-061: the request adds two inputs, both written in the repository. The signs in `.factory/check-scope.yaml`: a value of the wrong form is refused, and every check then runs (S-1 AC-3). The line in a test file: a wrong one is refused by name (S-1 AC-2). The titles of the tests, which S-3 puts in a message, are cleaned and cut (S-3 AC-1).
- SEC-089: the sandbox of the commands and of the agents does not change.

Probe: probe.md

**Order.** S-2 follows S-1, whose computation it extends. S-3 needs neither. The request is built after REQ-081 is in `main`, and before REQ-092, REQ-093 and REQ-094, whose stories still name the list: S-1 says why this does no harm.

**Forecast.** 3 stories at 6.0 USD (`03-waves.md`, measured on W3): 18 USD. Gates: 4, 5 USD (HYPOTHESIS).
