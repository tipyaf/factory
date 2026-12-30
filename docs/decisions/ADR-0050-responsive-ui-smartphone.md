# ADR-0050 — Responsive UI, usable on a smartphone

- Status: Accepted
- Date: 2026-12-07
- Amended by: ADR-0061
- Amended: 2026-12-30 (checked widths, one threshold, what "phone" means in W4; below)

## Context
The factory UI (ADR-0049) must also be usable on a smartphone, not only on a desktop screen. This is about the factory's own UI; acceptance of mobile apps built for projects stays an open decision.

## Decision
- **One responsive web app**, no native app. Three layouts from the same components, driven by breakpoints and CSS container queries:
  - **Wide (1280 px and up)**: rail, main area, context panel (ADR-0049). Under 1,600 px the context panel starts collapsed on the board.
  - **Medium (768 to 1279 px)**: rail as icons, context panel as a drawer over the main area, board scrolls sideways.
  - **Narrow (under 768 px)**: bottom tab bar (Inbox, Board, Search, More). The board shows one stage at a time, picked from a sideways-scrolling stage row. A request is stacked: header, stage row, blocking question inline, stage detail, decisions to contest. Documents open full screen. The context panel becomes the Inbox tab; the dock of open requests becomes recent and open requests in Search; the command palette is the Search tab.
- **Fully supported on a phone**: answer blocking questions, contest decisions made without the user, follow progress, read specs and run logs, create a request, approve a production deployment, comment on mockups.
- **Usable but designed for a large screen**: placing annotations on mockups, data pages (tables become cards), administration and configuration editing.
- **Touch rules**: targets of 44 px or more, no action reachable only by hover, safe-area insets respected, text inputs at 16 px or more (no zoom on focus), no horizontal page scroll except inside the board, code blocks and tables.
- **Installable as a PWA**. Web push notifications for blocking questions and deployment approvals, opt-in per user; their wave is set in Phase 1 ter.
- **Checked like any UI**: the factory's own UI acceptance (ADR-0015) runs at three widths, 390, 1024 and 1440 px.

## Consequences
- Every screen is designed narrow-first for the phone-supported tasks above; the design system defines the breakpoints, touch sizes and the three layouts.
- Mockups of new factory screens show the narrow layout next to the wide one.

## Amendments
- Amendment 2026-12-30 (decided by the user: one code for several displays, "desktop, mobile, tablette"; the width is the orchestrator's correction of the same day):
  - **Four checked widths: 390, 768, 1024 and 1440 px.** 768 px is a tablet held upright and the first width of the medium layout; no check covered it. This replaces "three widths" above, and applies wherever a document names the three.
  - **One threshold between narrow and medium: 768 px**, as decided above. No other width switches the layout. A piece may still arrange its own content by the room it has (container queries): the mockups of lot 4.1 needed it for the strip of eight steps, which breaks words when it has less than 840 px.
  - **"Phone" means the display, not remote access.** In W4 the page is reached on the user's Mac only. What this ADR and ADR-0061 say a person can do on a phone describes the screens; reaching the factory from a phone is not planned in W4.
