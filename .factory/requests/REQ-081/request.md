---
format: 1
id: REQ-081
type: improvement
title: "A faster story loop with the same checks"
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
A story takes too long, and nobody sees where the time goes (user, 2026-12-29: go faster with the same quality and control).

- Of the landed stories of W3, the mean was 25 minutes before 2026-12-28 09:00Z (agents 15, the rest 10) and 54 minutes after it, median 48 (agents 26, the rest 28; 18 stories).
- The loop runs the same checks twice on the same content: the landing runs the whole of the story checks that the green step, the fix step or the adoption has just passed (3.9 minutes a story at the median, 5.7 at the mean), and the developer step runs the story tests that the red gate has just run (1.0 and 2.6).
- The checks run the slowest test files several times a story: two tests of the slowest file each wait 58 s for a deferral of the scheduler, and the story fixtures start each test run through `pnpm`.
- No record holds how long a check took or whether the computer slept, so a slowdown is found by hand.

## Scope
- The landing does not run again a check that passed in the same `fx` process on content proved unchanged, and the gate record says which check counts
- The developer step of the green step does not run again the story tests that the red gate has just run on the same content
- A person reads, computed by a program, where the time of each story step goes, with the sleep of the computer apart
- The measured waits of the slowest integration tests are removed, with the same tests and assertions

## Out of scope
- Fewer reviews, fewer tests, another model or effort.
- Two stories or two requests at the same time.
- A result kept from one `fx` process to another, or read from a file, a record or a message: an agent could write it.
- The developer step and the baseline of a fix round. Before the fix developer only the round's changed test files have run. The baseline runs the files that name the story, host tests included, and the checks run the changed test files too without host tests: of 18 stories the two lists were equal for 11, which is under 1 minute a story.
- One test run for the story tests and the impacted tests together: its gain is only modelled (1.7 to 2.9 minutes a story at the median), and it changes how an error outside any test is attributed. A candidate for the audit of lot 3.11.
- The time of commands run by hand (`fx story red`, `green`, `review`, `fix`, `land`).

## Stories
- S-1 — The kernel can tell that a worktree holds the same content as at a check
- S-2 — The landing and the developer step do not run again what has just run on the same content
- S-3 — A person sees where the time of each story step goes
- S-4 — The slowest waits of the integration tests are gone

## Notes
**Items this request cites**: UN-41, SEC-089, SEC-011.

- SEC-089: the sandbox is unchanged. A check result is kept in the memory of the `fx` process only, so nothing that an agent or a command writes can claim that a check passed.
- SEC-011: the new records hold digests, times, step names and story ids, no file content and no secret value.

**Probe**: probe.md

**Stated loss.** A test that passes once and fails once is sometimes caught today by the second run. In the records up to 2026-12-30 (470 build gates, 138 failed), two landings are such cases: REQ-066/S-2 (2026-12-26T18:40) and REQ-077/S-1 (2026-12-29T01:22), both on the impacted tests. With this request both would have landed. Every test file that these checks run is run again later: the request check runs all unit and integration files of each component except the host tests (`loop/request-check.ts`), the impacted tests are a part of them (`loop/story-tests.ts`, `loop/green.ts`), `fx request pr` needs a passing request check at the tip (`story/pr-body.ts`), and CI runs the suite on the pull request. The loss is one chance to see the failure, not the last one.

**Order.** S-1, then S-2. S-3 and S-4 do not depend on them. This request is built after REQ-078, which changes `loop/land.ts`: the landing keeps judging and merging exactly as REQ-078 S-2 says, only the source of the check results changes.
