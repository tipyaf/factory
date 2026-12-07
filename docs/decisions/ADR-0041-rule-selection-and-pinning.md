# ADR-0041 — Deterministic rule selection, rules pinned per request

- Status: Accepted
- Date: 2026-12-07

## Decision
- Rules are selected **by script** from their scope: stage, agent, file globs against predicted or changed files, tags. No LLM.
- **Executable rules are not injected** into prompts; they run as checks (ADR-0022). Agents only receive their IDs and titles.
- Large documents are **chunked and indexed** at import; retrieval by the story's tags and terms (lexical first, embeddings optional).
- The injected set is recorded per run and its size measured.
- **Rule versions are pinned** per request at design validation. A new mandatory version creates a non-blocking question for in-flight requests, unless its owner marks it immediate, in which case affected stories re-run their checks.
