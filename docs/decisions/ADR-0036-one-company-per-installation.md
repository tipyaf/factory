# ADR-0036 — One company per installation

- Status: Accepted
- Date: 2026-12-07

## Decision
- **Single-company MVP**, multi-project.
- The data model carries **the company identifier from the start**, so a multi-tenant (SaaS) mode can come later without a heavy migration.

## Consequences
- Isolation of data, secrets and quotas by construction (one installation = one perimeter).
- Multi-tenancy, if it comes, will be a new ADR (isolation to be proven).
