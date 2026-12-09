# ADR-0046 — Multi-provider library: Vercel AI SDK, confirmed by a wave-1 spike

- Status: Rejected for the MVP (2026-12-09, W1 review, decision 2); to be checked again when a second provider returns (W6)
- Date: 2026-12-07
- Amends: ADR-0004
- Amended by: ADR-0065 (the spike checks the subscription-backed Anthropic engine only)

## Proposal (2026-12-07)
Candidate: **Vercel AI SDK** (TypeScript, official and community providers for Anthropic, OpenAI, OpenRouter, Ollama, normalized usage including cache-read tokens in recent versions). Confirmed by a spike in wave 1 that checks, on each MVP provider: tool calls, streaming, structured output, and per-category token counts (input, cache write, cache read, output) against the provider's own usage figures. If a provider's counts were wrong or missing, the Runner would read that provider's raw usage instead.

## Spike result (2026-12-09)
REQ-013 (lot 1.5) built `packages/spike`; the probe ran against the real `claude` CLI on the user's subscription, model `claude-sonnet-5-5`, through `ai` 7.0.188 and the community provider `ai-sdk-provider-claude-code` 4.4.1 (over Anthropic's `@anthropic-ai/claude-agent-sdk` 0.3.283). Report quoted in [the W1 review, section 4](../bootstrap/reviews/W1.md#4-spike-result-and-adr-0046).
- Streaming: pass. Structured output: pass.
- Tool call: **fail**. The provider ignores AI SDK `tools`: the CLI runs its own tools, and the factory's tools could only be passed as an in-process MCP server (`createAiSdkMcpServer`, `mcpServers`, `allowedTools`).
- Usage: the library reports every category, but the engine's own usage is not exposed by the provider, so the comparison is `absent`.
- The provider knows model aliases only and passed `claude-sonnet-5-5` as a custom model.

## Decision
Taken by the user at the W1 review (decision 2):
- The AI SDK is **not used in the MVP**. With one provider reached through the subscription (ADR-0065), it adds no provider, does not bridge tools without extra plumbing, hides the engine usage that cost caps and measures rely on, and adds a single-maintainer dependency over an official SDK.
- The W3 Runner wraps the **official engine** behind the `Engine` interface: the `claude` CLI, as the kernel does today, or Anthropic's Claude Agent SDK on the same login. Factory tools, if an agent needs them, are an MCP server passed to that engine. ADR-0004's "multi-provider abstraction library" does not apply in the MVP.
- The AI SDK, or another library, is checked again when a second provider comes back (W6, with its own ADR per ADR-0065). `packages/spike` stays as the harness for that check: tool calls through an MCP bridge, and usage against the engine's own figures.

## Consequences
- Usage and cost keep coming from the engine's own result (ADR-0065), as in every W1 run.
- The engine switch of ADR-0057 compares the Runner with headless Claude Code; in the MVP both drive the same official engine.
- ADR-0052's L2 → L3 criterion "Runner spike passed (ADR-0046)" has no library spike to pass in the MVP; the Runner is judged by the A/B replay of ADR-0057. ADR-0052's text is unchanged until that promotion is prepared.
