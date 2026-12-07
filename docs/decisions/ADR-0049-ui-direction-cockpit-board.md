# ADR-0049 — UI direction: cockpit board (mix of directions A and C)

- Status: Accepted (layout will evolve once built)
- Date: 2026-12-07

## Context
Phase 1 bis compared three interactive directions for the single-page app: A Cockpit (three panes), B Flow (stage timeline), C Board + sheets. The user chose a mix of A and C.

## Decision
- **Home is a board** (from C): one column per pipeline stage, requests and stories as cards with status color and an eight-segment progress bar; filters for "Waiting on you", "Blocked", "Requests only".
- **Opening a card puts the request in the main area at full width** (from A): stage strip with the eight stages, then the selected stage's detail. No sheet over the board, so long reading keeps its width.
- **Open requests stay in a dock at the bottom** (from C), with the board as the first entry; each can be closed.
- **Context panel on the right** (from A), toggleable, scoped to what is shown: the whole project on the board, one request when a request is open. It holds "Waiting on you", "Decided without you" (with Contest) and the document reader.
- **Global views in a left rail and a command palette** (from A).
- Direction B is not kept; its vertical timeline may return as a stage-history view inside a request if annotations ask for it.

## Consequences
- The board needs about 1,100 px for eight columns: under 1,600 px the context panel starts collapsed on the board view. Smaller screens follow ADR-0050 (responsive, smartphone).
- Two main-area modes (board, request) share one route scheme: `/board`, `/requests/:id/:stage` (ADR-0010 deep links).
- Design principles and the first design system are written from this direction.
- The layout is a starting point: it is revised from real use once built (usability analytics, ADR-0044).
