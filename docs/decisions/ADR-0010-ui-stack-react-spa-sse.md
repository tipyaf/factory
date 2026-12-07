# ADR-0010 — UI: React SPA fed by an SSE event stream

- Status: Accepted
- Date: 2026-12-06
- Amended by: ADR-0060

## Decision
- **React + TypeScript + Vite** as an SPA (no SSR: a connected tool behind authentication).
- **Router with typed deep links**: every view (request, stage, artifact) has a shareable URL.
- **Server cache** (TanStack Query style) invalidated in a targeted way by an **SSE stream** of events emitted by the core.
- **Virtualized lists and tables** for large volumes.
- **In-house design system** on accessible primitives (keyboard, screen readers).

## Consequences
- The UI stays an API client (ADR-0006); the core publishes typed events.
- Exact libraries (router, primitives, editor, annotation) chosen and pinned in Phase 1 ter.
- Mockup directions (Phase 1 bis) start from this foundation.
