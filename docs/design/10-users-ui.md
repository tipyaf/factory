# 10 — Users, roles, UI/UX

## Authentication and roles
- **MVP (ADR-0068, section 3)**: OAuth sign-in with GitHub and/or Google only, for allowlisted identities; no local accounts and no passwords; two-factor authentication at the identity provider, and a passkey step-up for sensitive actions from W5. The paragraph below describes the later target.
- Standalone authentication (ADR-0006) through an embedded library (ADR-0040): local accounts with strong password policy and MFA, plus **OIDC SSO** to the company identity provider. Sessions are short-lived tokens refreshed silently.
- Roles per project (ADR-0025): User, Maintainer, Rules owner, Production approver, Reader; company administrator. MVP: User and Maintainer.
- **Host application integration** (after MVP): the host and the factory trust the same OIDC provider, or the host exchanges its session for a factory token (token exchange); roles stay managed in the factory, optionally mapped from host groups.

## Users and their day
| Persona | Typical day |
|---|---|
| Product/feature user | Writes requests in the morning, answers design questions, annotates mockups, validates designs; checks the inbox for blocking questions and "decided without you" items; reviews last night's results |
| Tech lead (user with technical focus) | Validates structural choices, reads impact reports and review findings, follows the Kanban, reorders priorities |
| Maintainer | Reads alerts and the improvement backlog, compares versions, tunes models and playbooks, manages providers and keys |
| Rules owner | Edits rules, approves exceptions, sees which requests a rule affected |
| Reader | Follows progress, asks consultation questions |

## Main journeys (to be mocked up in Phase 1 bis)
1. Create a request and go through design to validation.
2. Annotate a mockup and decide between versions.
3. Process the inbox (blocking questions, contestable decisions, validations).
4. Follow a request through its eight stages and drill into any artifact (spec, test, diff, run, cost).
5. Plan a sprint and read the sprint report.
6. Maintainer: alert → evidence → proposal → apply → measured effect.
7. Add or edit a rule and see its impact.
8. Onboard a project with the guided wizard.

## Information architecture: one page
A persistent workspace, never reloaded (SPA, ADR-0010):
- **Left rail**: global views — Inbox, Requests (Kanban / backlog), Sprints, Knowledge & rules, Data, Administration (by role).
- **Main area**: the current view. For a request: a **stage strip** with the eight stages, clickable, each showing status; the stage content below (design conversation, mockups, breakdown, plan, specs, stories with code/tests/review, acceptance, PR/CI, deployment).
- **Side panel / overlay**: document and artifact reader on top of the workspace without losing context; several requests open as tabs.
- **Command palette** and global search reach any request, story, rule, run or setting.
- Every view has a **deep link** (typed routes); back/forward work as expected.

The layout follows ADR-0049: a stage board as home, a request opened at full width with its stage strip, a dock of open requests and a scoped context panel.

## Responsive and smartphone
One responsive web app (ADR-0050), installable as a PWA. Three layouts: wide (rail, main area, context panel), medium (icon rail, panel as drawer), narrow under 768 px (bottom tabs Inbox, Board, Search, More; board one stage at a time; requests stacked; documents full screen). Answering questions, contesting decisions, following progress, creating requests and approving deployments are fully supported on a phone. UI acceptance runs at 390, 768, 1024 and 1440 px.

Principles, tokens and components: `docs/design-system/` (ADR-0051).

Clickable mockups of the W4 screens, with the ten decisions of the user of 2026-12-30: [`w4-mockups/`](w4-mockups/README.md).

## Design principles for 8 hours a day
- **Perceived speed**: instant navigation (prefetching, cached data), live updates through SSE, optimistic feedback on every action.
- **Efficiency**: keyboard shortcuts for every frequent action, command palette, resume where you left off.
- **Visual comfort**: light and dark themes, adjustable density, long-document typography, calm interface: no animation without purpose, color reserved for status.
- **Parallel work**: several open requests; one inbox; notifications visible but not intrusive (badge + digest, toasts only for what needs the user now).
- **Clarity**: at any moment, where a request stands, what blocks it, what was decided without the user, what the user must do.
- **Learning**: useful empty states, error messages that say what to do, progressive disclosure of power features.
- **Accessibility**: WCAG 2.2 AA, full keyboard operation, screen reader support, contrast checks in the design system.
- **Screens**: desktop first; mobile for inbox, validations and notifications.
- **Consistency**: one design system for the app, data pages, mockup viewer, rules and administration.
- **Internationalization**: chat and display language per user (ADR-0037).

## Measuring usability in production (ADR-0044)
Privacy-respecting product analytics computed in the factory itself: anonymous, aggregated interaction events (no content, no keystrokes), task timings for the main journeys (e.g. time from request to validated design), friction signals (repeated back-and-forth, abandoned flows, errors shown), opt-out per user. Results appear on a maintainer data page.
