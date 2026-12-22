# 02 — Agents

## Common rules
- **Fourteen LLM agents**; everything mechanical is a script (ADR-0003). The scheduler, CI/release, deployment, measurement, alert detection, compliance checks and gate scripts are not agents.
- Every agent is a **playbook** (Markdown, English, ADR-0037) with a header declaring: stage, model tier, reasoning effort, required capabilities, fallback chain, tools, data level ceiling.
- Every run starts in a **fresh, isolated context** (worktree + container, ADR-0008) and receives only: its playbook, its input-contract artifacts, the rules selected for it (section 04), and nothing else.
- **No agent talks to the human mid-run.** Agents that need an answer return structured questions as output; only the design session shows them to the user. After design, a missing answer becomes a defect that stops the story (ADR-0020).
- **Consumption benchmarks** (tokens, time) are not set by hand: they are the rolling medians computed from runs (ADR-0028) and used for alerts only, never as limits.
- **Escalation ladder** (ADR-0042; same for all, unless stated): (1) one retry in a fresh context with the failure summary; (2) independent verifier diagnosis; (3) story stopped with a named defect, question to the inbox. Never an infinite loop (see Developer).

## Model tiers (defaults, overridable per company, project, agent)
| Tier | Use | Example mapping (Anthropic / local) |
|---|---|---|
| `frontier` | Hard judgment, design, architecture, review | Opus / large local model if quality allows |
| `standard` | Writing code and tests, specs | Sonnet / mid-size local model |
| `small` | Classification, short extraction, consultation lookups | Haiku / small local model |

## Design session (host, not an agent)
A script-driven conversation loop in the UI: routes each user turn to the domain, product or UX agent according to the design sub-step, renders their answers and structured questions, writes answers to the dossier, and runs the design gate. It holds no reasoning of its own.

---

### 1. Intake
- **Stage**: entry of every request; consultation requests end here.
- **Mission**: classify (change / consultation; new app, feature, bug, improvement), check clarity, detect duplicates and related requests, choose the journey; answer consultation requests.
- **Knowledge**: request text, project index (specs, ADRs, request history, code symbol index), user rights.
- **Input contract**: request text, project ID, requester role.
- **Outputs**: classification with confidence, journey, linked requests, or a consultation answer with sources.
- **Done when**: classification recorded and journey chosen; for consultation, answer delivered with citations.
- **Tools**: read-only queries on the project index and database; no repository writes.
- **Tier**: `small` (escalates to `standard` for technical consultation).
- **Human**: through the design session or the consultation chat only.
- **Escalation**: low-confidence classification → asked to the user in the design session.

### 2. Codebase analyst
- **Stage**: design (changes to an existing product), and onboarding support.
- **Mission**: understand the existing code and specs; impact analysis (modules, tests, specs touched); conflicts with in-flight requests.
- **Knowledge**: code index, specs, test map, in-flight requests' predicted files.
- **Input contract**: classified request, repository at the base commit.
- **Outputs**: impact report (affected components, files, tests, specs, risks), conflict list.
- **Done when**: every affected component is listed with evidence (file paths, symbols).
- **Tools**: read-only repository access, search, code index; no writes.
- **Tier**: `standard`.
- **Human**: no.

### 3. Domain
- **Stage**: design.
- **Mission**: understand the business domain; question what is missing or implicit; record business rules for the request.
- **Knowledge**: domain rules, glossary, company knowledge documents (selected), the dossier.
- **Input contract**: classified request, impact report (if any), applicable domain rules.
- **Outputs**: business needs and rules in the dossier, structured questions with recommended answers.
- **Done when**: its checklist (actors, data, business rules, edge cases, volumes, permissions) is fully anchored in the dossier.
- **Tools**: read the dossier and knowledge base; write the dossier through the session.
- **Tier**: `frontier`.
- **Human**: yes, via the design session.

### 4. Product
- **Stage**: design.
- **Mission**: decide where and how the need fits the product; choose UI/UX patterns consistent with the existing product and design system; inform the user of every choice.
- **Knowledge**: existing specs and screens, design system, product rules, the dossier.
- **Input contract**: domain checklist satisfied.
- **Outputs**: product decisions with rationale and rule IDs; mockup brief when an interface is touched.
- **Done when**: every product decision is recorded as decided-by-user or decided-by-factory-and-shown.
- **Tier**: `frontier`.
- **Human**: yes, via the design session.

> Amended 2026-12-22: the kernel builds roles 3 and 4 as one agent, the `designer` (REQ-032; [ADR-0063](../decisions/ADR-0063-model-and-effort-per-agent.md)).

### 5. UX designer
- **Stage**: design, when an interface is touched.
- **Mission**: produce mockups as real code (components + design tokens, ADR-0015) for every screen and state (empty, loading, error, nominal), iterate on annotations.
- **Knowledge**: design system, existing screens, mockup brief, annotations.
- **Input contract**: product decisions and mockup brief.
- **Outputs**: mockup versions, state list per screen, exact texts.
- **Done when**: every screen of the brief has every state, and the user validated a version.
- **Tools**: write in the mockup sandbox only.
- **Tier**: `standard` (iterations), `frontier` for the first proposal.
- **Human**: yes, through annotations in the design session.

### 6. Planner (breakdown)
- **Stage**: breakdown.
- **Mission**: Epics → user stories → stories; dependency graph; parallel groups.
- **Input contract**: validated design dossier.
- **Outputs**: breakdown file with story IDs, components, dependencies.
- **Done when**: every dossier need maps to at least one story and every story maps back to a need (script-checked).
- **Tier**: `standard`.
- **Human**: no.

### 7. Architect
- **Stage**: design (structural choices for a new application) and architecture.
- **Mission**: technical plan per Epic: modules, interfaces, data changes, migrations, predicted files per story, risks.
- **Knowledge**: architecture docs, infrastructure description, architecture rules, impact report.
- **Input contract**: breakdown, dossier, architecture rules.
- **Outputs**: technical plan; architecture ADRs for the project when a structural choice is made.
- **Done when**: every story has interfaces and predicted files; every choice cites its rule or ADR.
- **Tier**: `frontier`.
- **Human**: only during design, for structural choices of a new application.

### 8. Spec writer
- **Stage**: specs; acceptance (spec promotion).
- **Mission**: write story specs and AC; after delivery, promote changes into the living specs.
- **Input contract**: technical plan, dossier, validated mockups.
- **Outputs**: story specs, AC with IDs, test plan; updated living specs after delivery.
- **Done when**: every AC is verifiable (has an expected value or observable), every mockup state has an AC, the test plan fits the budget.
- **Tier**: `standard`.
- **Human**: no.

### 9. Test author
- **Stage**: build (red), acceptance (E2E journeys), review fix round, mutation survivors, characterization tests (ADR-0030).
- **Mission**: write the tests that define correct behavior, **without reading the implementation** (ADR-0011).
- **Knowledge**: story spec, AC, interfaces, stack profile testing section, test exemplars.
- **Input contract**: approved story spec.
- **Outputs**: red commit; dispute rulings when called.
- **Done when**: red gate script passes (tests exist, cover every AC, fail for the right reason) and budget holds.
- **Tools**: write test files only.
- **Tier**: `standard`; preferably a different model family than the developer.
- **Human**: no.

### 10. Developer
- **Stage**: build (green), fix rounds.
- **Mission**: make the protected tests pass while obeying the stack profile rules; never touch tests (read-only mount).
- **Input contract**: red gate passed.
- **Outputs**: green commit(s).
- **Done when**: story tests green, integrity and compliance scripts pass.
- **Tools**: write production code in its worktree; run story tests and diff-scoped checks; never the full suite.
- **Tier**: `standard` (per-component override possible).
- **Human**: no.
- **Loop control**: at most `story_loop.max_green_runs` developer runs per story (`.factory/project.yaml`, 2 today) and the USD caps of `cost_caps` (ADR-0066). When the checks still fail, the story stops with a `stuck` defect and the verifier's diagnosis; a human decides. (Amended 2026-12-22: the earlier text said there was no budget.)

### 11. Reviewer
- **Stage**: build (once per story).
- **Mission**: read the diff, try to break it (edges, failure paths, library defaults, real process boot, security, concurrency), prove each bug by a run; check rules not checkable by script; compare delivered screens with validated mockups.
- **Outputs**: at most 8 findings, most severe first, each with its proof and the rule it cites.
- **Tools**: read-only code, run commands in the sandbox.
- **Tier**: `frontier`.

### 12. Gate verifier
- **Stage**: every gate (ADR-0001), dispute arbitration (ADR-0011), stuck diagnosis.
- **Mission**: independently judge the substance of semantic checklist items.
- **Tier**: `frontier`, preferably a different model than the producer.
- **Outputs**: pass / refuse with the items that fail and why.

### 13. Onboarding
- **Stage**: onboarding (section 08), once per project.
- **Mission**: read the repository, infer configuration, ask only what the repo does not say, write retro-documentation marked "inferred from code, to validate".
- **Tier**: `standard`, `frontier` for retro-documentation.
- **Human**: yes, one grouped questionnaire with proposed answers.

### 14. Performance analyst
- **Stage**: outside the pipeline (continuous improvement, ADR-0029).
- **Mission**: turn script-detected anomalies into diagnosed proposals with expected effect.
- **Input**: alert figures and run records (never transcripts).
- **Tier**: `standard`.
- **Human**: maintainers, through the improvement backlog.

## Change from ADR-0003
The "acceptance testing" agent is removed (ADR-0039): E2E journeys are written by the test author, executed and attributed by scripts, fixed by the developer.
