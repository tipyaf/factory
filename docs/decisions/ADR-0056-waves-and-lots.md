# ADR-0056 — Waves and lots: pipeline first, UI after

- Status: Accepted
- Date: 2026-12-07
- Amended: 2026-12-30 (the specs of a wave may be written before it starts; below)

## Decision
- **Order**: each wave builds the tool that builds the next one. W0 kernel (L0) → W1 one complete story loop (L1) → W2 chained stages (target L2) → W3 core: API, database, Runner, events → W4 UI, auth, PWA and push → W5 switch: the factory builds itself (target L3), deployment, mutation, UI acceptance → W6 onboarding, multiple providers, improvement.
- **Lot** = one request = one PR (ADR-0016), 3 to 8 stories. A wave is several lots and ends with a **wave review**: promotion criteria checked (ADR-0052), measurements read, plan for the next wave adjusted.
- Specs of a wave may be written before it starts, in the current format, by the means of the current level (by hand at L0, by the spec writer from W1 on). Only its builds wait for the GO that the user signs in the close-out of the wave before ([03-waves.md](../bootstrap/03-waves.md)).
- Plan: `.factory/plan.yaml` (REQ-044); the lot tables of `docs/bootstrap/03-waves.md` are generated from it.

## Consequences
- No UI before W4: the pre-factory is driven from the command line and git (ADR-0005).
- The UI starts on a stable API and design system (ADR-0051).

## Amendments
- Amendment 2026-12-30 (decided by the user, [UN-46](../bootstrap/04-user-needs.md)): the specs of a wave may be written before it starts; until then this decision had them written at its start. The builds of the wave still wait for the signed GO.
