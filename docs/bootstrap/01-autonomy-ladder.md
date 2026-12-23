# 01 — Autonomy ladder

| Level | Engine | Chaining | Human | Reached by |
|---|---|---|---|---|
| **L0** | Claude Code, interactive | By hand | Validates every story | Start (W0) |
| **L1** | Kernel scripts + headless Claude Code | One story loop at a time | Validates every gate result | Kernel suite green, mutation ≥ 80 % on gate and spec-validation code |
| **L2** | Same | All stages of a request | Design, PR review | 10 consecutive stories with no human correction of a gate |
| **L3** | Factory core, Runner, UI | Scheduler, parallel requests | Design, PR review | 2 requests end to end with no human action outside design and PR review; Runner spike passed |
| **L4** | Same | Same, automatic merge | Design, contest | 20 merged PRs with no change requested |

## How it is measured
- Every run and gate record carries `level`.
- A human correction is an explicit **override** record (who, what, why). Counters read overrides; nothing is inferred from silence.
- `fx level check` (W1) computes the criteria from records and prints whether promotion is met. The wave review confirms it.

## Demotion
One level down, automatically, when either happens:
- a bug is found after merge that a gate should have caught (recorded on the bug request as `escaped_from: <gate>`);
- a gate is bypassed by hand.
The promotion counter for the lost level restarts at zero.

## Engine switch (ADR-0057)
From W3 the Runner and headless Claude Code coexist behind one interface. Per agent: replay the same 10 stories on both, switch when the gate pass rate is at least equal and cost at most 1.2×. Recorded as a comparability group (ADR-0047). The comparison waits for a second engine ([ADR-0057](../decisions/ADR-0057-runner-switch-per-agent.md), amendment).
