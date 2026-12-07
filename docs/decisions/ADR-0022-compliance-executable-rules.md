# ADR-0022 — Code compliance through executable rules

- Status: Accepted
- Date: 2026-12-07

## Decision
- Every checkable rule (lint, types, static analysis, secrets, vulnerable dependencies, forbidden patterns, conventions) **carries its verification command**.
- Rules are grouped in the project's **stack profile**, fed by the rules base (ADR-0019). They are **not copied** into every story.
- They run on **the story's diff only**, in a few seconds; the dev loop fixes until green.
- **No suppression** (eslint-disable, ignore, type: ignore…) on produced code, and no test exclusion (skip, xfail).
- Rules **not checkable by script** go to the review, which cites the rule applied.

## Consequences
- No LLM compliance agent (ADR-0003, ADR-0017).
- Every refusal names the rule and its source; rule → decision traceability comes for free.
- The project's CI replays these checks on the PR (ADR-0016).
