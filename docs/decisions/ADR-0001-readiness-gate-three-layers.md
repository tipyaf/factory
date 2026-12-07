# ADR-0001 — Three-layer "ready for next stage" gate

- Status: Accepted
- Date: 2026-12-06

## Context
We need a reliable way to know a stage has everything it needs before the next one starts, without an agent declaring itself ready out of complacency.

## Decision
Every stage transition goes through three layers:
1. **Producing agent's checklist**: a structured, machine-readable document where every item cites the dossier anchor that answers it, or names what is missing (reasoned refusal).
2. **Deterministic script** (final say): all items covered, anchors exist, no open blocking question, upstream artifacts unchanged since their validation (fingerprint/hash).
3. **Independent verifier**: an agent distinct from the producer (different prompt, ideally a different model) that judges the substance of semantic items.

## Consequences
- Every agent must publish its input contract as a verifiable checklist.
- Extra LLM cost limited to the verifier; form is checked for free.
- An artifact modified after validation invalidates the downstream gate.
