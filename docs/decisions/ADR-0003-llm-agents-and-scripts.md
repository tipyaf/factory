# ADR-0003 — About a dozen LLM agents, everything else in deterministic scripts

- Status: Accepted
- Date: 2026-12-06

## Context
The initial list had ~18 agent roles. Part of them is mechanical logic, not judgment.

## Decision
- **Deterministic scripts, not LLM agents**: scheduler, CI/release, deployment, measurement and alerts (collection and detection), mechanical compliance (lint, tests, secrets, dependencies, test-weakening detection), gate script (ADR-0001).
- **Merges**: triage + consultation → one "intake" agent; existing-code analyst + impact analysis → one agent.
- **LLM agents (provisional list, finalized by the agent sheets in Phase 1)**: intake, existing-code/impact analyst, domain, product, UX/mockups, breakdown, architect, specs & AC, test author (ADR-0011), dev, acceptance testing, code & security review, independent gate verifier, onboarding, performance diagnosis.

## Consequences
- Principle: use a script whenever a script is enough; LLMs are reserved for judgment.
- Each agent sheet states what it delegates to scripts.
