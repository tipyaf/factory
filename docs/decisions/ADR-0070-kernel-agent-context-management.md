# ADR-0070 — Kernel agent context management

- Status: Accepted
- Date: 2026-12-14
- Builds on: ADR-0062, ADR-0063, ADR-0066, ADR-0069

## Context
ADR-0069 applies the context rule (compact at 35 to 45 %, hand off at 55 %, hard stop at 60 %, never lose work in flight) to the interactive Claude sessions that build the factory. The kernel also runs agents (test author, developer, reviewer, verifier), each one headless `claude -p` call (REQ-035). Measured on 523 raw outputs and 815 run records (2026-12-14): the engine's window for these runs is 1 000 000 tokens, the largest context ever reached is 104 102 tokens (10.4 %, p99 82 956), no output holds a compaction, and cache reads are 14.2 % of the cost against 49.3 % for cache writes. The kernel cannot make a headless run compact; a restart (a new run with a handoff in its prompt) pays a new cache write of the base.

## Decision
The kernel applies ADR-0069's rule to the agents it runs, specified in REQ-035, with these differences, each deliberate:
- **Working window.** Thresholds are percentages of a configured working window (`context.working_window`, default 150 000 tokens, 100 000 to 400 000), not of the engine's 1 000 000: a percentage of the real window would never fire.
- **Same bounds.** Watch (the compact band) 30 to 50 %, handoff 50 to 55 %, hard exactly 60 % (ADR-0069 allows a stop from 50 to 60 %; the kernel has one hard stop, fixed at 60), restarts per agent step 0 to 3 (ADR-0069's maximum number of compacts). Every value is forced inside the bounds after every read, in `project.yaml`, in a tuning record and in a configuration handed to the engine. No automatic change widens a bound; widening one is a reviewed commit.
- **Mode `measure` is the default during the rollout; `enforce` turns on only on evidence.** In `measure` the kernel records the context of every run, the bands it crossed and alerts (`hard_band`); it stops and restarts nothing. `fx context report` gives the evidence (peaks, bands, restart estimates); `fx context tune` recommends `enforce` when the estimated restarts pay (`enforce_recommended`), and a person turns it on in `project.yaml`. Tuning moves the `watch` band by 5 either way (a lower `watch` only records more) and may lower `enforce` to `measure` when restarts are too frequent; it never raises `measure` to `enforce`. It never touches the handoff and hard thresholds, which ADR-0069 does not tune either.
- **In `enforce`, the 60 % limit stops the run.** At a safe point (a tool result with no tool call waiting) a run in the handoff band or above is stopped and restarted from a kernel-built handoff while restarts remain. When they are used up, the handoff band lets the run go on with an alert, but the hard band stops it for good: the step fails with `CONTEXT_LIMIT_REACHED`, like a cost cap (ADR-0066), and a person decides. Nothing keeps running past 60 %. The safe point cannot cut a tool off, so a run goes on until the next one.
- **No compact.** A headless run is never compacted by the kernel. A compaction the engine reports is counted and shown only.
- **Records** are `steps.jsonl` lines (`context_restart`, `context_alert`, `context_tuned`) and a `context` field of `runs.jsonl` records, committed with the landing (ADR-0062). No new state file, no machine-local tuning file: the effective configuration is `project.yaml` plus the last tuning record.
- **Safe point and background commands.** A stop ends the agent's process group, background commands included; the handoff says so.

## Consequences
- The rule exists for the kernel's agents from lot 2.12 (REQ-035), after PR #110 (ADR-0069); until `enforce` is turned on it measures only.
- The pure parts (`measure/context*.ts`, `story/context-*.ts`) are engine-independent and serve the W3 Runner (ADR-0057); the stop and the restart loop are specific to the Claude Code engine.
- A stopped run's output tokens are a strong underestimate (the stream shows message-start values): its cost is a lower bound.
