# ADR-0018 — Project artifacts in its repository, in an isolated folder

- Status: Accepted
- Date: 2026-12-06
- Amended by: ADR-0055
- Amends: ADR-0009

## Decision
- Design dossier, specs, AC, ADRs and rules **of the project**: in a **dedicated, identifiable folder of the project repository**, versioned with the code.
- **Company** rules, agent playbooks and global configuration: in the **factory configuration repository**.
- Outside its folder, the factory only writes the code and tests produced by requests.

## Consequences
- Spec and code change in the same commit and the same PR (ADR-0016): traceability without drift.
- Clean removal: delete the folder. Onboarding writes its retro-documentation there.
- Exact folder name defined in Phase 1 ter.
