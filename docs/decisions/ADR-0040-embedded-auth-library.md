# ADR-0040 — Authentication through an embedded library

- Status: Accepted
- Date: 2026-12-07
- Amended by: ADR-0058
- Amended by: ADR-0068 (MVP: OAuth only, no two-factor or SSO plugin, passkey step-up only in W5)

## Decision
Local accounts, MFA, OIDC SSO and sessions are provided by a **maintained authentication library embedded in the core** (TypeScript, ADR-0038), chosen and verified in Phase 1 ter. No in-house cryptography, no separate identity service in the compose file.

## Consequences
Host-application integration later relies on OIDC or token exchange (design section 10).
