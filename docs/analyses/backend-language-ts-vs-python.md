# Backend language analysis: TypeScript/Node vs Python

Status: analysis supporting a decision (see ADR on backend language). Date: 2026-12-07.

Scope: the factory core (API, workers, scheduler, Runner, gate and measurement scripts) and the pre-factory scripts (ADR-0005). The UI is React + TypeScript (ADR-0010) in every case.

## Key observation
Most deterministic work that saves LLM effort runs **as external processes**: test runners, linters, type checkers, Stryker, secret scanners, git, the project's deployment commands (ADR-0022, ADR-0032). They are called by command line from any language. The core language therefore does **not** restrict which deterministic tools the factory can use; it matters for the tools the factory runs **in-process** and for the code the factory's own agents will write and maintain.

## Criterion 1 — Evolvability (ecosystem, long-term capabilities)
| Need | TypeScript/Node | Python |
|---|---|---|
| Multi-provider LLM library | Vercel AI SDK (many official and community providers, incl. OpenRouter and Ollama; normalized usage with cache-read tokens in recent versions; frequent major versions) | LiteLLM (broadest provider list; reported cache-token cost-accounting bugs), Pydantic AI |
| Vendor agent SDKs | Claude Agent SDK (TS releases track Claude Code first; some features TS-first), OpenAI Agents SDK, GitHub Copilot SDK | Same three SDKs available |
| MCP | Reference SDK | Official SDK |
| Shared types UI ↔ API ↔ SSE events | Native, end to end | Duplicated or generated |
| Team skills (owner is a senior frontend developer) | Strong | Weaker |
| One language for the whole factory | Yes | No (UI stays TS) |

Verdict: **slight TS edge** (one language, shared types); agent ecosystems are now comparable.

## Criterion 2 — Performance
The workload is I/O-bound: waiting for model APIs (seconds per call), test runs and git subprocesses, SSE streams to many UI clients. CPU-heavy parsing is done by native libraries (tree-sitter, ast-grep) available to both. Script startup time differences (tens of milliseconds) are negligible next to model latency.
- Node: event loop designed for many concurrent streams; native async everywhere in the ecosystem.
- Python: asyncio is capable, but the ecosystem mixes sync and async libraries; the GIL is not a bottleneck for I/O-bound work.

Verdict: **not a discriminating criterion**; slight Node edge for streaming and SSE concurrency.

## Criterion 3 — Offloading work from LLMs (deterministic in-process tooling)
| Deterministic task | TypeScript/Node | Python |
|---|---|---|
| Code parsing and symbol index (multi-language) | tree-sitter and ast-grep bindings | tree-sitter and ast-grep bindings |
| Analysis of React/TS mockups and UI (structure comparison, tokens check, ADR-0015) | TypeScript compiler API, Playwright first-class, design-token tooling | Possible, but foreign ecosystem |
| Validating structured agent outputs and checklists | Zod / JSON Schema, shared with UI | Pydantic / JSON Schema |
| Document import (PDF, Word → Markdown) | Younger options (Rust-core converters with Node bindings, TS ports) | Mature (Docling, MarkItDown) |
| Measurement statistics (medians, deviations, before/after) | SQL + small stats code | SQL + pandas/numpy |
| Embeddings and local search (optional) | Via provider/Ollama APIs | Via APIs, plus richer local libraries |
| Type checker as free feedback for agents writing the factory | `tsc --strict`, universal in the ecosystem | pyright/mypy, opt-in and unevenly adopted |
| Mutation testing of the factory itself | Stryker, mature | mutmut / cosmic-ray, less mature |

Verdict: **TS edge** for the UI-related checks, strict typing as deterministic feedback (fewer LLM iterations when agents build the factory), and mutation testing of the factory. **Python edge** for document conversion and advanced statistics, both of which can run as a containerized CLI sidecar called by the core.

## Recommendation
**TypeScript/Node** for the core and scripts, with an explicit escape hatch: any deterministic tool whose best implementation is in Python (e.g. document conversion) runs as a **CLI sidecar container**, called like every other external tool.

Risks: churn in TS agent libraries (major versions); mitigated by keeping the Runner interface (ADR-0004) as the only place that depends on them, and pinning versions.

## Sources (consulted 2026-12-07)
- AI SDK providers and models — https://ai-sdk.dev/docs/foundations/providers-and-models
- OpenRouter provider for the AI SDK — https://github.com/OpenRouterTeam/ai-sdk-provider
- Claude Agent SDK overview — https://code.claude.com/docs/en/agent-sdk/overview
- LiteLLM cache-token cost issue — https://github.com/BerriAI/litellm/issues/27191
- ast-grep napi performance notes — https://ast-grep.github.io/guide/api-usage/performance-tip.html
- Document converters comparison — https://dev.to/dmaxdev/markitdown-vs-docling-vs-marker-pdf-to-markdown-for-llms-571o
