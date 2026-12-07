# ADR-0057 — Engine switch agent by agent, after an A/B replay

- Status: Accepted
- Date: 2026-12-07
- Amends: ADR-0005

## Decision
The in-house Runner replaces headless Claude Code **one agent at a time**. For each agent, the same 10 stories are replayed with both engines; the switch happens when the Runner's gate pass rate is at least equal and its cost at most 1.2× Claude Code's. Results are recorded as a comparability group (ADR-0047).

## Consequences
- Both engines coexist during W3–W5 behind the Runner interface; playbooks stay engine-independent.
- An agent that fails the A/B keeps Claude Code and is retried after a change to its playbook or model.
