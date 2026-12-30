# ADR-0077 — Useful tests only

- Status: Accepted (user, 2026-12-30)
- Date: 2026-12-30
- Need: [UN-50](../bootstrap/04-user-needs.md#user-needs)
- Amends: [ADR-0012](ADR-0012-essential-tests-budget.md) (test budget). ADR-0011 (who writes a test, who may change it) and ADR-0014 (mutation) stay as they are.

## Context
An audit of our 3916 tests on 2026-12-30 found:
- Most are useful. In a random sample of 330, about 14 % (+- 4) are not worth keeping as they are.
- The time is in the integration tests: 245 cumulated minutes for 1911 of them, 0.2 minute for the 2005 unit tests. The main waste is the same whole `fx story run`, replayed to check one more detail.
- An AC on the wording of a document forces a test of words, because every AC needs a test (37 tests).
- The budget of ADR-0012 looks at one AC at a time: it cannot see that another AC or story already proves the same thing. 69 stories raised their own limit.
- 40 serious defects passed every test. 17 needed one more test with the fake agent, 8 a fault put in on purpose.

## Decision
1. **When a test is written.** A test protects a behaviour somebody needs. Its author first looks at what the existing tests already prove, and adds what is missing.
2. **At which level.** One run of the whole command line for a story, which checks several details. Every other detail is tested at the lowest level that shows it.
3. **What is not tested.** The wording of a document gets no AC and no test, except a value the program reads or a safety instruction. The review reads the rest. ADR-0012 already leaves out framework behaviour, trivial accessors and wiring without logic.
4. **How many.** 3 tests for an AC. A story does not raise the limit to make room, corrections by hand count too, and so do tests that name no AC. Each request reports the seconds its tests add and its test lines per code line; these two figures block nothing for now.
5. **How a test is merged or removed.** First make the slow tests lighter; that loses no check. Then a test goes only when all three hold:
   - its successor is named, in the story or the pull request;
   - the code was broken on purpose where the test looks, and the successor failed;
   - the review accepts it.

   On a security or data boundary, a reader's judgement never replaces the deliberate break. A fix round neither merges nor removes a test.
6. **When we clean up.** At each wave close-out, the slowest test files are read again under point 5.
7. **Where the next effort goes.** First, faults on purpose (a kill, a cut line, a race, a hostile file) and a fake agent that behaves badly (it hangs, it writes a bad file). One whole request with the fake agent runs at each wave close-out, not on each pull request. One measured mutation trial covers `packages/kernel/src/loop/`. The screen test tools (browser, `.tsx`, three widths, accessibility) exist before the first screen lot of W4.

## Consequences
- The rule holds first where work starts: the playbooks of the spec writer, the test author and the reviewer. The rules TST-001 and TST-005 take the same text later: they are in the fingerprints of gates already paid for requests in progress.
- The kernel still wants a test title for every AC (`RED_AC_UNCOVERED`, `AC_UNTESTED`). So the wording of a document stays out of the ACs; an AC already written on it keeps one small test.
- Not built yet: the three limits of point 4 as scripts, the two figures for each request, and everything in point 7. They belong to the W3 lot on lighter tests and to W4. Until then a story can still raise its limit, and `fx spec amend` remains the way out of a fix round whose budget is full.
- A long run hides a second failure behind the first. We accept it for one run a story.
