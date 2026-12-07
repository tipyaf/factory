# ADR-0005 — Pre-factory: scripts + headless Claude Code

- Status: Accepted
- Date: 2026-12-06
- Amended by: ADR-0052, ADR-0057

## Context
Inception needs a stable tool to build the factory, without circularity (never build with what is being broken).

## Decision
- The pre-factory (autonomy levels 1 and 2) = **orchestrator and gates as deterministic scripts** + **agents run through headless Claude Code**.
- **State in versioned files in git**, no UI.
- The multi-provider Runner (ADR-0004) **replaces** Claude Code as the engine once proven (criteria defined in Phase 1 ter).

## Consequences
- Fast start; the engine is not the code under construction.
- Measurement from wave 1, using Claude Code's JSONL logs.
- Single provider during bootstrap, accepted.
- Agent playbooks stay engine-independent so they survive the switch.
