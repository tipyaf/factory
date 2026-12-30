---
format: 1
id: REQ-086
type: improvement
title: "The machine says how many requests run at once"
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
A factory exists to save a lot of time and to do things in parallel (user, 2026-12-30; UN-44). The user's decision of the same day: as many builds run side by side as the machine can take, a measure decides each new start, and `scheduler.max_parallel` is only a safety ceiling. Nothing in the kernel looks at the machine today. On 2026-12-29 two builds of 4 test workers each gave a load of 204 on 12 cores, and two proofs were lost to the 180 s limit of a test. A test that runs out of time also counts today as a test that fails, so the red gate can pass on a loaded machine alone.

## Scope
- Wide checks (a request check, a preflight) take turns on the machine
- A measure of the machine, and a usage pause, decide each new start and the number of test workers
- A test that ran out of time is not a failing test of the red gate

## Out of scope
- Turns for story loops, gates, reviews and agents' own test runs: they go side by side.
- The test workers of a runner other than Vitest, and any bound on memory.
- Reading the remaining quota of the provider before a start: a usage pause stands for it.
- A timed-out test of the green step.
- A change of a review rule or of the merge rule.

## Stories
- S-1 — Wide checks take turns on the machine
- S-2 — The machine says how many requests run
- S-3 — A test that ran out of time is not a failing test

## Notes
**Items this request cites**: SEC-023, SEC-061, SEC-089, SEC-093, SEC-150.

- SEC-089: two variables join the allow-list of the sandboxed commands, `FX_MACHINE` (S-1) and `VITEST_MAX_WORKERS` (S-2). Neither carries a secret. No other sandbox change.
- SEC-023 (every lot): no query and no change of the lint; the turn goes through the lock module of REQ-083.
- SEC-061 (every lot): each input added here is read through a check of its form: the record of the holder (S-1), the memory values of the system (S-2), the failure messages of a test report (S-3).
- SEC-150 (every lot): this list. No file upload (SEC-069) and no workflow change (SEC-115).
- SEC-093: the number of runs at once stays bounded, by `scheduler.max_parallel`, now 8 when the key is absent (S-2); lot 2.11 had set its first default to 1.

**Probe**: probe.md

**Threat model.** The turn and the measure protect one person's computer from that person's own kernel. They are not a defence against an agent: an agent run takes no turn, and one that set the marker would only skip a wait. Not covered: two users of one computer, a virtual machine beside its host, a network home folder.

**Order.** Built after REQ-083: S-1 uses its lock module, and S-2 is of use only when stages run side by side (its S-3). The preflight part of S-1 and S-2 comes after REQ-082, which changes the same script. S-3 depends on nothing.

**The ceiling of this repository** stays `max_parallel: 1` until H-2.

**Tests of earlier requests that turn red, on purpose** (S-2). `unit/story/schedule-inputs` (an absent key gives 1). `unit/story/schedule-plan`, REQ-033/S-8/AC-1 (REQ-009 starts beside a paused REQ-007; it now waits for the quota). `test/support/schedule-run.ts` writes `max_parallel: 1` when a test gives no ceiling, so the run tests keep their meaning. Another test that fails only because of the new default is given `max_parallel: 1` in its fixture, expectations unchanged.

**By hand in the pull request** (no story).
- **H-1, the measure, after REQ-083 and this request are merged.** Two small real requests are built twice from one base: one after the other (`max_parallel: 1`), then side by side (2). Written down for each: wall time per story and in all (step times of REQ-081, S-3), tests out of time, failures, cost, how long the two builds really ran at once, how long no start was made because `main` had moved, and the cost of merging the second pull request (conflict, sync, new request check). Done when the pull request holds the two tables.
- **H-2, the ceiling.** `max_parallel: 2` is written in `.factory/project.yaml` only if H-1 shows a gain; 3 by the same rule after a measure with three. If the cost of the second merge eats the gain, it stays 1 until lot 3.8.

- **H-3, the tests of macOS.** Each new integration test that needs macOS is listed in `scripts/macos-integration-tests.txt`. Done when `pnpm test:macos` runs them.

**Forecast.** 3 stories at 6.0 USD (`03-waves.md`, measured on W3): 18 USD. Gates: about 4 USD (HYPOTHESIS). Lot 3.22 in all: 42 USD and 10 USD of gates.
