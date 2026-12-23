# 01 — Pipeline

Eight stages (the initial seven, with architecture split from code — ADR-0007). Each stage produces artifacts consumed by the next; each transition goes through a gate (section 03).

```
Design ─▶ Breakdown ─▶ Architecture ─▶ Specs ─▶ Build (per story) ─▶ Acceptance (per request) ─▶ PR & CI ─▶ Deployment
 human       auto           auto         auto        auto                   auto                      auto        auto
```

| # | Stage | Unit | Agents | Main outputs | Gate to next stage |
|---|---|---|---|---|---|
| 1 | Design | Request | Intake, Codebase analyst, Domain, Product, UX designer, Architect (structural choices) | Design dossier, validated mockups, applied rules | Human validation + gate |
| 2 | Breakdown | Request | Planner | Epics, user stories, stories, dependency graph, parallel groups | Gate |
| 3 | Architecture | Epic | Architect | Technical plan: modules, interfaces, data changes, predicted files per story | Gate |
| 4 | Specs | Story | Spec writer | Story specs, AC (incl. mockup states), test plan (levels, budget) | Gate |
| 5 | Build | Story | Test author, Developer, Reviewer | Red tests, code, review findings fixed; story landed on integration branch | Story gate (scripts) |
| 6 | Acceptance | Request | (scripts) + Test author / Developer on failure, Spec writer (promotion) | Full suite green, E2E journeys, UI acceptance, mutation report, living specs updated | Gate |
| 7 | PR & CI | Request | (scripts) | One PR, project CI green, merged through the merge queue | CI status |
| 8 | Deployment | Request | (scripts) | Staging + smoke, production + smoke, or rollback | Smoke tests |

## Stage details

### 1. Design (the only interactive stage)
Sub-steps, skipped when not relevant to the request type (section 07):
1. **Intake**: classify (change or consultation, type), check clarity, pick the journey, detect duplicates.
2. **Existing-code analysis** (changes to an existing product): affected modules, tests, specs; conflicts with in-flight requests.
3. **Domain dialogue**: the domain agent questions what is missing or implicit in business terms.
4. **Product choices**: where and how the feature fits the product, UI/UX choice; the user is always told what was decided.
5. **Mockups** (when an interface is touched): proposals → annotations → iterations until the user decides.
6. **Structural choices** (new application): stack, hosting, recurring costs, proposed by the architect, validated by the human.
7. **Rule check**: every contradiction with a rule is raised to the user.
8. **Validation**: the user validates need, product choices and mockups. From then on everything is automatic.

How the conversation works: sub-agents cannot talk to the human mid-run. A **design session** (the conversational host, see section 02) holds the dialogue; domain, product and UX agents are invoked per turn and return **structured questions** as their output, which the session shows to the user. Answers are written to the dossier, then the agents are invoked again.

### 2. Breakdown
Epics → user stories → stories, each story sized for one component (ADR-0035) and one build. Dependencies form a graph; independent stories form parallel groups.

### 3. Architecture
Per Epic: modules touched, interfaces and contracts (API shapes, events, schemas), data migrations, predicted files per story (feeds the scheduler, ADR-0024), technical risks. May refine the breakdown (split, reorder, add a technical story) without changing its business intent.

### 4. Specs
Per story: behavior, AC (each mockup state becomes AC, ADR-0015), interfaces from the architecture plan, test plan (which AC at which level, within the budget, ADR-0012), applicable rule IDs. Existing specs are **updated, not rewritten** for features.

### 5. Build (per story)
1. **Red** — test author writes failing tests from the spec only; red gate script (ADR-0011).
2. **Green** — developer loops until story tests pass, with tests mounted read-only.
3. **Checks** (scripts): test integrity (red vs green fingerprints), commit order, stack-profile rules on the diff (ADR-0022), test budget (ADR-0012), AC ↔ test coverage.
4. **Review** — reviewer, once: tries to break the code, proves each bug by a run; each bug → failing test by the test author → fix by the dev, one round (ADR-0017).
5. **Land** on the request's integration branch.

### 6. Acceptance (per request)
When all stories have landed (ADR-0016): full suite once, E2E journeys, UI acceptance checks (ADR-0015), mutation testing (non-blocking, ADR-0014), then **spec promotion**: living specs updated from what was delivered. Failures are attributed to stories, one fix round each.

### 7. PR & CI
One PR per request, project CI, merge queue (ADR-0024), automatic merge when green. No CI → PR waits for a human (ADR-0030).

> Amended 2026-12-22 (user): the merge is automatic only at autonomy level L4 ([ADR-0016](../decisions/ADR-0016-pr-and-full-suite-per-request.md)).

### 8. Deployment
Project's own deployment commands: staging → smoke → production → smoke; rollback and bug request on failure (ADR-0032). Optional production approver (ADR-0025).

## Resumption
Every stage is resumable from git and the database state: a crashed factory restarts each in-flight story at the step its commits and records show, never from an agent's memory.
