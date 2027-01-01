# ADR-0076 — A running process is stopped for a cause, never for its duration

- Status: Accepted (user, 2026-12-30), the five causes included. `scripts/watch-run.ts` stops a command by itself for three of them (lost, useless result, a nearly full disk); a person judges the rest, and the kernel's own runs wait for a later request.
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
- The unit and integration tests have no limit per test or per hook (`testTimeout` and `hookTimeout` 0 in `vitest.config.ts`
  and `vitest.integration.config.ts`), and `scripts/check-tests.ts` refuses the usual ways to write one on a test or a
  hook. It reads the code of the file, not what Vitest does with it. Since 2027-01-01 a parser tells the strings, the
  regex literals and the comments from the code, and a test file that does not parse is refused:
  - Seen: a last argument, or a `timeout` in options written as an object, on `it`, `test`, `describe`, `suite` and the
    hooks, also after `.each`, `.for`, `.runIf(…)` or `.skipIf(…)`, and, for a test or a suite, under the name that a
    static import of Vitest or `const name = test.extend(…)` gives it; the keys `testTimeout` and `hookTimeout`, also
    quoted or in their short form (`{ testTimeout }`).
  - Not seen, for example: a setting that is assigned (`config.testTimeout = 5`), a key between brackets, a hook under
    another name, a test renamed in another way. This list is not complete; the comment of `timeLimitLines`
    (`packages/kernel/src/check/test-rules.ts`) says more. A limit written in such a way passes the script.
  - Refused even when there is no limit: shared options in the second place (`it("name", RETRY, run)`), `undefined` as
    the last argument, and `testTimeout` or `hookTimeout` alone between braces or commas, even where the code only reads
    it. Write the options as an object in the call.
- A test that never ends therefore stays until someone looks at it. This holds on a developer's computer and for the runs
  that the kernel starts with nobody there: the red and green gates of the unattended story loop, the request check, and the
  scheduler (`fx schedule run`, which `core service` starts), which waits for its run and, with `scheduler.max_parallel` 1,
  starts no other work meanwhile. No output names the test while it hangs: the output of a test command is read once the
  command has ended.
- `node scripts/watch-run.ts` watches a command that a person or a session starts through it: one line per look, and
  the facts of a run that does not move, with the test files that a worker had taken and not ended. A hung test stays
  until someone reads that report.
- The watcher stops a run by itself for three causes only: its owner is gone, the commit it tests was replaced, the
  free disk is under the floor. "Blocked" on the lock of a dead process has no subject today: every lock of the factory
  refuses, takes over or gives up by itself. Of `danger` it sees the disk only.
- What it reports, without stopping the run, for a person to judge:
  - `NO PROGRESS`: `--still-looks` looks in a row without any sign (no test or test file ended, no output, no new
    process, no CPU above the floor, no process that waits for a disk).
  - `NO TEST ENDS`: `--busy-looks` looks in a row in which no test and no test file ended, whatever else the run does.
    Tests are seen to end through a progress file (Vitest, through `scripts/watch-reporter.ts`); the file stays when the
    Vitest run of the command is over, so a long step that follows it is reported too. Without a progress file no test
    can be seen to end: such a command is reported after that number of looks, and the report says that no progress
    file exists.
- Each of the two is reported once for one row of looks. A look that found no sign and could not read the processes
  counts for neither number and reports nothing. A report holds the processes of the run: when the look that reaches the
  number cannot read them, those of the last reading that worked, with the time of that reading; when no reading has
  worked yet, the report waits for one. Every reading counts: at the start, between two looks or at a look. The state
  and CPU time of each process are read at a look only: a report whose look cannot read them gives those of the last
  look that could, with their time. A progress file that cannot be read likewise keeps what it said before.
- A stop, and a signal to the watcher, end every process of the run that the watcher has seen, and their groups, by the
  rule of the kernel (`packages/kernel/src/engine/process.ts`). It reads the process table when the command starts, at
  each look and at least every 10 seconds. A process that left the group of the command, and whose parents all ended
  between two readings, is never seen and stays. A stop reads the table again after a reading that failed. When a process
  it has seen is still there, or the table stays unreadable, the watcher says so and the record holds it. Once a stop has
  begun, no look is written and no report is added. A report whose facts were still being gathered is then named, on
  stderr and in the entry of the stop, as not recorded.
- The processes end before anything is written. A record that cannot be written is said on stderr and changes neither a
  stop nor the result of the command; a record that can be seen to be unusable is refused before the command starts.
- A tool that gathers the facts is ended after 60 seconds, or 5 seconds after the command has ended: the report then says
  that it was not read. At the start, a reading that fails is said as that, and the command does not start.
- The watcher ends once its reader has every byte of the output; a signal ends that wait.
- The runs that the kernel starts itself get the same causes later, under the need UN-49. Until then a person applies the
  table.
- A command is over when its process exits, even when a process it left behind still holds its output.
- To find the test that hangs:
  1. `ps -ax -o pid=,ppid=,etime=,command= | grep vitest` gives the running command: its config, its files and, after
     `-t`, its filter. `lsof -a -p <pid> -d cwd` gives the folder it runs in.
  2. In that folder, run the same config, files and filter twice by hand: `pnpm exec vitest list` writes every test;
     `pnpm exec vitest run ... --reporter=verbose` writes a line for each test as it ends.
  3. In a file that does not end, the first test of the list with no line is the one that hangs. A hook that hangs shows
     as the first test after it with no line. When every test of the file has its line and the file does not end, a hook
     that runs after the last test (`afterAll`) hangs.
- This ADR replaces the times that older specs write for a test: the 60 s limit of a run in the notes of REQ-082/S-1, the
  limits that H-2 of REQ-082 measures against (the measure is now in the row UN-42 of
  `docs/bootstrap/04-user-needs.md`), and the canary "by timeout" of REQ-051/S-3 (the FIFO test now fails because it had
  to send a writer). The 20 seconds of REQ-082/S-1/AC-3 stay: a test asserts them.

## What still stops a test run, or a test, by its duration
Kept until a later request, or because it is what a test asserts or a wait on something that may not come:
- `runner.time_minutes` (45 minutes for an agent run) and the minutes of `fx review run`: a later request replaces them
  with the causes above.
- `fx box ci` stops each check at its `timeout_min` in `box/checks.yaml`, 20 minutes for the whole suite (`test-box`) and
  10 for `gate-canaries`.
- Stryker (`pnpm mutation`) keeps its default limits for the dry run and for each mutant: `stryker.config.json` sets none.
- Hosted CI keeps its limit per job: the machine is rented and nobody can examine a process there.
- Waits with a deadline that stay in the tests:
  - `vi.waitFor` and `expect.poll` with no `timeout` written wait 1 second (their default).
  - `packages/core/test`: `support/served.ts` (15 s for a line of the stream), `integration/api/server.test.ts` (5 s),
    `integration/host/serve.test.ts` (15 s, then the server is killed).
  - `packages/kernel/test/integration`: `box/box-guard.test.ts` (5 s, then a writer), `box/installer.test.ts` (10 s),
    `box/box-install-run.test.ts` and `box/box-install-proxy-answers.test.ts` (2 s), `cli/check-sast.test.ts` (5 s),
    `engine/egress-proxy.test.ts` (5 s), `engine/run-agent-context.test.ts` (2 s after the signal),
    `host/box-hidden-path.test.ts` (5 s, then the test fails), `host/command-sandbox-reach.test.ts` (5 s for a
    connection), `host/pull-review-replay.test.ts` (`expect.poll`, 1 s), `engine/spawn-command.test.ts` (the process it
    leaves behind ends itself after 20 s), `story/schedule-run-recover.test.ts` (600 looks of 0.1 s for a held check,
    5 and 60 s for processes to end), `story/spec-stage.test.ts` (3 s, then a writer), `story/schedule-run.test.ts` (its child ends itself
    after 60 s), `host/run-limits.test.ts` (5 and 13 s), `host/box-install-linux.test.ts`, `host/egress-deny.test.ts`
    (10 s for one child), `host/agent-sandbox-story-tests.test.ts` (the 10 minutes of an agent's tool call),
    `story/signal-stop.test.ts` (its command ends itself after 120 s), `toolchain/preflight-repeated-runs.test.ts` (the
    20 s of the criterion).
  - `packages/kernel/test/support`: `review-claude.ts` (20 s for the description), `review-run-cli.ts` (a script is
    killed after the seconds that its caller gives), `schedule-run.ts` and `fake-podman-program.ts` (a fixed number of
    looks).
  - `scripts/test/integration`: `watch-run.test.ts` (each command that it watches ends itself after 30 or 60 s at the
    latest, the processes they leave are `sleep 30` or two loops of 1000 rounds of 20 ms, its stand-in for a tool that
    does not answer is `sleep 600`, its test file that hangs while imported gives up after 20 s, its slow reader starts
    after 1.5 s, and the reader that a signal must not wait for starts after 30 s).
  - This list is not complete. To find the others:
    `grep -rnE "setTimeout|SIGKILL|Date\.now|performance\.now|waitFor|poll|sleep|timeout" packages/*/test scripts/test`,
    then read each hit.
