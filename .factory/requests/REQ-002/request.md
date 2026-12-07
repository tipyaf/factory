---
format: 1
id: REQ-002
type: feature
title: Spec format and validator
wave: W0
components: [kernel]
rules: [CODE-002, CODE-003, TST-001]
---
## Need
Every gate and every agent depends on specs that scripts can trust. The validator checks request, story and rule files against format 1 (`docs/bootstrap/02-spec-format.md`) and reports every problem with its file and line, so a bad spec is stopped before anyone builds from it.

## Scope
- Reading a file into front matter and body with line numbers.
- Checks on request files, story files, acceptance criteria and rule files.
- Cross-references: dependencies, rules, components.
- The `fx spec check` command.

## Out of scope
- Checklists and anchors (REQ-003).
- Living specs under `.factory/specs/` (wave 2, spec promotion).
- Judging whether an AC is meaningful (gate layer 3, wave 1).

## Stories
- S-1 — Read front matter and body with line numbers
- S-2 — Check request files
- S-3 — Check story files
- S-4 — Check acceptance criteria
- S-5 — Check rules and cross-references
- S-6 — The fx spec check command
