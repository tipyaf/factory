# ADR-0025 — Five roles, assigned per project

- Status: Accepted
- Date: 2026-12-07

## Decision
| Role | Main rights |
|---|---|
| User | Create requests, answer questions, annotate mockups, validate design, prioritize, follow progress |
| Maintainer | Configuration, agents and playbooks, model providers, alerts and improvement proposals; can also use the factory |
| Rules owner | Create and edit rules, approve exceptions (ADR-0019) |
| Production approver | Optional: human approval before production, only if the project's process requires it |
| Reader | Read-only (tracking, history, consultation requests) |

- Roles are **assigned per project**; a **company administrator** manages projects, users and company rules.
- **MVP**: User and Maintainer; the other roles afterwards.

## Consequences
- Consultation requests respect the role's rights on the project.
- Production approval is the only possible human pause after design; disabled by default.
