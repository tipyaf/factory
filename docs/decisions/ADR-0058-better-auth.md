# ADR-0058 — Authentication library: Better Auth

- Status: Accepted
- Date: 2026-12-07
- Amends: ADR-0040
- Amended by: ADR-0068 (MVP: OAuth only, no two-factor or SSO plugin, passkey step-up only in W5)

## Decision
**Better Auth** (TypeScript, maintained, v1.6 in April 2026), embedded in the core, with its official plugins for two-factor (TOTP), passkeys and SSO (OIDC; SAML available). Stores in the factory database (SQLite, then Postgres).

## Consequences
- Version pinned at the start of W4; breaking changes (for example the two-factor method parameter in 1.7) checked on each upgrade.
- No in-house cryptography; the API layer only maps sessions to factory roles (ADR-0025).
