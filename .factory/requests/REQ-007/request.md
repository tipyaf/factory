---
format: 1
id: REQ-007
type: feature
title: Playbooks v1
wave: W1
components: [kernel]
rules: [CODE-002, CODE-004, LANG-001, TST-001, TST-002, TST-004, TST-005]
---
## Need
The W0 playbooks are 19 lines (W0 review, finding 12). They worked for one trivial story, but say nothing about the test budget, disputes, the project layout or the test commands, and agents spent their first turns discovering the layout. W1 stories are built by headless agents that see only their playbook, the story, its rules and the repository: playbooks must carry the method, prompts must carry the project facts, and each playbook must declare its agent as design section 02 requires (lot 1.1, with the additions of `docs/bootstrap/reviews/W0.md` section 6).

## Scope
- Playbook file format: front matter header and required sections, checked by `fx spec check` (`docs/bootstrap/02-spec-format.md`, Playbook file).
- The engine receives the playbook body; the header gives the default effort.
- Prompts name the project layout, the test commands and the test budget.
- Playbooks v1: test author, developer, spec writer, reviewer.

## Out of scope
- Running the spec writer as a stage (W2); in W1 specs are written in an interactive session that follows the playbook.
- Running the reviewer (lot 1.3b, REQ-011), processing disputes (lot 1.3a, REQ-009) and questions (lot 1.4, REQ-012): this lot writes the instructions; the formats they use are fixed in `docs/bootstrap/02-spec-format.md` (Agent output files).
- The verifier playbook (lot 1.4, REQ-012).

## Stories
- S-1 — Playbook header and check
- S-2 — The engine receives the playbook body and its default effort
- S-3 — Prompts name the layout, the test commands and the budget
- S-4 — Test author playbook v1
- S-5 — Developer playbook v1
- S-6 — Spec writer playbook v1
- S-7 — Reviewer playbook v1

## Notes
Depends on REQ-006 (model and effort per agent; predicted files outside `src/` writable by the developer, which S-1 and S-4 to S-7 need). Playbooks live in `packages/kernel/playbooks/<agent>.md` and are read by the kernel from its own folder. A playbook is prose: its ACs check the header with `checkPlaybook` and the presence of named sections and terms, read from the real file (integration level, since the test reads the repository). The terms an AC names must appear in the named section, case ignored. The agent output formats (`.fx/dispute.yaml`, `.fx/ruling.yaml`, `.fx/review.yaml`, `.fx/question.yaml`) are those of `docs/bootstrap/02-spec-format.md`; playbooks restate the fields so the agent needs no other file.
