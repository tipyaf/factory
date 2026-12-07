# ADR-0065 — MVP model provider: Anthropic, through the user's subscription

- Status: Accepted
- Date: 2026-12-07
- Amends: ADR-0045 (allowed providers in the MVP), ADR-0046 (scope of the spike)
- Constrains: ADR-0057 (the Runner)

## Context
ADR-0046 proposes a multi-provider library for the Runner and a wave-1 spike on each MVP provider (Anthropic, OpenAI, OpenRouter, Ollama). At the review of the W1 specs the user chose a single provider for the MVP, reached through their Claude subscription rather than an API key.

## Decision
Taken by the user at the review of the W1 specs (question 6):
- The MVP has **one provider: Anthropic**, reached through the user's **subscription**, by the official `claude` CLI logged in with that subscription. No API key is used: the factory removes `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` from the environment of every engine process, since the CLI prefers them over the subscription login.
- Only the official engine (the `claude` CLI, or an official Anthropic SDK that uses the same login) talks to the model. The factory never extracts the subscription's credentials to call the model API itself.
- Token usage and cost are read from what the engine reports (the CLI's JSON result: `usage` per category, `total_cost_usd`). With a subscription the cost is notional, priced at list prices. The cost caps (REQ-014) and the measures (ADR-0029, ADR-0047) still use it.
- OpenAI, OpenRouter and Ollama are **not in the MVP**. Each one comes back with its own ADR, which records its terms as ADR-0045 requires.
- The spike of ADR-0046 (lot 1.5, REQ-013) now answers a narrower question: can the library drive the subscription-backed engine (tool calls, streaming, structured output), and does it report the engine's usage per category without error?

## Consequences
- The Runner of W3 (ADR-0057) has to go through the subscription-backed engine as well. If the spike shows that the library cannot, ADR-0046 is amended: the Runner wraps the `claude` CLI, or an official SDK on the same login, behind the `Engine` interface.
- Anthropic's terms on automated use of a subscription must be checked and recorded here before W3 builds the Runner on it (same rule as ADR-0045: findings re-checked before each integration).
- Model fallback chains (ADR-0026) hold Anthropic models only until a second provider is added.
