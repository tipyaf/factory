# ADR-0032 — Deployment: staging then production, automatic rollback

- Status: Accepted
- Date: 2026-12-07

## Decision
- The factory **calls the project's deployment method** (declared commands); it does not replace it.
- Environments declared per project. Default path: **staging → smoke test → production → smoke test**.
- Pause before production **only** if an approver is required (ADR-0025).
- **Smoke test failure**: automatic rollback through the project's declared command, otherwise revert of the merge and redeploy; the request is marked failed and a **bug request** is created.
- **Feature flags** used if the project has them.

## Consequences
- Onboarding checks that deployment and rollback commands exist and work.
- Without a rollback command or a possible revert, no automatic production deployment.
