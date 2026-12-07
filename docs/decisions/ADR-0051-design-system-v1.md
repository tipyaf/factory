# ADR-0051 — Design principles and first design system

- Status: Accepted
- Date: 2026-12-07

## Context
ADR-0049 set the layout (cockpit board) and ADR-0050 the responsive behaviour. The factory UI needs one set of principles, tokens and components before wave 1 builds any screen.

## Decision
- The design system lives in `docs/design-system/`: `README.md` (principles, content rules, foundations, layout, interaction, accessibility), `tokens.json` (colours in light and dark, type, spacing, radius, shadow, sizes, breakpoints, z-index) and `components/` (one guideline per component and `components.css`, classes prefixed `fx-`). A browsable copy with live previews is kept as a design-system artifact; the repository is the source of truth.
- Six principles: status first and everything else quiet; one place to look; the human is asked, never chased; every decision visible and contestable; fast and calm for long days; same words everywhere.
- Colour is spent only on status (five fixed states) and on one action colour. Status is never shown by colour alone: a label always, and a different dot shape per state.
- Light and dark themes are both first class; every text pair meets 4.5:1 and every control border 3:1 in both (checked when the tokens were written).
- Inter for the interface, system mono for code; dense 13px text on desktop, 15px on phones, 15/24 for long documents.
- First components: Button, StatusBadge, StageProgress, StageStrip (tiles and chips), RequestCard, QuestionCard, DecisionRow, DetailList, Dock, BottomTabs, CommandPalette.
- Screens use only tokens and these classes; the factory's own UI acceptance (ADR-0015) checks it.

## Consequences
- The mockups' coloured side borders on cards are replaced by the StatusBadge; on dark theme, text on the accent colour uses `accent-ink` (dark), not white.
- Not yet covered: icon set, data tables, forms, the mockup viewer with annotations, charts, notifications and per-view empty and error states. Each is added when the first screen needs it, through the normal request pipeline once the factory builds itself.
