# ADR-0076 — A running process is stopped for a cause, never for its duration

- Status: Accepted (user, 2026-12-30), the five causes included. The watcher that applies them is not built yet.
- Date: 2026-12-30
- Need: [UN-49](../bootstrap/04-user-needs.md#user-needs)
- Builds on: ADR-0043 (flaky tests); the spending caps of ADR-0066 stay as they are

## Context
- The integration tests had a limit of 180 seconds each. On a loaded computer it stopped tests that were still working:
  twice the request check of REQ-082, then two full macOS runs in a row, each on another test; passing tests took up to 174 s.
- A stopped run starts again from zero, on a computer that is just as loaded: the limit creates the delay it wants to prevent.
- A larger number is as arbitrary as a small one. It stops a slow run that works, and leaves a dead run in place until it ends.

## Decision
1. **Duration is a reason to look, never a reason to stop.** The same holds for a silent log, many files or a loaded computer.
2. **A run is stopped only for a cause that is named and shown by facts:**

| Cause | Facts that show it |
|---|---|
| Lost | The process that started it is dead and nothing reads its result any more |
| Blocked | No process of its tree uses CPU, writes or starts a child over several looks, AND what it waits for cannot come: a lock of a dead process, a child that ended, an answer nobody will give |
| Endless loop | It uses CPU, no test ends, and stacks taken at several moments show the same place with no new effect |
| Useless result | Its commit was replaced, or its setup failed so that no result can count |
| Danger | The disk is nearly full, or its memory or number of processes grows without end |

3. **First understand, then act.** A run that shows no progress is examined: which test, how many files done and left, what each
   process does or waits for. Slow because there is much to do: it goes on. Dead: it is stopped.
4. **A stop leaves a record**: the cause, the facts, the test. The cause is corrected before the run starts again.
5. The interval between two looks is a setting. It says when to look; it never decides a stop.
6. Kept as they are: a time that a test asserts, a time that the product promises, a wait on a network, and the spending caps.

## Consequences
- The unit and integration tests have no limit per test or per hook (`testTimeout` and `hookTimeout` 0 in
  `vitest.config.ts` and `vitest.integration.config.ts`). Until the watcher is built, a person applies the table above, and a hung test on a
  developer's computer stays until someone looks at it.
- `runner.time_minutes` (45 minutes for an agent run) and the minutes of `fx review run` stop work by duration too: a later
  request replaces them with the same causes.
- Hosted CI keeps its limit per job: the machine is rented and nobody can examine a process there.
