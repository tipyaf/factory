# Sources on the design dossier

- Data as of `origin/main` commit `68be718` (2026-12-12), verified with `git rev-parse --short origin/main`. Every `file:line` below was read at that commit; quotes are verbatim, at most 25 words.
- Sources read: `docs/design/*.md`, `docs/decisions/*.md`, and the lot 2.10 row of `docs/bootstrap/03-waves.md` (the task's three source groups).
- Purpose: lot 2.10 will build the design dossier files and a command-line design session ([03-waves.md](../bootstrap/03-waves.md) line 86). This document collects what the sources already fix about the design dossier, the design stage/session, its files, its gate and who validates it. No design, no recommendation.

## The table

| Source file:line | Quoted statement | Topic |
|---|---|---|
| [00-vision-glossary.md:27](../design/00-vision-glossary.md) | "Versioned source of truth of a request: request text, questions and answers, decisions, assumptions, applied rules, validated mockups." | content |
| [01-pipeline.md:12](../design/01-pipeline.md) | "Design dossier, validated mockups, applied rules \| Human validation + gate" | files, gate, human role |
| [01-pipeline.md:23](../design/01-pipeline.md) | "Design (the only interactive stage)" | human role |
| [01-pipeline.md:32](../design/01-pipeline.md) | "the user validates need, product choices and mockups. From then on everything is automatic." | human role |
| [01-pipeline.md:34](../design/01-pipeline.md) | "Answers are written to the dossier, then the agents are invoked again." | other (session flow), files |
| [02-agents.md:7](../design/02-agents.md) | "No agent talks to the human mid-run. … only the design session shows them to the user." | human role |
| [02-agents.md:19](../design/02-agents.md) | "writes answers to the dossier, and runs the design gate. It holds no reasoning of its own." | other (session), gate |
| [02-agents.md:32](../design/02-agents.md) | "Human: through the design session or the consultation chat only." | human role |
| [02-agents.md:49](../design/02-agents.md) | "domain rules, glossary, company knowledge documents (selected), the dossier." | files (Domain knowledge) |
| [02-agents.md:51](../design/02-agents.md) | "business needs and rules in the dossier, structured questions with recommended answers." | content |
| [02-agents.md:52](../design/02-agents.md) | "its checklist (actors, data, business rules, edge cases, volumes, permissions) is fully anchored in the dossier." | gate |
| [02-agents.md:53](../design/02-agents.md) | "read the dossier and knowledge base; write the dossier through the session." | files |
| [02-agents.md:60](../design/02-agents.md) | "existing specs and screens, design system, product rules, the dossier." | files (Product knowledge) |
| [02-agents.md:62](../design/02-agents.md) | "product decisions with rationale and rule IDs; mockup brief when an interface is touched." | content |
| [02-agents.md:81](../design/02-agents.md) | "Input contract: validated design dossier." | gate (Planner input) |
| [02-agents.md:83](../design/02-agents.md) | "every dossier need maps to at least one story and every story maps back to a need (script-checked)." | gate |
| [02-agents.md:91](../design/02-agents.md) | "Input contract: breakdown, dossier, architecture rules." | files (Architect input) |
| [02-agents.md:100](../design/02-agents.md) | "Input contract: technical plan, dossier, validated mockups." | files (Spec writer input) |
| [03-gates-questions.md:6](../design/03-gates-questions.md) | "each item is `covered` with an **anchor** (path + heading or ID in the dossier/spec)" | gate |
| [03-gates-questions.md:15](../design/03-gates-questions.md) | "Need, actors, business rules, edge cases, permissions, product decisions, validated mockups (if UI), structural choices (new app), applied rules, no open blocking question, user validation" | gate (Design → Breakdown contract) |
| [03-gates-questions.md:22](../design/03-gates-questions.md) | "Design has the strictest criteria: its checklist is longer and every item needs a dossier anchor, because nothing downstream can compensate for a vague design." | gate |
| [03-gates-questions.md:31](../design/03-gates-questions.md) | "Written to dossier → gate replayed → story resumes from git state" | other (question answer), gate |
| [04-knowledge-rules.md:39](../design/04-knowledge-rules.md) | "every decision in the dossier, plan or spec cites the rule IDs that justify it; the gate script checks that cited IDs exist." | gate, content |
| [04-knowledge-rules.md:42](../design/04-knowledge-rules.md) | "the design gate checks that no validated decision contradicts a mandatory rule without an approved exception." | gate |
| [05-execution.md:8](../design/05-execution.md) | "A request is eligible when its design gate passed. Each later stage starts only when its own gate passes." | gate |
| [13-data-model.md:19](../design/13-data-model.md) | "Request (id, …, design_dossier_ref, pinned_rules_version)" | files (database field) |
| [13-data-model.md:22](../design/13-data-model.md) | "Mockup (id, request_id, screen, state) → MockupVersion (artifact_ref, validated_at?) → Annotation" | files (mockup records) |
| [07-request-types.md:8](../design/07-request-types.md) | "Full design; structural choices (stack, hosting, costs) validated by the human" | human role |
| [07-request-types.md:13](../design/07-request-types.md) | "codebase analysis, impact analysis and conflict detection with in-flight requests run during design" | other |
| [ADR-0001:11](../decisions/ADR-0001-readiness-gate-three-layers.md) | "every item cites the dossier anchor that answers it, or names what is missing (reasoned refusal)." | gate |
| [ADR-0007:7](../decisions/ADR-0007-pipeline-order.md) | "Order: Design → Breakdown → Architecture → Specs + AC → Code (loop) → Acceptance testing → PR/CI → Deployment" | other (stage order) |
| [ADR-0009:7](../decisions/ADR-0009-state-git-and-database.md) | "Knowledge in versioned Markdown/YAML files in git: design dossier, specs, AC, ADRs, rules, agent playbooks." | files (storage) |
| [ADR-0018:9](../decisions/ADR-0018-artifacts-in-project-repo.md) | "Design dossier, specs, AC, ADRs and rules of the project: in a dedicated, identifiable folder of the project repository, versioned with the code." | files (location) |
| [ADR-0020:11](../decisions/ADR-0020-question-framework.md) | "the answer is written to the design dossier, the gate is replayed, the story resumes from the git state." | other (resumption), gate |
| [ADR-0033:12](../decisions/ADR-0033-post-production-intake-drafts.md) | "Design remains the only entry point to execution." | other |
| [ADR-0037:11](../decisions/ADR-0037-language-policy.md) | "Artifacts in projects are in English: design dossier, specs, AC, project ADRs and rules" | content (language) |
| [ADR-0037:18](../decisions/ADR-0037-language-policy.md) | "the design gate checks that the dossier is in English." | gate (language) |
| [ADR-0052:20](../decisions/ADR-0052-autonomy-ladder.md) | "L4 \| Same as L3, with automatic merge on green CI \| Design only; may contest" | human role |
| [03-waves.md:86](../bootstrap/03-waves.md) | "Design dossier files and the command-line design session (one `designer` agent; the dossier's validation is the human's)" | other (lot 2.10 plan) |

## Contradictions and gaps between sources

1. **The session's surface.** [03-waves.md:86](../bootstrap/03-waves.md) says "command-line design session"; [02-agents.md:19](../design/02-agents.md) describes the design session as "a script-driven conversation loop **in the UI**". No source says whether lot 2.10 builds a CLI version of the UI session, replaces it, or adds a second surface.
2. **"One `designer` agent".** [03-waves.md:86](../bootstrap/03-waves.md) names "one `designer` agent" for the design session. But [02-agents.md:18-19](../design/02-agents.md) describes the session as a host, "**not an agent**", routing each turn to "the domain, product or UX agent", and [01-pipeline.md:12](../design/01-pipeline.md) lists six agents at the Design stage (Intake, Codebase analyst, Domain, Product, UX designer, Architect). No agent named `designer` appears in [02-agents.md](../design/02-agents.md) (the closest name is "UX designer", line 67).
3. **The dossier's files are not fixed.** No source in scope names the dossier's files or their format. In scope it is only bounded by its content list ([00-vision-glossary.md:27](../design/00-vision-glossary.md)), "versioned Markdown/YAML files in git" ([ADR-0009:7](../decisions/ADR-0009-state-git-and-database.md)) and a "dedicated, identifiable folder of the project repository" ([ADR-0018:9](../decisions/ADR-0018-artifacts-in-project-repo.md), amended by [ADR-0055](../decisions/ADR-0055-factory-folder.md): artifacts live in `.factory/` at the repository root, layout delegated to `docs/bootstrap/02-spec-format.md` — outside this task's sources; that file shows `dossier/   design questions, decisions, mockups (from W2)` at line 16).
4. **The dossier's place inside the request.** No source in scope states that the dossier lives in the request's folder (`.factory/requests/<request>/`); [ADR-0018:9](../decisions/ADR-0018-artifacts-in-project-repo.md) fixes only "a dedicated, identifiable folder of the project repository", and [13-data-model.md:19](../design/13-data-model.md) only carries a `design_dossier_ref` field.
5. **Who produces the design checklist.** [03-gates-questions.md:6](../design/03-gates-questions.md) says the checklist is "written by the producing agent", but the session "holds no reasoning of its own" ([02-agents.md:19](../design/02-agents.md)) and no source in scope names which design agent (or the session itself) writes the design stage's checklist, nor names its file.
6. **Who validates the dossier: consistent.** Four sources agree it is the human: [01-pipeline.md:12](../design/01-pipeline.md) ("Human validation + gate"), [01-pipeline.md:32](../design/01-pipeline.md) ("the user validates need, product choices and mockups"), [03-gates-questions.md:15](../design/03-gates-questions.md) ("user validation" in the Design → Breakdown contract) and [03-waves.md:86](../bootstrap/03-waves.md) ("the dossier's validation is the human's"). No contradiction.

## Appendix — commands

Run in the worktree at `origin/main` `68be718` (read-only; no script needed, all figures are line citations):

```bash
git rev-parse --short origin/main          # 68be718
grep -rn -i "dossier" docs/design docs/decisions        # every dossier mention found and quoted above
grep -rn -i "design session\|designer\|design gate\|mockup" docs/design docs/decisions
sed -n '86p' docs/bootstrap/03-waves.md                  # the lot 2.10 row
sed -n '16p' docs/bootstrap/02-spec-format.md            # "dossier/  design questions, decisions, mockups (from W2)" (context for gap 3, outside the task's sources)
```
