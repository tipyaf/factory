# 05 — Execution: backlog, scheduler, sprints

## Two modes
- **Prepare** (interactive): users run designs for several requests during the day.
- **Execute** (autonomous): the factory processes ready requests without them, at night if needed.

## Eligibility
A request is eligible when its design gate passed. Each later stage starts only when its own gate passes.

## Backlog and Kanban
- Backlog ordered by explicit **human rank** (ADR-0023).
- Kanban columns = pipeline stages; cards = requests, expandable into Epics, user stories and stories. Each card shows current stage, status (running, waiting, blocked, failed, done), open questions, cost so far.

## Scheduler (deterministic script)
Each tick, for every ready unit of work:
1. Skip if a dependency is not delivered, or its predicted files overlap a running request (ADR-0024).
2. Respect the human rank; record and display every deviation and its reason.
3. Respect the parallelism ceiling: max concurrent runs per machine, per provider quota (remaining quota read before starting), per project. A new build or acceptance also waits while the machine is loaded, short of memory, or settling after another start; one unit always goes on. A usage pause holds every start until it is over (REQ-086).
4. Start the next stage in a fresh isolated run.

**Merge queue**: one merge at a time per repository; after each merge, in-flight integration branches rebase and rerun their full suite before their own merge.

## Sprints (ADR-0021)
Continuous flow by default. Optional sprint = goal + scope + optional duration; the factory proposes the composition from the ready backlog, a user validates or reorders, the factory chains it. A non-ready request is skipped and flagged. End of sprint: automatic report (delivered, failed, blocked, costs, decisions made without the human), then the next sprint starts if its requests are ready.

## Failure and retry policy (ADR-0042)
| Failure | Policy |
|---|---|
| Infrastructure (container crash, network, provider outage) | Automatic retry with backoff, up to 3; then fallback model (ADR-0026) or wait |
| Agent output fails its gate | One retry in fresh context with the gate's refusal; then verifier diagnosis; then defect |
| Test failure in build | Dev loop continues (no budget), stuck detection applies |
| Full suite failure | Attributed to stories; one fix round each |
| Deployment smoke failure | Rollback + bug request (ADR-0032) |

A failed request never stops the sprint: what depends on it is marked blocked, the rest continues.

## Human control
At any time, according to role: reorder, pause, resume, cancel a request or a sprint; **emergency stop** (all runs halted, state saved, resumable). A "while you were away" summary lists what happened since the user's last visit.

## Crash recovery
On restart, the scheduler rebuilds its state from the database and git: each story resumes at the step its commits and gate records show. Locks held by dead runs expire.
