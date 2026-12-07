# ADR-0030 — Poorly tooled projects: targeted upgrade

- Status: Accepted
- Date: 2026-12-07

## Decision
- Onboarding measures the project's tooling level (tests per area, CI, deployment).
- **Area without tests**: before changing it, the test author writes **characterization tests** (current behavior) on the touched area only. They are protected like TDD tests (ADR-0011). Current behavior that looks wrong becomes a question to the human, not a silent fix.
- **No CI**: onboarding proposes a **minimal CI as a PR**, to be validated. Until it exists, **no automatic merge**: the PR waits for the human.

## Consequences
- Coverage grows where the factory works, without a prior rewrite.
- Characterization cost is measured separately, so comparisons between requests are not skewed.
