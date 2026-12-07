# ADR-0008 — Self-hosted docker compose, one isolated execution per task

- Status: Accepted
- Date: 2026-12-06

## Decision
- The factory ships as **docker compose**, first run on a workstation, then on a server or VM, with no artifact change.
- Every agent execution runs **isolated: dedicated git worktree + container**.
- No cloud dependency; local models possible on the same or a nearby machine.

## Consequences
- Unattended operation (nights, sprints) as soon as it runs on an always-on machine.
- Secrets injected into the container by the factory, never exposed to agent text (details in Phase 1).
- Parallelism bounded by the machine and provider quotas; the scheduler accounts for both.
