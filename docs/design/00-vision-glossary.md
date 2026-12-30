# 00 — Vision and glossary

## Vision
The factory turns a request expressed by a human into delivered software: a new application, or a feature, bug fix or improvement to an existing one. It can be installed in an existing project. The human is helped to define the request; once the design is validated, the factory does the rest on its own, request after request, in sequence or in parallel, sprint after sprint.

It exists to save a lot of time, to do things in parallel, and to let a person who is not technical create applications. Every rule of the factory is judged by these three.

It is self-sufficient: backlog, Kanban, sprints, annotatable mockups, questions inbox, tracking, performance data and company rules all live inside it. External tools (issue trackers, design tools, monitoring, chat) are optional connectors, never dependencies. The project's git repository, CI and deployment remain the project's own; the factory calls them.

It is frugal with tokens, measures itself from its first run, and improves continuously from its own data.

## Guiding principle
**Never reach the end of the chain and discover it is not what was asked.** Every stage is completed and validated with everything it needs before the next one starts (ADR-0001), and the final result is checked against what was validated at the start: design, mockups, acceptance criteria and company rules.

## Design principles
1. **Scripts decide, agents produce.** A stage is done when a deterministic script says so, never when an agent says so (ADR-0001, ADR-0003).
2. **A script whenever a script is enough.** LLMs are reserved for judgment (ADR-0003).
3. **The cheapest token is the one never read.** Minimal context per agent, relevant rules only (section 04, 06).
4. **Prevent rather than detect.** Read-only tests, predicted overlaps, confidentiality checked before each call (ADR-0011, ADR-0024, ADR-0027).
5. **Autonomy after design.** The only interactive stage is design; afterwards, questions stop one story, never the factory (ADR-0017, ADR-0020).
6. **Nothing silent.** Every decision made without the human is traced, justified by a rule, and contestable (ADR-0020).
7. **No reuse of abandoned mechanisms** (ADR-0017).
8. **The factory obeys its own rules**, starting with its own construction (Phase 1 ter).
9. **Parallel is the default.** Work that does not depend on other work runs at the same time. A limit on it carries its reason and what makes it be reviewed.

## Glossary
| Term | Meaning |
|---|---|
| Request | What a human asks for: new application, feature, bug, improvement (change family) or consultation (read-only family). |
| Design dossier | Versioned source of truth of a request: request text, questions and answers, decisions, assumptions, applied rules, validated mockups. |
| Epic / User story / Story | Breakdown levels. A **story** is the executable unit, sized for one build on one component. |
| AC | Acceptance criterion: precise and verifiable; every AC has at least one test. |
| Stage | One of the eight pipeline steps (section 01). |
| Gate | The check between two stages: agent checklist + deterministic script + independent verifier (ADR-0001). |
| Input contract | What an agent needs to start, expressed as a verifiable checklist. |
| Defect | A named reason why a story stopped (contradiction, missing information, stuck loop…). |
| Dispute | A dev's evidenced claim that a protected test is wrong (ADR-0011). |
| Red / Green | Failing tests committed first by the test author / code that makes them pass, written by the dev. |
| Integration branch | Per-request branch where its stories land before the single PR (ADR-0016). |
| Stack profile | Per-component declaration of runners, commands and executable rules (ADR-0022). |
| Rule | A company/project/team/request statement agents must follow; mandatory or default (ADR-0019). |
| Runner | The factory's single interface to run an agent on any model provider (ADR-0004). |
| Run | One agent execution, with its measurement record. |
| Model tier | Abstract model class (`frontier`, `standard`, `small`, `local`) mapped to concrete models per provider. |
| Core / override | Factory-shipped files vs project customizations (ADR-0034). |
| Inbox | The single place listing what waits for a user: questions, validations, mockups to annotate, contestable decisions. |
| Maintainer | Person who maintains the factory itself (configuration, agents, providers, improvement backlog). |
