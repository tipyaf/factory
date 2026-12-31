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
3. **What is not tested.** The wording of a document gets no AC and no test, except a value the program reads or a safety instruction. The review of the pull request reads the rest. ADR-0012 already leaves out framework behaviour, trivial accessors and wiring without logic.
4. **How many.** 3 tests for an AC. A story does not raise the limit to make room, corrections by hand count too, and so do tests that name no AC. Each request reports the seconds its tests add and its test lines per code line; these two figures block nothing for now.
5. **How a test is merged or removed.** First make the slow tests lighter; that loses no check. Then a test goes only when all four hold:
   - its successor is named, in the story or the pull request;
   - the code was broken on purpose where the test looks, and the successor failed;
   - the acceptance criterion (AC) that the test names is not left without a test: it keeps a title of its own, on a small test that may share a run with others, or an amendment changes the AC itself. This holds for an older request too. If neither is possible, the test stays;
   - the review of the pull request accepts it.

   On a security or data boundary, a reader's judgement never replaces the deliberate break. A fix round neither merges nor removes a test. It puts one back when the review asks for it: unchanged, under its own title, from the text that the finding carries (the fix round cannot read the git history), with a test of its own for the AC that the finding cites when that title names another AC.
6. **When we clean up.** At each wave close-out, the slowest test files are read again under point 5.
7. **Where the next effort goes.** First, faults on purpose (a kill, a cut line, a race, a hostile file) and a fake agent that behaves badly (it hangs, it writes a bad file). One whole request with the fake agent runs at each wave close-out, not on each pull request. One measured mutation trial covers `packages/kernel/src/loop/`. The screen test tools (browser, `.tsx`, the four widths of ADR-0050, accessibility) exist before the first screen lot of W4.

## Consequences
- The rule holds first where work starts: the playbooks of the spec writer, the test author and the reviewer. The rules TST-001 and TST-005 take the same text later: they are in the fingerprints of gates already paid for requests in progress.
- The kernel still wants a test title for every AC (`RED_AC_UNCOVERED`, `AC_UNTESTED`). So the wording of a document stays out of the ACs; an AC already written on it keeps one small test.
- One title names one AC, the one it starts with. So when two tests of two ACs become one test, the second AC loses its title, often the only one it has. In the request being built, the gates and the request check refuse an AC without a title. In an older request, only `fx check coverage` finds it (`AC_UNTESTED`), and neither the preflight nor CI runs it on our requests.
- The AC of a landed story can be changed: `fx spec amend`, with `--on <REQ-nnn>` when the branch of its request is merged. Its paid gate runs again. AC numbers have no gap, so when an AC goes, the titles of the ACs after it are renamed.
- Not built yet, and until then:
  - The three limits of point 4 as scripts, and the two figures for each request. A story can still raise its limit, and `fx spec amend` remains the way out of a fix round whose budget is full.
  - A review that stops a story on these rules. Inside a story, a finding that cites only a rule advises and stops nothing; it becomes a fix only when it cites an AC of the story. So the acceptance that counts today, for a test that goes and for the text of a document, is the review of the pull request.
  - A red gate that refuses a `skipped` test. Tests whose shared run fails in a `beforeAll` are skipped, and the gate says nothing as long as another test of the story fails; it speaks only when no test of the story fails. The playbook of the test author says how to share a run so that they fail.
  - A way to put back a removed test that is too long for the fix round. The reviewer reads the whole test, in the diff of its prompt or, for a file left out of it, in `.fx/story.diff`; the fix round sees only the last 12,000 characters of a finding's output. When the text is missing or cut, the round writes nothing in its place and stops for a person.
  - A check that a test removed in the red step has a named successor, and a coverage check that accepts this successor in place of a title.
  - Everything in point 7.
- This work is not in the plan yet. Its rows come with the specs of REQ-091: lot 3.24 (lighter tests, and the limits), lot 3.25 (tests in excess), lot 3.26 (holes in the tests). The screen test tools belong to W4.
- A long run hides a second failure behind the first. We accept it for one run a story.
