# ADR-0035 — Monorepo in the MVP, multi-repository afterwards

- Status: Accepted
- Date: 2026-12-07

## Decision
- **MVP**: one project = one repository, split into **declared components** (subfolders, each with its own stack profile, tests and deployment).
- **After the MVP**: a project may group **several repositories**; a request then produces **coordinated PRs**, merged in an order set by the scheduler.

## Consequences
- Impact analysis and parallelism (ADR-0024) reason per component.
- The data model allows a project to reference a list of repositories from the start.
