---
format: 1
id: REQ-013
type: feature
title: Spike on the library, over the subscription-backed engine
wave: W1
components: [spike]
rules: [CODE-001, CODE-002, CODE-003, CODE-004, TST-001, TST-002, TST-004, TST-005]
---
## Need
ADR-0046 proposes the Vercel AI SDK for the Runner (W3) and asks a wave-1 spike to check it. ADR-0065 limits the MVP to one provider, Anthropic, reached through the user's subscription by the official `claude` CLI, without an API key. The spike therefore checks one thing: can the library drive that subscription-backed engine, with tool calls, streaming and structured output, and does it report the engine's token usage per category (input, cache write, cache read, output) without error? The L2 → L3 promotion requires the Runner spike to pass (ADR-0052). This lot builds a small probe and its report; a human then runs it on their logged-in machine and accepts or amends ADR-0046. Lot 1.5, run after lot 1.4.

## Scope
- Normalized token usage and its comparison, per category.
- Reading the usage the engine reports in its JSON result.
- The four probe scenarios on one model, through the library.
- The engine's environment without API credentials.
- `pnpm probe`: runs the scenarios when the engine is installed, and writes a report.

## Out of scope
- The Runner itself (W3).
- OpenAI, OpenRouter, Ollama (ADR-0065: not in the MVP) and GitHub Copilot (ADR-0045).
- Calling the model API directly with an API key or with credentials taken from the subscription (ADR-0065).
- Deciding ADR-0046: done by a human from the report, outside the story loop.

## Stories
- S-1 — Compare token usage per category
- S-2 — Read the usage the engine reports
- S-3 — The probe scenarios
- S-4 — The probe command and its report

## Notes
Component `spike`, package `packages/spike`. **Set up by hand before the first story runs**, since agents cannot add dependencies: `packages/spike/package.json` (private, `type: module`, a `probe` script running `src/cli.ts`, a `test` folder following the kernel's layout), `tsconfig.json` extending `tsconfig.base.json`, and pinned dependencies installed: `ai`, a provider package of the library that drives the `claude` CLI on its own login (a community provider; the setup checks that one exists for the pinned `ai` version and records its name), and `zod`. If no such provider exists, the setup stops here and the finding goes straight to ADR-0046: the lot is not run. The setup commit records the versions; the ADR-0046 update cites them. The agents read the installed library's type definitions under `node_modules` for its API. Tests never call the engine: they use the library's mock language model, a fake `claude` command, and engine results in the CLI's JSON format (the kernel's `packages/kernel/test/fixtures/claude-code/success-2.1.307.jsonl` is one). `packages/spike/src/compare/` is the component's `business_logic` folder; `src/providers/` and `src/cli.ts` are `io`. The model ID and the engine command are read from `packages/spike/probe.yaml` (`engine.model`, `engine.command`, default `claude`), written by hand with the setup. Run order: after lot 1.4 (decision 8 of the W1 specs review), so that its state records do not conflict with another lot's.
