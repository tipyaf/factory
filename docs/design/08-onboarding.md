# 08 — Onboarding an existing project

A phase distinct from the pipeline, run once per project, idempotent.

1. **Install**: one safe, re-runnable command connects the repository through the machine account (ADR-0031).
2. **Detection** (onboarding agent + scripts): languages, components (monorepo, ADR-0035), structure, test runners and their state, CI, deployment, conventions, existing documentation. Produces a draft configuration and stack profiles.
3. **Questions**: only what the repository does not say, in **one grouped questionnaire**, each with a proposed answer.
4. **Retro-documentation**: initial specs, architecture and business rules inferred from the code, marked **"inferred from code — to validate"**. The user validates or corrects.
5. **Tooling level** (ADR-0030): areas without tests are flagged for characterization when first touched; missing CI gets a proposed minimal CI as a PR; deployment and rollback commands are declared or their absence recorded (no automatic production deployment without rollback, ADR-0032).
6. **Verification**: tests run, CI reachable, credentials valid, deployment commands dry-run where possible.
7. **Single PR** with the factory folder only; nothing existing overwritten; validated by a project maintainer (ADR-0031).

Removal: delete the factory folder and revoke the machine account. Updates: core + overrides (ADR-0034).

Open questions handled at onboarding: required repository rights (ADR-0031), monorepo components (ADR-0035), projects without tests or CI (ADR-0030).
