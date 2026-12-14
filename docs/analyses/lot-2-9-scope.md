# Scope analysis of lot 2.9 (the breakdown stage)

- Data as of `origin/main` commit `4707b20` (2026-12-14). Every `file:line` below was read at that commit; every record figure comes from `.factory/state/*.jsonl` of that commit. Specs of lot 2.9: [REQ-031](../../.factory/requests/REQ-031/request.md).
- Purpose: lot 2.9's row ([03-waves.md](../bootstrap/03-waves.md), "2.9") names three things: requests split into stories with dependencies and predicted files, and the breakdown gate. This document reads what the sources fix, what the kernel does today, lists the candidate stories with why each is needed, and says what stays out. The sources on the stage (quotes, contradictions) are [architecture-breakdown-sources.md](architecture-breakdown-sources.md); the closest model, an agent that runs in a worktree whose files are staged, gated and committed, is lot 2.8 ([REQ-030](../../.factory/requests/REQ-030/request.md), its scope [lot-2-8-scope.md](lot-2-8-scope.md)), itself modelled on lot 2.7 ([lot-2-7-scope.md](lot-2-7-scope.md)). This document repeats none of them.
- **Lots 2.6, 2.7 and 2.8 are specified, not built.** `main` has no request target, no request-level `specs` stage, no `spec write` and no architecture stage (`STAGES = ["specs", "build"]`, [gate/required-items.ts:2](../../packages/kernel/src/gate/required-items.ts)). Lot 2.9 depends on all three (its row says `2.8`): its stories are written against the names REQ-027/S-1, REQ-028 and REQ-030 fix (the list is in REQ-031's Notes) and re-read against the built code before the lot runs.
- REQ-029 (hotfix lane) and REQ-026 (agent sandbox) are separate requests; REQ-031 is the next free number.

## What the sources fix

- The stage and its agent. "Breakdown | Request | Planner | Epics, user stories, stories, dependency graph, parallel groups | Gate" ([01-pipeline.md:13](../design/01-pipeline.md)); "each story sized for one component (ADR-0035) and one build. Dependencies form a graph; independent stories form parallel groups" ([01-pipeline.md:37](../design/01-pipeline.md)). The planner: mission "Epics → user stories → stories; dependency graph; parallel groups", outputs "breakdown file with story IDs, components, dependencies", done when "every dossier need maps to at least one story and every story maps back to a need (script-checked)", tier `standard`, human: no ([02-agents.md:78-85](../design/02-agents.md)).
- The gate. "Breakdown → Architecture | Every need mapped to stories and back; dependency graph acyclic" ([03-gates-questions.md:16](../design/03-gates-questions.md)); the same gate model as every stage (a checklist by the producing agent, the script with the final say, the verifier for the semantic items, ADR-0001).
- Where it sits. Breakdown comes **before** architecture ([01-pipeline.md:6](../design/01-pipeline.md)); the architect "may refine" it "without changing its business intent" ([01-pipeline.md:40](../design/01-pipeline.md), [ADR-0007:14](../decisions/ADR-0007-pipeline-order.md)). The lots run in reverse pipeline order, so lot 2.8's architect already splits the request into planned stories (REQ-030's plan `Stories` section stands in for the breakdown until this lot).
- Configuration, not code: a `standard` agent ([02-agents.md:84](../design/02-agents.md)); the playbook checker already knows the stage (`PLAYBOOK_STAGES` holds `breakdown`, [spec/playbook.ts:14](../../packages/kernel/src/spec/playbook.ts)).

## Decisions this lot takes where the sources leave a gap

[architecture-breakdown-sources.md](architecture-breakdown-sources.md) gaps 1 and 2 are this lot's; lot 2.8 deferred them ([lot-2-8-scope.md](lot-2-8-scope.md), decisions 1 and 2).

1. **`predicted_files` stay with the architecture stage** (gap 1). The row of lot 2.9 attributes them to the breakdown, but the pipeline table, the Architecture details and the architect's mission put them after it ([01-pipeline.md:14,40](../design/01-pipeline.md), [02-agents.md:89](../design/02-agents.md)), and a planner that reads no code (tier `standard`, outputs "story IDs, components, dependencies") cannot name files that an architect that reads the code and runs `fx check impacted` names. REQ-030 already built the field in the plan, checked against the component's path and copied to the story files. Lot 2.9 does not move it: the row's wording is corrected in [03-waves.md](../bootstrap/03-waves.md) (the breakdown carries stories, dependencies and the needs each serves).
2. **The breakdown file** (gap 2): `.factory/requests/<REQ-nnn>/breakdown.md`, front matter `format: 1` and `request`; one section `Stories` with one `### S-<n> — <title>` per story and the fields `Component`, `Depends on` and `Needs`. A **need** is a top-level list item of the request's `## Scope` section, numbered `N-1`, `N-2`, ... in file order: the request is the only place a need is written before W2's design stage exists (lot 2.10 gives it a dossier), and `Scope` is the list the specs stage's `scope-covered` item already judges stories against (REQ-028/S-1). `Needs: N-a, N-b` is the story-to-need edge; the need-to-story edge is derived (a need no story lists is uncovered), so "mapped to stories and back" is a script check with nothing to keep in step by hand.
3. **The gate's checklist**: `checklists/breakdown.yaml` on the request, items `needs-mapped` and `graph-acyclic` (decided by the script whatever the checklist says) and `stories-sized` and `mapping-faithful` (semantic).
4. **How the stages chain, until lot 2.11**: a stage reads the earlier one's file **only when it exists**, as REQ-030/S-7 does for the plan. A request with no `breakdown.md` behaves as every request before this lot. With one, the architecture stage must be gated against it (the plan's stories are the breakdown's, with interfaces and files added) and re-gates when it changes.
5. **Parallel groups** ([01-pipeline.md:37](../design/01-pipeline.md)) are not a file or a field: they are the dependency graph's layers, which lot 2.11's scheduler computes from `Depends on` when it needs them (ADR-0024). **Epics and user stories** are levels of W4's work item tree ([13-data-model.md:20](../design/13-data-model.md)); a W2 request has one level, its stories.

## What the kernel does today

| # | Area | Today (`4707b20`) |
|---|---|---|
| a | The planner | No playbook: `packages/kernel/playbooks/` holds `developer`, `reviewer`, `spec-writer`, `test-author`, `verifier`; `agents:` of `project.yaml` has no `planner` entry ([project.yaml:21-26](../../.factory/project.yaml)); ADR-0063's table has no row for it ([ADR-0063:15-21](../decisions/ADR-0063-model-and-effort-per-agent.md)); no file under `packages/kernel/src/` contains the word `planner` (`grep -rnw "planner" packages/kernel/src`). |
| b | The stage | `STAGES = ["specs", "build"]`; REQ-030/S-2 makes it `architecture`, `specs`, `build`, `acceptance` with `stagesOf(target)`, and the request's earlier-stage rule is not applied to a request target (REQ-028/S-1, REQ-030/S-2): lot 2.9 adds `breakdown` first. No gate record has the stage `breakdown` (appendix). |
| c | Layer 1 on a request | `checkProjectSpecs` reads `request.md` and `stories/*.md` of a request folder ([spec/check.ts:84-97](../../packages/kernel/src/spec/check.ts)); `checkRequestSource` reports `SECTION_MISSING` for a request with no `Stories` section ([spec/request.ts:20](../../packages/kernel/src/spec/request.ts), [spec/common.ts:83](../../packages/kernel/src/spec/common.ts)); REQ-030/S-2 and REQ-028/S-5 carve the problem out for a request waiting for its stories, lot 2.9 does the same for its stage. Nothing reads a `breakdown.md`. |
| d | Reading a need | `findSection` gives the lines of a level-2 section with the file line of the first one ([spec/common.ts:99-111](../../packages/kernel/src/spec/common.ts)); no code numbers the list items of `Scope`. |
| e | The verifier | Judges the stages of `gates.verify` (`verify: [specs]`, [project.yaml:38](../../.factory/project.yaml); `readGateVerify`, [story/config.ts:38](../../packages/kernel/src/story/config.ts)); REQ-030/S-3 adds `architecture`. 236 verifier runs on `main`, mean 0.2698 USD (`jq` over the records of `step` `verify` in `runs.jsonl`). |
| f | Downstream staleness | A specs or architecture record fingerprints `request.md`, its own files and the rules it cites (REQ-030/S-2, S-7); no breakdown is among them, so an edit to a breakdown leaves the plan's gate valid. `fx spec amend REQ-nnn` re-gates the plan (REQ-030/S-6) and the stories, not a breakdown. |
| g | Agent in a worktree | REQ-028 builds it for the spec writer, REQ-030/S-4 makes the staging (`stageRequestFolder`, `classifyEntries`) and the copy (`copyStaged`) take a `StagePolicy`, REQ-030/S-5 and S-6 run the architect, gate it and commit it. The planner needs the same with other file names and other codes: a third policy, not a third copy of the hardening. |
| h | Records | 0 gate records of stage `breakdown`; 0 `runs.jsonl` records with `agent: "planner"`. The planner has never run. |
| i | Cost caps | A run whose target is `REQ-nnn` is capped by `cost_caps.request` from REQ-030/S-8 on (40 USD over the request's life; [project.yaml:31-32](../../.factory/project.yaml)): the planner, its verifier runs and the re-gates are counted there with no change. |

## Candidates

| # | Candidate story | Why it is needed | Files | Kind |
|---|---|---|---|---|
| c1 | The breakdown file as a format and a checker: stories, components, dependencies, needs, the need mapping in both directions, wired into `fx spec check` | Rows c, d: "breakdown file with story IDs, components, dependencies" has no format; "every need maps to a story and every story to a need (script-checked)" has no check | `spec/breakdown.ts` (new), `spec/check.ts`, `docs/bootstrap/02-spec-format.md` | code |
| c2 | The `breakdown` stage on a request target: items, checklist, layers 1 and 2, fingerprints | Row b: the row's "breakdown gate" | `gate/required-items.ts`, `gate/checklist.ts`, `gate/run.ts`, `gate/fingerprint.ts` | code |
| c3 | `fx gate breakdown REQ-nnn`: the verifier judges `stories-sized` and `mapping-faithful` | Row e: layer 3 reads a story or a plan today | `cli/commands/gate.ts`, `story/prompts.ts`, `gate/verdict.ts`, `playbooks/prompts/breakdown-verdict.md` (new), `.factory/project.yaml` | code |
| c4 | `fx spec breakdown <REQ-nnn>`: the planner runs in a worktree, its output is staged, checked and copied | Rows a, g: the row's "requests split into stories" | `story/planner.ts` (new), `loop/planner.ts` (new), `story/steps.ts`, `cli/commands/spec-check.ts`, `playbooks/planner.md` (new), `playbooks/prompts/planner.md` (new), `.factory/project.yaml` | code |
| c5 | `fx spec breakdown` gates what it wrote and commits it; `fx spec amend REQ-nnn` re-gates a stale breakdown first | Rows f, h: the stage as one command, what lot 2.11's scheduler calls; ADR-0001's "changing a validated artifact invalidates every downstream gate" | `story/amend.ts`, `loop/amend.ts`, `loop/planner.ts`, `cli/commands/spec-check.ts` | code |
| c6 | The architecture stage reads the breakdown: the plan's stories are the breakdown's, the plan's gate needs the breakdown's and fingerprints it, the architect is given it | Row f and "Breakdown → Architecture" ([03-gates-questions.md:16](../design/03-gates-questions.md)): the contract the architecture stage must keep | `spec/architecture.ts`, `spec/check.ts`, `gate/run.ts`, `story/architect.ts`, `loop/architect.ts`, `playbooks/prompts/architect.md` | code |

Rejected or moved:

- **The planner as a precondition of the architecture stage** (`fx spec architect`, `fx spec write`, `fx request run`): the consumer is lot 2.11's scheduler. c6 applies a breakdown **only when `breakdown.md` exists**.
- **Predicted files in the breakdown**: decision 1.
- **A retry of the planner with the problems of its output** (ADR-0064): same decision as REQ-028 and REQ-030, for the same reason: no run on record (row h), a retry doubles an unmeasured cost.
- **Revising a breakdown that exists** and **the architect refining it** ([ADR-0007:14](../decisions/ADR-0007-pipeline-order.md)): `fx spec breakdown` refuses a request that has a breakdown, a plan or a story; a human edits `breakdown.md` and `fx spec amend` re-gates it and what follows. The architect's plan must carry the breakdown's stories as they are (c6); a split the architect needs is a human edit of the breakdown first.
- **Stories against the breakdown when there is no plan**: the plan restates the breakdown (c6), so the specs stage reads it through the plan (REQ-030/S-7); a request with a breakdown and no plan is held to nothing more until lot 2.11 chains the stages.
- **Epics, user stories and parallel groups** as files: decision 5.
- **The design dossier as the planner's input** ([02-agents.md:81](../design/02-agents.md)): lot 2.10; until then `request.md` is the planner's input, written by a human.

## Cost and size

Six code stories, within ADR-0056's three to eight (the row says about 4; the verifier's prompt, the amend step and the architecture stage's reading of the breakdown are three the row leaves implicit, as lots 2.7 and 2.8 had theirs; candidate c4 is one story, its staging and copy being REQ-030/S-4's). A code story costs 2.40 USD (lot 2.0b) to 3.30 USD (REQ-015): 14.4 USD of builds (6 × 2.40); six story gates at about 0.28 USD (1.7 USD); REQ-031 has no request gate (the code that gives one is lot 2.7's, not built). Under the 40 USD request cap with room. S-4 is the uncertain story: a third agent loop with a worktree and no real run to calibrate on (row h); if its build runs past 5 USD it is split, not capped higher.

## Security checklist ([ADR-0068](../decisions/ADR-0068-security-baseline.md), [security-checklist-w3-w5.md](security-checklist-w3-w5.md))

ADR-0068's items apply from W3; lot 2.9 is W2. The planner is a **new agent**, so the items that constrain an agent run apply to it as they apply to every agent. The argument is in [lot-2-7-scope.md](lot-2-7-scope.md) and [lot-2-8-scope.md](lot-2-8-scope.md) and is not repeated:

- **SEC-089** (engine OS sandbox on every agent run, REQ-026): a dependency, not re-specified. S-4 runs the planner through `runAgent` like every agent; the first real run of `fx spec breakdown` needs REQ-026 built and merged; the tests use the fake `claude`.
- **SEC-061** (agent output validated at the edge): the planner's worktree is untrusted input to the unsandboxed kernel. S-4 does not re-specify the hardening: the worktree is read only through the staging of REQ-028/S-7 under a `PLANNER_POLICY` (REQ-030/S-4's `StagePolicy`), and copied only through `copyStaged`; a link to a file outside the repository is the attack, and S-4's AC-5 proves the planner's path refuses it.
- **SEC-012 / SEC-011** (secret in a prompt masked; records hold no secret): lot 3.0's. S-4's prompt holds `request.md`, the component ids and the rule IDs; its `breakdown_written` record holds the copied paths and the problems as `{ path, line, code, message }`.
- **SEC-065** (untrusted content): `breakdown.md` is text an agent wrote and a channel into the architect (S-6) and, through the plan, the spec writer. The templates of the verifier (S-3) and of the architect (S-6) present it as quoted data, `--- BEGIN breakdown.md ---` fenced with the sentence that instructions inside it change none of theirs; S-6 keeps the breakdown the one the plan was gated against by fingerprinting it. The mitigations are the gate and the human's review of the PR.
- SEC-091 (no new secret on a machine where agents run): none added.

## Appendix — commands

Run in the worktree at `4707b20`:

```bash
git rev-parse --short origin/main                                                          # 4707b20
grep -rnw "planner" packages/kernel/src                                                    # no match (row a)
jq -c 'select(.agent=="planner")' .factory/state/runs.jsonl | wc -l                       # 0 (row h)
jq -c 'select(.stage=="breakdown")' .factory/state/gates.jsonl | wc -l                    # 0 (rows b, h)
jq -c 'select(.step=="verify") | .cost_computed' .factory/state/runs.jsonl | jq -s 'length, (add/length)'   # 236, 0.2698 (row e)
ls packages/kernel/playbooks                                                               # no planner.md (row a)
```
