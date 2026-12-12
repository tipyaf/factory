# Glossary consistency

- Data as of `origin/main` commit `a47e406` (2026-12-12), verified with `git rev-parse --short origin/main`. Every `file:line` below was read at that commit; quotes are verbatim, at most 25 words.
- Sources: the 23 terms of [00-vision-glossary.md](../design/00-vision-glossary.md) lines 26-44, every `.md` under `docs/**` (118 files) and every `.ts` under `packages/kernel/src/**` (95 files). Data only: no rewording proposal.
- **Method (counts)**: case-insensitive word-boundary matches of each term as written in the glossary (`\b<term>\b`, `i` flag); multi-word terms are matched as exact phrases (plural forms are not counted); the glossary file itself is included. Examples are the first three matches from three different files in scan order. Two caveats: hyphenated compounds count as containing the term (`request-target-map` contains `request`), and the terms that are also common English words (`Run`, `Rule`, `Stage`, `Gate`, `Request`, `Core`, `override`) count general usage too — read those counts as upper bounds.
- **Method (missing terms)**: candidates drawn from the design docs' section headings, the ADR titles and subjects, the kernel enum values (`StepName`, `DefectKind`) and frequent non-glossary nouns (the full candidate list is in the appendix); same counting; ranked by the docs+src total; the top 15 that the glossary does not define.

## Where each glossary term is used

| Term (glossary line) | docs | src | Examples (file:line) |
|---|---|---|---|
| Request (:26) | 453 | 121 | [docs/analyses/claude-cli-cache-ttl.md:32](claude-cli-cache-ttl.md), [docs/analyses/dependencies.md:20](dependencies.md), [packages/kernel/src/check/debt.ts:10](../../packages/kernel/src/check/debt.ts) |
| Design dossier (:27) | 22 | 0 | [docs/analyses/design-dossier-sources.md:1](design-dossier-sources.md), [docs/bootstrap/03-waves.md:59](../bootstrap/03-waves.md), [docs/design/00-vision-glossary.md:27](../design/00-vision-glossary.md) |
| Epic (:28) | 7 | 0 | [docs/decisions/ADR-0016-pr-and-full-suite-per-request.md:11](../decisions/ADR-0016-pr-and-full-suite-per-request.md), [docs/design/01-pipeline.md:14](../design/01-pipeline.md), [docs/design/00-vision-glossary.md:28](../design/00-vision-glossary.md) |
| User story (:28) | 1 | 0 | [docs/design/00-vision-glossary.md:28](../design/00-vision-glossary.md) (the plural "user stories" is not counted by the exact-phrase method; [docs/design/01-pipeline.md:37](../design/01-pipeline.md) uses it) |
| Story (:28) | 939 | 354 | [docs/analyses/claude-cli-cache-ttl.md:120](claude-cli-cache-ttl.md), [docs/analyses/design-dossier-sources.md:26](design-dossier-sources.md), [packages/kernel/src/check/coverage.ts:102](../../packages/kernel/src/check/coverage.ts) |
| AC (:29) | 335 | 67 | [docs/analyses/design-dossier-sources.md:41](design-dossier-sources.md), [docs/analyses/request-target-map.md:19](request-target-map.md), [packages/kernel/src/check/coverage.ts:20](../../packages/kernel/src/check/coverage.ts) |
| Stage (:30) | 188 | 105 | [docs/analyses/design-dossier-sources.md:5](design-dossier-sources.md), [docs/analyses/request-target-map.md:15](request-target-map.md), [packages/kernel/src/cli/commands/gate.ts:7](../../packages/kernel/src/cli/commands/gate.ts) |
| Gate (:31) | 583 | 101 | [docs/analyses/backend-language-ts-vs-python.md:5](backend-language-ts-vs-python.md), [docs/analyses/design-dossier-sources.md:5](design-dossier-sources.md), [packages/kernel/src/cli/commands/gate.ts:5](../../packages/kernel/src/cli/commands/gate.ts) |
| Input contract (:32) | 16 | 0 | [docs/analyses/design-dossier-sources.md:25](design-dossier-sources.md), [docs/decisions/ADR-0001-readiness-gate-three-layers.md:16](../decisions/ADR-0001-readiness-gate-three-layers.md), [docs/decisions/ADR-0007-pipeline-order.md:15](../decisions/ADR-0007-pipeline-order.md) |
| Defect (:33) | 112 | 72 | [docs/analyses/review-findings.md:36](review-findings.md), [docs/analyses/specs-stage-map.md:192](specs-stage-map.md), [packages/kernel/src/cli/commands/inbox.ts:52](../../packages/kernel/src/cli/commands/inbox.ts) |
| Dispute (:34) | 101 | 99 | [docs/analyses/request-target-map.md:20](request-target-map.md), [docs/analyses/review-findings.md:87](review-findings.md), [packages/kernel/src/loop/arbitrate.ts:9](../../packages/kernel/src/loop/arbitrate.ts) |
| Red (:35) | 222 | 88 | [docs/analyses/request-target-map.md:75](request-target-map.md), [docs/analyses/review-findings.md:38](review-findings.md), [packages/kernel/src/cli/commands/gate.ts:11](../../packages/kernel/src/cli/commands/gate.ts) |
| Green (:35) | 176 | 57 | [docs/analyses/design-dossier-sources.md:48](design-dossier-sources.md), [docs/analyses/request-target-map.md:77](request-target-map.md), [packages/kernel/src/cli/commands/story.ts:4](../../packages/kernel/src/cli/commands/story.ts) |
| Integration branch (:36) | 40 | 10 | [docs/analyses/request-target-map.md:156](request-target-map.md), [docs/analyses/run-costs.md:134](run-costs.md), [packages/kernel/src/loop/amend.ts:45](../../packages/kernel/src/loop/amend.ts) |
| Stack profile (:37) | 11 | 9 | [docs/analyses/review-findings.md:11](review-findings.md), [docs/decisions/ADR-0014-mutation-testing-per-request.md:11](../decisions/ADR-0014-mutation-testing-per-request.md), [packages/kernel/src/loop/story-tests.ts:37](../../packages/kernel/src/loop/story-tests.ts) |
| Rule (:38) | 118 | 71 | [docs/analyses/claude-cli-cache-ttl.md:113](claude-cli-cache-ttl.md), [docs/analyses/design-dossier-sources.md:24](design-dossier-sources.md), [packages/kernel/src/cli/commands/check.ts:74](../../packages/kernel/src/cli/commands/check.ts) |
| Runner (:39) | 55 | 10 | [docs/analyses/backend-language-ts-vs-python.md:5](backend-language-ts-vs-python.md), [docs/analyses/dependencies.md:18](dependencies.md), [packages/kernel/src/engine/engine.ts:33](../../packages/kernel/src/engine/engine.ts) |
| Run (:40) | 603 | 204 | [docs/analyses/backend-language-ts-vs-python.md:41](backend-language-ts-vs-python.md), [docs/analyses/claude-cli-cache-ttl.md:10](claude-cli-cache-ttl.md), [packages/kernel/src/cli/commands/check.ts:84](../../packages/kernel/src/cli/commands/check.ts) |
| Model tier (:41) | 3 | 0 | [docs/design/00-vision-glossary.md:41](../design/00-vision-glossary.md), [docs/design/02-agents.md:5](../design/02-agents.md), [docs/design/06-measurement.md:23](../design/06-measurement.md) |
| Core (:42) | 41 | 0 | [docs/analyses/backend-language-ts-vs-python.md:5](backend-language-ts-vs-python.md), [docs/analyses/dependencies.md:18](dependencies.md), [docs/design/12-configuration.md:3](../design/12-configuration.md) |
| override (:42) | 99 | 32 | [docs/analyses/request-target-map.md:98](request-target-map.md), [docs/analyses/review-findings.md:13](review-findings.md), [packages/kernel/src/cli/commands/gate.ts:6](../../packages/kernel/src/cli/commands/gate.ts) |
| Inbox (:43) | 46 | 5 | [docs/analyses/review-findings.md:94](review-findings.md), [docs/analyses/story-loop-map.md:96](story-loop-map.md), [packages/kernel/src/cli/commands/inbox.ts:55](../../packages/kernel/src/cli/commands/inbox.ts) |
| Maintainer (:44) | 16 | 0 | [docs/bootstrap/reviews/W1.md:224](../bootstrap/reviews/W1.md), [docs/decisions/ADR-0025-roles-per-project.md:10](../decisions/ADR-0025-roles-per-project.md), [docs/decisions/ADR-0029-progressive-continuous-improvement.md:9](../decisions/ADR-0029-progressive-continuous-improvement.md) |

Notes on two counts: "Design dossier" has 0 src matches — the concept is not in the kernel code yet (lot 2.10 builds the dossier files; [02-spec-format.md:16](../bootstrap/02-spec-format.md) lists `dossier/` "(from W2)"). "User story" has 1 match because the exact-phrase method does not count the plural "user stories" used in [01-pipeline.md:37](../design/01-pipeline.md) and the data model's `user_story` kind ([13-data-model.md:20](../design/13-data-model.md)).

## Synonyms and shared names

Two names for one concept:

1. **Request and lot.** [ADR-0066:11](../decisions/ADR-0066-configurable-cost-caps.md): "A request is a lot: one integration branch and one PR (ADR-0016)". The docs also say "lots" for the built requests ([03-waves.md:73-87](../bootstrap/03-waves.md)).
2. **Story, Epic, User story and WorkItem.** [13-data-model.md:20](../design/13-data-model.md): "WorkItem (id, request_id, kind epic|user_story|story, parent_id, component_id, status, stage, predicted_files, dependencies[])" — the data model's WorkItem kinds are the glossary's three breakdown levels; the same line says "stories are the executable unit", matching the glossary's definition.
3. **AC and AcceptanceCriterion.** [13-data-model.md:21](../design/13-data-model.md): "AcceptanceCriterion (id, story_id, spec_ref, source: need|mockup_state|rule)".
4. **Verifier, gate verifier and independent verifier.** The glossary's Gate definition says "independent verifier" ([00-vision-glossary.md:31](../design/00-vision-glossary.md)); [02-agents.md:135](../design/02-agents.md) names the agent "Gate verifier" ("Stage: every gate (ADR-0001), dispute arbitration (ADR-0011), stuck diagnosis"); the kernel and `project.yaml:25` call it the `verifier`. One concept, three names.

One word for two concepts (the glossary defines only the first sense):

5. **Runner.** Glossary sense: [00-vision-glossary.md:39](../design/00-vision-glossary.md) "The factory's single interface to run an agent on any model provider (ADR-0004)". The other sense — the test-runner commands of a stack profile ([node-ts.yaml:3-5](../../.factory/profiles/node-ts.yaml), `namedTestRunners` at [loop/story-tests.ts:37-49](../../packages/kernel/src/loop/story-tests.ts)) — is not a glossary term.
6. **Run.** Glossary sense: [00-vision-glossary.md:40](../design/00-vision-glossary.md) "One agent execution, with its measurement record". The other sense — any command execution ("pnpm vitest run", "full suite runs again" [ADR-0024:10](../decisions/ADR-0024-parallelism-predict-and-serialize.md), "red runs" in [run-costs.md](run-costs.md)) — is general usage the glossary does not define.
7. **Core.** Glossary sense: [00-vision-glossary.md:42](../design/00-vision-glossary.md) "Factory-shipped files vs project customizations (ADR-0034)" — see [ADR-0034:7](../decisions/ADR-0034-updates-core-and-overrides.md) "Files shipped by the factory form a **versioned core** that the project never modifies" and [12-configuration.md:3](../design/12-configuration.md) "factory defaults (core) → company → project → component → agent". The other sense — "the factory core" as the system — is used in [backend-language-ts-vs-python.md:5](backend-language-ts-vs-python.md): "the factory core (API, workers, scheduler, Runner, gate and measurement scripts)".
8. **override.** Glossary sense: [00-vision-glossary.md:42](../design/00-vision-glossary.md) (project customizations, [ADR-0034:8](../decisions/ADR-0034-updates-core-and-overrides.md) "Customizations (playbooks, rules, configuration) live in **override files**"). The dominant sense in docs and code — the gate override that passes a failed gate with a reason ([cli/commands/gate.ts](../../packages/kernel/src/cli/commands/gate.ts), `overrides.jsonl`, [specs-stage-map.md:106](specs-stage-map.md) "Today: 16 records, all at stage `build`") — is not a glossary term.

Consistent families (no collision found): Stage and the gate stages (the `specs`/`build` stages are among the eight pipeline steps, [01-pipeline.md:6](../design/01-pipeline.md)); Integration branch and the `fx/<request>/integration` branch name ([ADR-0067:26](../decisions/ADR-0067-kernel-hotfix-lane.md)); Red/Green and the red/green gates and steps ([01-pipeline.md:46-47](../design/01-pipeline.md)); Rule and the cited rule IDs ([04-knowledge-rules.md:39](../design/04-knowledge-rules.md)); Inbox and the "questions inbox" ([00-vision-glossary.md:6](../design/00-vision-glossary.md)); Dispute, arbitration and ruling ([ADR-0011](../decisions/ADR-0011-tdd-protected-tests.md), [02-agents.md:136](../design/02-agents.md)).

## Contradictions and divergences

Uses that contradict the glossary definition:

1. **Gate.** [00-vision-glossary.md:31](../design/00-vision-glossary.md): "The check between two stages: agent checklist + deterministic script + independent verifier (ADR-0001)." But [01-pipeline.md:16](../design/01-pipeline.md) describes the Build stage's check as "Story gate (scripts)" — scripts only — and the kernel runs gate layer 3 only for the stages listed in `gates.verify` ([project.yaml:38](../../.factory/project.yaml): `verify: [specs]`; [cli/commands/gate.ts:114](../../packages/kernel/src/cli/commands/gate.ts)). The build gate therefore has two layers, not the glossary's three.
2. **Model tier.** [00-vision-glossary.md:41](../design/00-vision-glossary.md): "Abstract model class (`frontier`, `standard`, `small`, `local`) mapped to concrete models per provider." But [02-agents.md:11-16](../design/02-agents.md) defines three tiers only — `frontier`, `standard`, `small` — and "local" appears solely as a mapping example ("Opus / large local model if quality allows", [02-agents.md:14](../design/02-agents.md)), not as a tier.

Divergences between the glossary and other sources:

3. **Defect.** [00-vision-glossary.md:33](../design/00-vision-glossary.md): "A named reason why a story stopped (contradiction, missing information, stuck loop…)." The example list matches [13-data-model.md:25](../design/13-data-model.md) ("kind contradiction|missing|stuck|test_defect|infra"), but the kernel enumerates ten different kinds at [steps.ts:7](../../packages/kernel/src/story/steps.ts) ("red_failed", "stuck", "test_tampering", "conflict", "dispute_limit", "ruling_failed", "review_failed", "review_red_failed", "infrastructure", "question") — only "stuck" is shared. The glossary's "…" leaves the enumeration open, so this is a doc-vs-code divergence, not a strict contradiction.
4. **Input contract.** [00-vision-glossary.md:32](../design/00-vision-glossary.md): "What an agent needs to start, expressed as a verifiable checklist." The agent sections of [02-agents.md](../design/02-agents.md) list artifacts under "Input contract:" without the checklist form (e.g. [:50](../design/02-agents.md) "Input contract: classified request, impact report (if any), applicable domain rules"); [ADR-0001:16](../decisions/ADR-0001-readiness-gate-three-layers.md) "Every agent must publish its input contract as a verifiable checklist" follows the glossary. A usage divergence (artifact list vs checklist expression).
5. **Core, override, Runner, Run.** The shared-name collisions listed above: the glossary defines one sense of each word while docs and code use the other sense dominantly (the counts in the table above include both).

## Terms used often but absent from the glossary (top 15 by count)

| Term | docs | src | Total | Where the concept is documented |
|---|---|---|---|---|
| worktree | 29 | 251 | 280 | [ADR-0008:8](../decisions/ADR-0008-self-hosted-docker-execution.md) "dedicated git worktree + container"; [05-execution.md:19](../design/05-execution.md); `packages/kernel/src/loop/worktree.ts` |
| Specs | 254 | 25 | 279 | the 4th pipeline stage ([01-pipeline.md:15](../design/01-pipeline.md)); the Specs → Build contract ([03-gates-questions.md:18](../design/03-gates-questions.md)) |
| lot | 207 | 0 | 207 | the lots table ([03-waves.md:73-87](../bootstrap/03-waves.md)); [ADR-0056](../decisions/ADR-0056-waves-and-lots.md); [ADR-0066:11](../decisions/ADR-0066-configurable-cost-caps.md) |
| checklist | 111 | 52 | 163 | gate layer 1 ([03-gates-questions.md:6](../design/03-gates-questions.md); [ADR-0001:11](../decisions/ADR-0001-readiness-gate-three-layers.md)) |
| Build | 123 | 31 | 154 | the 5th pipeline stage ([01-pipeline.md:16](../design/01-pipeline.md)); counts also include the verb "build" (upper bound) |
| Developer | 91 | 56 | 147 | agent 10 ([02-agents.md:117-125](../design/02-agents.md)) |
| mutation | 121 | 19 | 140 | [ADR-0014](../decisions/ADR-0014-mutation-testing-per-request.md) (once per request, non-blocking); [09-testing-acceptance.md:23](../design/09-testing-acceptance.md) |
| engine | 117 | 21 | 138 | `packages/kernel/src/engine/`; [ADR-0057](../decisions/ADR-0057-runner-switch-per-agent.md); "the engine's own usage" ([ADR-0046:15](../decisions/ADR-0046-multi-provider-library-spike.md)) |
| verifier | 86 | 37 | 123 | agent 12, "Gate verifier" ([02-agents.md:135-139](../design/02-agents.md)); `project.yaml:25` (`agents.verifier`) |
| effort | 63 | 42 | 105 | [ADR-0063](../decisions/ADR-0063-model-and-effort-per-agent.md) (model and effort per agent); playbook headers ([02-agents.md:5](../design/02-agents.md)) |
| fix round | 77 | 21 | 98 | one fix round per bug ([ADR-0017](../decisions/ADR-0017-autonomy-without-abandoned-mechanisms.md); [01-pipeline.md:49](../design/01-pipeline.md)) |
| provider | 98 | 0 | 98 | [ADR-0004](../decisions/ADR-0004-multi-provider-runner.md) (multi-provider runner); [ADR-0026](../decisions/ADR-0026-provider-fallback.md) (fallback) |
| tokens | 61 | 37 | 98 | tokens per category in the run record ([06-measurement.md:7](../design/06-measurement.md)); price-weighted tokens ([ADR-0028:7](../decisions/ADR-0028-alert-thresholds-from-history.md)) |
| cache | 90 | 5 | 95 | the prompt cache TTL ([claude-cli-cache-ttl.md](claude-cli-cache-ttl.md); REQ-021); pnpm/vitest caches (upper bound) |
| hotfix | 82 | 11 | 93 | the kernel hotfix lane ([ADR-0067](../decisions/ADR-0067-kernel-hotfix-lane.md)); the W1 hotfixes ([W1.md:32](../bootstrap/reviews/W1.md)) |

The ranking cuts at 93 (hotfix); the next candidates are below it (`retry` 89, `Acceptance` 88, `budget` 86, `playbook` 82, `land` 76, `Test author` 68, `ruling` 67, `advisory` 66, `Reviewer` 64, `stuck` 57). Plurals are counted separately by the method (`checklists` 68, `lots` 53, `sprints` — see the candidate list).

## Appendix — commands

Run at `origin/main` `a47e406`. The two counting scripts are kept in `/tmp` (never committed); the counting rule is one line, reproducible with node:

```bash
git rev-parse --short origin/main                          # a47e406
# count rule (per term, case-insensitive word boundaries, exact phrase for multi-word terms):
#   docs/**/*.md (118 files) + packages/kernel/src/**/*.ts (95 files), node_modules and .git excluded
# examples: first match of each of the first three files that contain the term
grep -c "" docs/design/00-vision-glossary.md               # the 23 terms, lines 26-44
sed -n '26,44p' docs/design/00-vision-glossary.md
grep -rn "Story gate (scripts)" docs/design/01-pipeline.md # the Gate contradiction
grep -n "local" docs/design/02-agents.md | head -3         # the Model tier contradiction
grep -n "DefectKind" packages/kernel/src/story/steps.ts    # steps.ts:7, the ten kinds
grep -rn "A request is a lot" docs/decisions/              # ADR-0066:11
grep -rn "WorkItem (id" docs/design/13-data-model.md       # 13-data-model.md:20
```

Candidate list for the missing-terms ranking (the full set counted; the top 15 above are the highest totals absent from the glossary): Intake, Codebase analyst, Domain, Product, UX designer, Architect, Planner, Spec writer, Test author, Developer, Reviewer, Gate verifier, Onboarding, Performance analyst, Design session, Breakdown, Architecture, Specs, Build, Acceptance, Deployment, Backlog, Kanban, Sprint, sprints, lot, lots, mockup, mockups, playbook, playbooks, worktree, worktrees, container, fingerprint, fingerprints, checklist, checklists, anchor, anchors, fix round, landing, land, promotion, stuck, flaky, effort, tier, provider, engine, smoke, rollback, design system, tokens, cache, hotfix, retry, backoff, fallback, arbitration, ruling, dispute limit, usage limit, cost cap, caps, autonomy, checkout, main checkout, factory root, state record, state records, steps.jsonl, runs.jsonl, gates.jsonl, overrides.jsonl, amendments.jsonl, verifier, spec promotion, living specs, E2E, journey, characterization, mutation, survivor, equivalent, budget, weighted cost, price table, escalation, protected test, read-only mount, fail-before-code, advisory, mutated folder, business logic, integration branch (in the glossary, excluded), merge queue, scheduler, parallelism, predicted files, design dossier (in the glossary, excluded), request target, story target, spec amend, amendment, gate layer, layer 3, semantic items, checklist item, problem code, upstream, staleness, stale, superset, append-only, JSON Lines.
