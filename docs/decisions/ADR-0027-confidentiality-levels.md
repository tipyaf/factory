# ADR-0027 — Confidentiality: data levels and allowed providers

- Status: Accepted
- Date: 2026-12-07

## Decision
- Every project and every knowledge document has a **level**: public, internal, confidential, restricted. A call's level is the highest of the contents sent.
- Each level lists its **allowed providers** (e.g. restricted = local models or zero-retention contracts), configured by the company administrator.
- The **Runner checks before every call** and refuses a non-allowed provider.
- **Secrets are masked** before sending; they are never exposed to agent text (ADR-0008).

## Consequences
- The rule is enforced by code, not by human attention.
- Refusals are traced; an agent with no allowed model for its level is flagged at configuration time, not mid-run.
- Each provider's retention terms must be verified before allowing it at a level.
