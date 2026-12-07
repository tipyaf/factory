# 03 — Readiness gates and questions

## Gate mechanism (ADR-0001)
Every stage transition runs three layers, in this order:

1. **Checklist** written by the producing agent: a machine-readable file where each item is `covered` with an **anchor** (path + heading or ID in the dossier/spec) or `missing` with what is missing.
2. **Gate script** (final say, exit code): all items covered; all anchors resolve; no open blocking question; upstream artifacts unchanged since their validation (stored fingerprints); stage-specific mechanical checks (schemas, ID cross-references).
3. **Independent verifier**: judges only the semantic items, on a different model when possible.

A gate result is stored with the fingerprints it checked. Changing a validated artifact invalidates every downstream gate that depended on it; the scheduler re-runs from the earliest invalidated stage.

### Input contracts per stage (summary)
| Stage | Must be present and anchored |
|---|---|
| Design → Breakdown | Need, actors, business rules, edge cases, permissions, product decisions, validated mockups (if UI), structural choices (new app), applied rules, no open blocking question, user validation |
| Breakdown → Architecture | Every need mapped to stories and back; dependency graph acyclic |
| Architecture → Specs | Interfaces and predicted files for every story; every choice cites a rule or ADR |
| Specs → Build | Every AC verifiable; every mockup state covered; test plan within budget; rule IDs listed |
| Build → land | Red gate, integrity, commit order, compliance, budget, AC ↔ test coverage, review round closed |
| Acceptance → PR | Full suite green, E2E journeys green, UI acceptance checks green, spec promotion written |

Design has the strictest criteria: its checklist is longer and every item needs a dossier anchor, because nothing downstream can compensate for a vague design.

## Question framework (ADR-0020)
| | Blocking | Non-blocking |
|---|---|---|
| Trigger | Contradiction, or gap affecting an AC, a mandatory rule or a validated mockup | Detail with no AC impact, covered by a rule or convention |
| Classified by | Script, from what the question touches | Script |
| Effect | Story stops with a named defect; the rest continues | Recommended answer applied and traced under "decided without you" |
| Timeout | None; reminders only | Contestable until merge |
| On answer | Written to dossier → gate replayed → story resumes from git state | Contest before merge reopens the story; after merge, new request |

Every question carries: the exact question, what it blocks, the recommended answer and why, the rule(s) involved, the deadline for reminders.

## Request type changes
A request does not silently change type. When work reveals something else (a consultation reveals a bug, a bug reveals a missing spec), the intake agent creates a **linked draft request**; when the discovery blocks the current story, the story stops with a defect pointing to it.
