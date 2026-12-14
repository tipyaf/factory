# Sources on the scheduler

- Data as of `origin/main` commit `f8cc749` (2026-12-12), verified with `git rev-parse --short origin/main`. Every `file:line` below was read at that commit; quotes are verbatim, at most 25 words.
- Sources read: `docs/design/*.md` (`05-execution.md` first), `docs/decisions/*.md`, and the lot 2.11 row of `docs/bootstrap/03-waves.md` (the task's three source groups).
- Purpose: lot 2.11 will build the file-based scheduler ([03-waves.md](../bootstrap/03-waves.md) line 87). This document collects what the sources already fix about scheduling requests or stories, parallelism, worktrees, priorities, caps and budgets, pauses on usage limits, and who starts what. No design, no recommendation. The story loop itself is mapped in story-loop-map.md (removed in lean mode, see git history); this document does not repeat it.

## The table

| Source file:line | Quoted statement | Topic |
|---|---|---|
| [05-execution.md:8](../design/05-execution.md) | "A request is eligible when its design gate passed." | order |
| [05-execution.md:11](../design/05-execution.md) | "Backlog ordered by explicit **human rank** (ADR-0023)." | human role |
| [05-execution.md:14](../design/05-execution.md) | "Scheduler (deterministic script)" | other (who starts what) |
| [05-execution.md:15](../design/05-execution.md) | "Each tick, for every ready unit of work:" | other (who starts what) |
| [05-execution.md:16](../design/05-execution.md) | "Skip if a dependency is not delivered, or its predicted files overlap a running request (ADR-0024)." | parallelism, order |
| [05-execution.md:17](../design/05-execution.md) | "Respect the human rank; record and display every deviation and its reason." | human role, order |
| [05-execution.md:18](../design/05-execution.md) | "Respect the parallelism ceiling: max concurrent runs per machine, per provider quota (remaining quota read before starting), per project." | parallelism, limits |
| [05-execution.md:19](../design/05-execution.md) | "Start the next stage in a fresh isolated run." | isolation |
| [05-execution.md:21](../design/05-execution.md) | "one merge at a time per repository; after each merge, in-flight integration branches rebase and rerun their full suite before their own merge" | parallelism (merge queue) |
| [05-execution.md:24](../design/05-execution.md) | "the factory proposes the composition from the ready backlog, a user validates or reorders, the factory chains it" | human role |
| [05-execution.md:31](../design/05-execution.md) | "Test failure in build \| Dev loop continues (no budget), stuck detection applies" | budget |
| [05-execution.md:35](../design/05-execution.md) | "A failed request never stops the sprint: what depends on it is marked blocked, the rest continues." | order |
| [05-execution.md:38](../design/05-execution.md) | "reorder, pause, resume, cancel a request or a sprint; **emergency stop** (all runs halted, state saved, resumable)" | human role |
| [05-execution.md:41](../design/05-execution.md) | "On restart, the scheduler rebuilds its state from the database and git: each story resumes at the step its commits and gate records show." | other (crash recovery) |
| [01-pipeline.md:40](../design/01-pipeline.md) | "predicted files per story (feeds the scheduler, ADR-0024)" | parallelism (prediction) |
| [01-pipeline.md:62](../design/01-pipeline.md) | "a crashed factory restarts each in-flight story at the step its commits and records show, never from an agent's memory" | other (resumption) |
| [02-agents.md:4](../design/02-agents.md) | "The scheduler, CI/release, deployment, measurement, alert detection, compliance checks and gate scripts are not agents." | other (who starts what) |
| [02-agents.md:6](../design/02-agents.md) | "Every run starts in a **fresh, isolated context** (worktree + container, ADR-0008)" | isolation |
| [02-agents.md:8](../design/02-agents.md) | "Consumption benchmarks (tokens, time) … used for alerts only, never as limits." | budget, limits |
| [02-agents.md:123](../design/02-agents.md) | "write production code in its worktree; run story tests and diff-scoped checks; never the full suite." | isolation |
| [02-agents.md:126](../design/02-agents.md) | "the run is flagged **stuck** when the same failing test set persists over N iterations without diff progress" | budget (stuck detection) |
| [12-configuration.md:43](../design/12-configuration.md) | "budget: { max_tests_per_ac: 3, test_lines_per_code_line: 1.5, max_test_lines: 40 } # ADR-0012" | budget |
| [13-data-model.md:19](../design/13-data-model.md) | "Request (id, …, rank, stage, sprint_id?, …)" | human role (rank field) |
| [13-data-model.md:20](../design/13-data-model.md) | "WorkItem (id, request_id, …, predicted_files, dependencies[])" | parallelism (prediction) |
| [13-data-model.md:27](../design/13-data-model.md) | "Sprint (id, project_id, goal, scope, starts_at?, ends_at?, status, report_ref)" | other (sprints) |
| [ADR-0008:8](../decisions/ADR-0008-self-hosted-docker-execution.md) | "Every agent execution runs **isolated: dedicated git worktree + container**." | isolation |
| [ADR-0008:14](../decisions/ADR-0008-self-hosted-docker-execution.md) | "Parallelism bounded by the machine and provider quotas; the scheduler accounts for both." | parallelism, limits |
| [ADR-0012:13](../decisions/ADR-0012-essential-tests-budget.md) | "Budget configurable per project: max tests per AC, test lines per code line, max test length. A script checks it" | budget |
| [ADR-0016:18](../decisions/ADR-0016-pr-and-full-suite-per-request.md) | "Merge order between parallel requests is handled by the scheduler (ADR-0024)." | parallelism (merge queue) |
| [ADR-0021:7](../decisions/ADR-0021-continuous-flow-optional-sprints.md) | "Continuous flow by default (Kanban): every ready request is picked according to the human-set priority and dependencies." | order, human role |
| [ADR-0021:8](../decisions/ADR-0021-continuous-flow-optional-sprints.md) | "The factory **proposes** the composition from the ready backlog; the human validates or reorders; the factory then chains them without intervention." | human role |
| [ADR-0021:12](../decisions/ADR-0021-continuous-flow-optional-sprints.md) | "A request that is not ready does not block a sprint: it is skipped and flagged." | order |
| [ADR-0023:7](../decisions/ADR-0023-prioritization-human-rank.md) | "The human **orders the backlog** (explicit rank, drag and drop)." | human role |
| [ADR-0023:8](../decisions/ADR-0023-prioritization-human-rank.md) | "The scheduler follows that rank, except for an undelivered **dependency** or a **file conflict** (ADR-0024)." | order, human role |
| [ADR-0023:9](../decisions/ADR-0023-prioritization-human-rank.md) | "The factory **suggests** moving items up (risk, unblocking other requests); the human accepts or declines." | human role |
| [ADR-0024:7](../decisions/ADR-0024-parallelism-predict-and-serialize.md) | "Impact analysis predicts the modules and files each request touches." | parallelism (prediction) |
| [ADR-0024:8](../decisions/ADR-0024-parallelism-predict-and-serialize.md) | "Two requests that **overlap are chained**; the others run in parallel, up to an **adjustable ceiling** (machine capacity, provider quotas)." | parallelism, limits |
| [ADR-0024:9](../decisions/ADR-0024-parallelism-predict-and-serialize.md) | "Stories of the same request are parallelized according to the breakdown and architecture dependencies." | parallelism |
| [ADR-0024:10](../decisions/ADR-0024-parallelism-predict-and-serialize.md) | "after each merge, in-flight integration branches rebase and their full suite runs again before their own merge (ADR-0016)" | parallelism (merge queue) |
| [ADR-0024:11](../decisions/ADR-0024-parallelism-predict-and-serialize.md) | "An unpredicted overlap (conflict on rebase) stops the most recent request, which restarts after the other." | parallelism, order |
| [ADR-0025:20](../decisions/ADR-0025-roles-per-project.md) | "Production approval is the only possible human pause after design; disabled by default." | human role (pause) |
| [ADR-0026:15](../decisions/ADR-0026-provider-fallback.md) | "The scheduler accounts for remaining quotas when starting or deferring stories." | limits |
| [ADR-0028:16](../decisions/ADR-0028-alert-thresholds-from-history.md) | "An alert never stops work (no blocking budget)." | limits, budget |
| [ADR-0042:9](../decisions/ADR-0042-failure-and-retry-policy.md) | "Infrastructure (container, network, provider outage) \| Up to 3 retries with backoff, then fallback model (ADR-0026) or wait" | limits (retry policy) |
| [ADR-0066:13](../decisions/ADR-0066-configurable-cost-caps.md) | "Before every agent run the kernel compares what the story and its request have spent with the caps" | budget (cost caps) |
| [03-waves.md:87](../bootstrap/03-waves.md) | "The file-based scheduler: chains stages, serializes predicted overlaps (ADR-0024)" | other (lot 2.11 plan) |

## Contradictions and gaps between sources

1. **Pauses on usage limits are not fixed by any source.** No source in scope describes a run pausing and resuming on a provider usage limit. What is fixed is adjacent: cost caps set in `.factory/project.yaml`, checked before every agent run ([ADR-0066:13](../decisions/ADR-0066-configurable-cost-caps.md)); provider quota read before starting and accounted when starting or deferring ([05-execution.md:18](../design/05-execution.md), [ADR-0026:15](../decisions/ADR-0026-provider-fallback.md), [ADR-0008:14](../decisions/ADR-0008-self-hosted-docker-execution.md)); infrastructure outages retried "up to 3 … or wait" ([ADR-0042:9](../decisions/ADR-0042-failure-and-retry-policy.md)); human pause and emergency stop ([05-execution.md:38](../design/05-execution.md)). Lot 2.11 must decide what a usage-limit pause is; the sources do not.
2. **Where the scheduler's state lives.** Lot 2.11 names "the **file-based** scheduler" ([03-waves.md:87](../bootstrap/03-waves.md)); [05-execution.md:41](../design/05-execution.md) says the scheduler "rebuilds its state from the **database and git**"; [ADR-0009:7-8](../decisions/ADR-0009-state-git-and-database.md) splits knowledge (git files) from operational state (database). No source reconciles "file-based" with that split, nor names which files the scheduler reads or writes.
3. **The parallelism ceiling's values and location are not fixed.** [05-execution.md:18](../design/05-execution.md) and [ADR-0024:8](../decisions/ADR-0024-parallelism-predict-and-serialize.md) fix that ceilings exist ("adjustable ceiling", "max concurrent runs per machine, per provider quota, per project"), but no source names where they are configured or their values — unlike the cost caps, which [ADR-0066:11](../decisions/ADR-0066-configurable-cost-caps.md) fixes in `.factory/project.yaml`.
4. **Human role: consistent.** The human orders the backlog ([ADR-0023:7](../decisions/ADR-0023-prioritization-human-rank.md)); the scheduler deviates only for an undelivered dependency or a file conflict and shows every deviation with its reason ([ADR-0023:8](../decisions/ADR-0023-prioritization-human-rank.md), [05-execution.md:17](../design/05-execution.md)); sprint composition is proposed by the factory and validated or reordered by the human ([ADR-0021:8](../decisions/ADR-0021-continuous-flow-optional-sprints.md), [05-execution.md:24](../design/05-execution.md)); human control includes reorder, pause, resume, cancel and emergency stop ([05-execution.md:38](../design/05-execution.md)). No contradiction.

## Appendix — commands

Run in the worktree at `origin/main` `f8cc749` (read-only; every line number above comes from these reads):

```bash
git rev-parse --short origin/main                     # f8cc749
cat docs/design/05-execution.md                       # the scheduler, sprints, failure policy, human control, crash recovery
grep -rn -i "worktree\|isolat" docs/design docs/decisions
grep -rn -i "budget\|cost cap\|usage limit\|quota" docs/design docs/decisions
grep -rn -i "sprint" docs/design docs/decisions
sed -n '87p' docs/bootstrap/03-waves.md               # the lot 2.11 row
grep -n "" docs/decisions/ADR-0023-prioritization-human-rank.md docs/decisions/ADR-0024-parallelism-predict-and-serialize.md
```
