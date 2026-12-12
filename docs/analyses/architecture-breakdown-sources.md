# Sources on the architecture and breakdown stages

- Data as of `origin/main` commit `f8cc749` (2026-12-12), verified with `git rev-parse --short origin/main`. Every `file:line` below was read at that commit; quotes are verbatim, at most 25 words.
- Sources read: `docs/design/*.md` (01-pipeline.md and 02-agents.md first), `docs/decisions/*.md`, and the lot 2.8 and 2.9 rows of `docs/bootstrap/03-waves.md` (the task's three source groups).
- Purpose: lots 2.8 and 2.9 will build the architecture stage (architect agent, ADR proposals, the architecture gate) and the breakdown stage (requests split into stories with dependencies and predicted files, the breakdown gate) ([03-waves.md](../bootstrap/03-waves.md) lines 84-85). This document collects what the sources already fix about both stages. No design, no recommendation. The design-dossier rows of T-15 are not repeated here: see [design-dossier-sources.md](design-dossier-sources.md) (which covers, among others, 02-agents.md:83 and :91 and ADR-0007:7).

## The table

| Source file:line | Quoted statement | Topic |
|---|---|---|
| [01-pipeline.md:3](../design/01-pipeline.md) | "Eight stages (the initial seven, with architecture split from code — ADR-0007)." | architecture, other |
| [01-pipeline.md:13](../design/01-pipeline.md) | "Breakdown \| Request \| Planner \| Epics, user stories, stories, dependency graph, parallel groups \| Gate" | breakdown, agent, gate |
| [01-pipeline.md:14](../design/01-pipeline.md) | "Architecture \| Epic \| Architect \| Technical plan: modules, interfaces, data changes, predicted files per story \| Gate" | architecture, agent, gate |
| [01-pipeline.md:37](../design/01-pipeline.md) | "each story sized for one component (ADR-0035) and one build. Dependencies form a graph; independent stories form parallel groups." | breakdown |
| [01-pipeline.md:40](../design/01-pipeline.md) | "Per Epic: modules touched, interfaces and contracts (API shapes, events, schemas), data migrations, predicted files per story (feeds the scheduler, ADR-0024), technical risks" | architecture |
| [01-pipeline.md:40](../design/01-pipeline.md) | "May refine the breakdown (split, reorder, add a technical story) without changing its business intent." | breakdown, architecture |
| [01-pipeline.md:43](../design/01-pipeline.md) | "interfaces from the architecture plan, test plan (which AC at which level, within the budget, ADR-0012), applicable rule IDs" | other (specs consumes the plan) |
| [02-agents.md:14](../design/02-agents.md) | "`frontier` \| Hard judgment, design, architecture, review" | agent (tier) |
| [02-agents.md:80](../design/02-agents.md) | "Mission: Epics → user stories → stories; dependency graph; parallel groups." | breakdown, agent |
| [02-agents.md:81](../design/02-agents.md) | "Input contract: validated design dossier." | gate, breakdown |
| [02-agents.md:82](../design/02-agents.md) | "Outputs: breakdown file with story IDs, components, dependencies." | breakdown |
| [02-agents.md:88](../design/02-agents.md) | "Stage: design (structural choices for a new application) and architecture." | agent, human role |
| [02-agents.md:89](../design/02-agents.md) | "Mission: technical plan per Epic: modules, interfaces, data changes, migrations, predicted files per story, risks." | architecture, agent |
| [02-agents.md:90](../design/02-agents.md) | "Knowledge: architecture docs, infrastructure description, architecture rules, impact report." | architecture |
| [02-agents.md:92](../design/02-agents.md) | "Outputs: technical plan; architecture ADRs for the project when a structural choice is made." | architecture |
| [02-agents.md:93](../design/02-agents.md) | "Done when: every story has interfaces and predicted files; every choice cites its rule or ADR." | gate, architecture |
| [02-agents.md:95](../design/02-agents.md) | "Human: only during design, for structural choices of a new application." | human role, architecture |
| [03-gates-questions.md:16](../design/03-gates-questions.md) | "Breakdown → Architecture \| Every need mapped to stories and back; dependency graph acyclic" | gate, breakdown |
| [03-gates-questions.md:17](../design/03-gates-questions.md) | "Architecture → Specs \| Interfaces and predicted files for every story; every choice cites a rule or ADR" | gate, architecture |
| [00-vision-glossary.md:28](../design/00-vision-glossary.md) | "Breakdown levels. A **story** is the executable unit, sized for one build on one component." | breakdown |
| [13-data-model.md:20](../design/13-data-model.md) | "WorkItem (id, request_id, kind epic\|user_story\|story, parent_id, component_id, status, stage, predicted_files, dependencies[])" | breakdown |
| [06-measurement.md:33](../design/06-measurement.md) | "runs are compared within the same request type, stage, component stack and size bucket (predicted files, AC count)" | other (predicted files measured) |
| [ADR-0007:8](../decisions/ADR-0007-pipeline-order.md) | "Architect after the functional breakdown, before specs: sets modules, contracts and technical dependencies; specs include their plan." | architecture, order |
| [ADR-0007:9](../decisions/ADR-0007-pipeline-order.md) | "New application: structural choices (stack, hosting, recurring costs) are proposed by the architect **during design** and validated by the human." | architecture, human role |
| [ADR-0007:14](../decisions/ADR-0007-pipeline-order.md) | "The breakdown stays driven by business value; the architect may refine it (dependencies, parallelism) without rewriting it." | breakdown, architecture |
| [ADR-0007:15](../decisions/ADR-0007-pipeline-order.md) | "The specs input contract includes the architecture plan validated by the gate (ADR-0001)." | gate, architecture |
| [ADR-0035:7](../decisions/ADR-0035-monorepo-then-multi-repo.md) | "MVP: one project = one repository, split into **declared components** (subfolders, each with its own stack profile, tests and deployment)." | breakdown |
| [ADR-0035:11](../decisions/ADR-0035-monorepo-then-multi-repo.md) | "Impact analysis and parallelism (ADR-0024) reason per component." | other |
| [03-waves.md:84](../bootstrap/03-waves.md) | "The architecture stage (architect agent, ADR proposals, the architecture gate)" | architecture (lot 2.8 plan) |
| [03-waves.md:85](../bootstrap/03-waves.md) | "The breakdown stage (requests split into stories with dependencies and predicted files, the breakdown gate)" | breakdown (lot 2.9 plan) |

## Contradictions and gaps between sources

1. **`predicted_files`: breakdown or architecture?** The lot 2.9 row attributes them to the breakdown stage ([03-waves.md:85](../bootstrap/03-waves.md): "requests split into stories with dependencies and predicted files"), but the pipeline table ([01-pipeline.md:14](../design/01-pipeline.md)), the Architecture details ([01-pipeline.md:40](../design/01-pipeline.md)) and the Architect's mission ([02-agents.md:89](../design/02-agents.md)) all put "predicted files per story" in the architecture stage — after the breakdown — and the Planner's outputs ([02-agents.md:82](../design/02-agents.md)) list story IDs, components and dependencies, not predicted files. The two attributions contradict; lots 2.8 and 2.9 must decide which stage fills the field.
2. **The breakdown file is not fixed.** [02-agents.md:82](../design/02-agents.md) says "breakdown file with story IDs, components, dependencies", but no source in scope names its format or its location (the same kind of gap as the dossier's files in [design-dossier-sources.md](design-dossier-sources.md), gap 3).
3. **The architecture gate's checklist is not fixed.** Lot 2.8 names "the architecture gate" ([03-waves.md:84](../bootstrap/03-waves.md)); [03-gates-questions.md:17](../design/03-gates-questions.md) fixes its input contract, but no source in scope names the architecture gate's checklist file or its semantic items (the design-dossier-sources.md gap 5 notes the same absence for the design stage).
4. **The architect's ADRs have no fixed place.** [02-agents.md:92](../design/02-agents.md) says the Architect outputs "architecture ADRs for the project when a structural choice is made", but no source in scope says where those ADRs are written (the project's `docs/decisions/`?) or in what format.
5. **Who validates: consistent.** The human validates structural choices during design only ([ADR-0007:9](../decisions/ADR-0007-pipeline-order.md), [02-agents.md:95](../design/02-agents.md)); the architecture stage itself is validated by its gate, not by the human ([01-pipeline.md:14](../design/01-pipeline.md) gate column "Gate", [03-gates-questions.md:17](../design/03-gates-questions.md)). The breakdown stage likewise ends at "Gate" ([01-pipeline.md:13](../design/01-pipeline.md), [03-gates-questions.md:16](../design/03-gates-questions.md)). No contradiction.

## Appendix — commands

Run in the worktree at `origin/main` `f8cc749` (read-only; every line number above comes from these reads):

```bash
git rev-parse --short origin/main                     # f8cc749
sed -n '10,19p;36,43p' docs/design/01-pipeline.md     # the stage table and the Breakdown/Architecture/Specs details
sed -n '78,95p' docs/design/02-agents.md              # Planner and Architect
sed -n '12,20p' docs/design/03-gates-questions.md     # the input contracts per stage
cat docs/decisions/ADR-0007-pipeline-order.md docs/decisions/ADR-0035-monorepo-then-multi-repo.md
sed -n '84,85p' docs/bootstrap/03-waves.md            # the lot 2.8 and 2.9 rows
```
