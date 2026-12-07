# ADR-0048 — Consultation requests and project index

- Status: Accepted
- Date: 2026-12-07

## Decision
- Consultation requests cover: progress, technical questions on existing features, feature history, **impact of a change without creating a request**, rules applicable to an item, **decisions made without the user** over a period, **why a story failed**, **cost** of a request or sprint. Known questions are answered by database queries without an LLM.
- A **project index** is maintained by scripts after every delivery: specs and ADR index, request and decision history, code symbol index (parser-based), test → AC → spec map, git history per file. Agents query it instead of exploring the repository. Embeddings are optional, not in the MVP.
