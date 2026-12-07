# ADR-0046 — Multi-provider library: Vercel AI SDK, confirmed by a wave-1 spike

- Status: Proposed
- Date: 2026-12-07
- Amends: ADR-0004
- Amended by: ADR-0065 (the spike checks the subscription-backed Anthropic engine only)

## Decision
Candidate: **Vercel AI SDK** (TypeScript, official and community providers for Anthropic, OpenAI, OpenRouter, Ollama, normalized usage including cache-read tokens in recent versions). Confirmed by a spike in wave 1 that checks, on each MVP provider: tool calls, streaming, structured output, and per-category token counts (input, cache write, cache read, output) against the provider's own usage figures.

## Consequences
If a provider's counts are wrong or missing, the Runner reads that provider's raw usage instead. Only the Runner depends on the library.
