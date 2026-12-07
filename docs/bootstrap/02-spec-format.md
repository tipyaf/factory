# 02 — Spec format and `.factory/` layout

Format version: **1**. Every file below carries `format: 1`; the validator rejects any other value (ADR-0034, ADR-0054).

## Layout (ADR-0055)

```
.factory/
  project.yaml               project configuration (design section 12)
  profiles/                  stack profiles (ADR-0022)
  rules/<RULE-ID>.md         project rules, one file each (ADR-0019)
  specs/<component>/         living specs, promoted after delivery
  requests/
    REQ-001/
      request.md             the request and its design summary
      dossier/               design questions, decisions, mockups (from W2)
      stories/S-1.md         one file per story
      checklists/<stage>-S-<n>.yaml  story gate checklists, written by the producing agent
      checklists/<stage>.yaml      request gate checklists (from W2)
  state/                     L0–L2 only: run, gate and override records (JSON Lines)
```

From W3 the records in `state/` move to the database; the folder is then removed.

## Request file

```markdown
---
format: 1
id: REQ-002
type: feature            # new_app | feature | bug | improvement | consultation
title: Spec format and validator
wave: W0
components: [kernel]
rules: [TST-001]
---
## Need
Why this request exists, for whom.

## Scope
What is delivered. Bullet list.

## Out of scope
What is not.

## Stories
- S-1 — Parse request and story files
- S-2 — …
```

Required sections, in this order: `Need`, `Scope`, `Stories`. Optional: `Out of scope`, `Notes`. The `Stories` list must match the files in `stories/` exactly.

## Story file

```markdown
---
format: 1
id: S-2
request: REQ-002
title: Validate front matter
component: kernel
depends_on: [S-1]
rules: [TST-001, TST-003]
predicted_files:
  - packages/kernel/src/spec/front-matter.ts
test_budget: { max_tests_per_ac: 3 }   # optional, overrides the project budget
---
## Behaviour
What the code does, in plain sentences. Inputs, outputs, errors.

## Acceptance criteria

### AC-1 — Rejects an unknown format version
Given a story file whose front matter has `format: 2`
When the validator runs on it
Then it reports `FORMAT_UNSUPPORTED` at line 2
And it exits with code 1
Level: unit

## Out of scope
- …
```

- Required sections: `Behaviour`, `Acceptance criteria`. Optional: `Out of scope`, `Notes`.
- **AC heading**: `### AC-<n> — <title>`, numbered from 1 without gaps.
- **AC body**: at least one `Given`, exactly one `When`, at least one `Then`; extra lines start with `And`. Then `Level: unit | integration | e2e`. Optional `Source: need | mockup:<screen>/<state> | rule:<RULE-ID>` (default `need`).
- **IDs**: request `REQ-<3+ digits>`; story `S-<n>`; full forms `REQ-002/S-2` and `REQ-002/S-2/AC-1`.
- **Tests** name the full AC ID at the start of their title: `it("REQ-002/S-2/AC-1 rejects an unknown format version", …)`.
- `depends_on` lists stories of the same request; cross-request dependencies go through the request's `Notes` until W2.
- No status, step or date in spec files: those are state records.

## Gate checklist

```yaml
format: 1
stage: specs                     # design | breakdown | architecture | specs | build | acceptance
target: REQ-002/S-2
items:
  - id: ac-verifiable
    state: covered
    anchor: .factory/requests/REQ-002/stories/S-2.md#AC-1
  - id: rules-listed
    state: missing
    reason: TST-004 does not exist yet
```

- **Anchor**: `<path>#<target>` where target is an ID (`AC-1`, `S-2`) or a heading slug (`behaviour`). Lowercase, spaces to `-`, punctuation removed.
- The gate script owns the list of item IDs required per stage; the agent fills it.

## Rule file

```markdown
---
format: 1
id: TST-001
kind: mandatory          # mandatory | default
check: "fx test-names"   # optional executable check (ADR-0022)
---
Every test names the full ID of the AC it proves at the start of its title.
```

## State records (L0–L2)

JSON Lines, append-only, one file per kind: `runs.jsonl`, `gates.jsonl`, `overrides.jsonl`, `steps.jsonl`. Each record carries `at` (ISO time), `level`, and the full ID of its target. Records are never rewritten; the current state is the last record per target.
