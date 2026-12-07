---
format: 1
id: REQ-013
type: feature
title: Spike on the multi-provider library
wave: W1
components: [spike]
rules: [CODE-001, CODE-002, CODE-003, CODE-004, TST-001, TST-002, TST-004, TST-005]
---
## Need
ADR-0046 proposes the Vercel AI SDK for the Runner (W3) and asks a wave-1 spike to check it on each MVP provider: tool calls, streaming, structured output, and token counts per category (input, cache write, cache read, output) against the provider's own usage figures. The L2 → L3 promotion requires the Runner spike to pass (ADR-0052). This lot builds a small probe and its report; a human then runs it with real credentials and accepts or amends ADR-0046. Lot 1.5, independent of the other W1 lots.

## Scope
- Normalized token usage and its comparison, per category.
- Reading each provider's raw usage: Anthropic, OpenAI, OpenRouter, Ollama.
- The four probe scenarios on one model, through the library.
- `pnpm probe`: runs the scenarios on every provider that has credentials and writes a report.

## Out of scope
- The Runner itself (W3).
- GitHub Copilot (ADR-0045: not in the MVP).
- Deciding ADR-0046: done by a human from the report, outside the story loop.

## Stories
- S-1 — Compare token usage per category
- S-2 — Read each provider's raw usage
- S-3 — The probe scenarios
- S-4 — The probe command and its report

## Notes
Component `spike`, package `packages/spike`. **Set up by hand before the first story runs**, since agents cannot add dependencies: `packages/spike/package.json` (private, `type: module`, a `probe` script running `src/cli.ts`, a `test` folder following the kernel's layout), `tsconfig.json` extending `tsconfig.base.json`, and pinned dependencies installed: `ai`, the provider packages for Anthropic, OpenAI, OpenRouter and Ollama compatible with that `ai` version, and `zod`. The setup commit records the versions; the ADR-0046 update cites them. The agents read the installed library's type definitions under `node_modules` for its API. Tests never call a provider: they use the library's mock language model and recorded response bodies written in the provider's documented format. `packages/spike/src/compare/` is the component's `business_logic` folder; `src/providers/` and `src/cli.ts` are `io`. The model IDs per provider are read from `packages/spike/probe.yaml` (`providers.<name>.model`), written by hand with the setup.
