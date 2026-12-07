# ADR-0038 — Backend in TypeScript/Node, Python only as CLI sidecars

- Status: Accepted
- Date: 2026-12-07

## Context
Analysis: [backend-language-ts-vs-python](../analyses/backend-language-ts-vs-python.md). Criteria: evolvability, performance, offloading work from LLMs.

## Decision
- Core (API, workers, scheduler, Runner) and all factory scripts, including pre-factory scripts, in **strict TypeScript on Node**.
- A deterministic tool whose best implementation is in another language (e.g. document conversion) runs as a **CLI sidecar container**, called like any external tool.

## Consequences
- One language from UI to scripts; shared types for API and SSE events.
- `tsc --strict` and Stryker give deterministic feedback to the agents that build the factory.
- Agent-library churn is contained behind the Runner interface (ADR-0004); versions pinned.
