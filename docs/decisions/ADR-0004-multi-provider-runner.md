# ADR-0004 — In-house Runner on a multi-provider library

- Status: Accepted
- Date: 2026-12-06
- Amended by: ADR-0046 (MVP: the Runner wraps the official engine, no multi-provider library until a second provider returns)

## Context
The factory must run agents on several providers (local such as Ollama, Anthropic, OpenAI, OpenRouter, possibly Copilot), control their context and measure their consumption uniformly.

## Decision
- A single **Runner** interface, owned by the factory.
- A **minimal in-house agent loop** (file, shell and search tools, sandboxed) built on a **multi-provider abstraction library**, chosen after verification (tool calls, streaming, per-category token counts, caching).
- **Optional adapter** to an external harness (e.g. Claude Agent SDK) for the dev loop if its quality justifies it.
- Each agent **declares its required capabilities** (tool calls, context size, quality level); the factory rejects or flags an unsuitable model.

## Consequences
- Measurement and rule injection are identical whatever the provider.
- Each provider's terms of use (Copilot and OpenRouter in particular) must be verified before integration, not assumed.
- Cost: writing and maintaining the agent loop.
