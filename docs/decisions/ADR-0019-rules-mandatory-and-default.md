# ADR-0019 — Layered rules: mandatory or default

- Status: Accepted
- Date: 2026-12-06

## Decision
- Levels: **company → project → team → request**.
- Each rule is **mandatory** (security, compliance: cannot be overridden) or **default** (a more specific level may replace it).
- **Exception** to a mandatory rule: approved by the rule owner, time-limited, traced, visible in the request's decisions.
- **Conflict detection**: when a rule is saved (script, then an agent for meaning) and during design (the factory tells the user about any request that contradicts a rule).

## Consequences
- Every rule carries: level, mandatory or default, owner, scope (stages and agents concerned), version.
- "Rules owner" role: see ADR-0025.
