# Factory

The interface people use eight hours a day to steer the software factory: requests come in, agents and scripts move them through eight stages, humans design, answer and decide. This design system serves that one app (web, tablet, phone). It follows ADR-0049 (cockpit board) and ADR-0050 (responsive, smartphone).

This is the first version. It is built from the validated mockups and will change from real use once the UI exists.

## Principles

1. **Status first, everything else quiet.** Colour is spent on status and on the one action colour, nothing else. A person scanning the board sees what is blocked or waiting on them before anything else.
2. **One place to look.** The board is home; a request opens at full width; the context panel says what needs you, for what is on screen. Nothing important lives only in a toast or a hover.
3. **The human is asked, never chased.** A question always carries a recommended answer and its reason, and can be answered in one tap, from the board, the request, the inbox or a phone.
4. **Every decision is visible and contestable.** What the factory decided without the user is listed next to the rule it used, with a Contest action.
5. **Fast and calm for long days.** Instant navigation, live updates without reloading, no animation without purpose, light and dark themes of equal quality, dense on desktop, comfortable on touch.
6. **Same words everywhere.** One status vocabulary, one name per thing, across board, request, inbox, notifications and logs.

## Content fundamentals

- **Voice**: plain, short, factual. Say what happened and what is next: "S-3 stopped: AC-4 contradicts FIN-007. Resumes when you answer."
- **Status vocabulary** (exact words, translated as a set): Done, Running, Waiting on you, Blocked, Not started.
- **Stage names** (exact): Design, Breakdown, Architecture, Specs, Build, Acceptance, PR & CI, Deploy.
- **Ids** are shown as written by the factory: `REQ-142`, `S-3`, `FIN-007`, `ADR-0049`. Meta lines join parts with a middle dot: `REQ-142 · Feature · $4.10`.
- **Questions**: one sentence for the question, one for why it is asked, then "Recommended: … (reason)".
- **Buttons** name the result: "Answer", "Contest", "Open mockups", "Per total (recommended)". No "OK", no "Submit".
- **Numbers** carry units and context: "412 of 980 tests", "$2.35", "loop 3".
- **Empty states** say what will fill the space: "Nothing waiting on you here."
- **Language**: each user picks the display language. Strings live in message catalogues, never in components. Layouts allow 30 % longer text. Dates, numbers and currency use the user's locale. Specs and ids stay in English.

## Visual foundations

### Colour
- Neutrals: `surface-page` behind everything, `surface-panel` for regions and cards, `surface-raised` for overlays. Regions are separated by `line` hairlines, not by shadows or tints.
- `accent` is the only action colour: primary button, link, current stage, selected tab. `accent-soft` marks the selected row, chip or view.
- Status colours (`status-done`, `status-running`, `status-waiting`, `status-blocked`, `status-todo`) appear only on status marks: dots, progress segments, stage tile bars, status labels.
- **Never colour alone**: every status mark has its label next to it, and the dot shape differs per status (see StatusBadge). Waiting (orange) and blocked (red) also differ in lightness.
- Both themes are first class. Every text pair meets 4.5:1 and every control border 3:1 in light and dark. On `accent`, text uses `accent-ink` (white in light, near-black in dark).

### Type
- Inter for the interface, the system mono stack for code. Weights 400, 500, 600 only.
- Desktop is dense: `text-body` 13/20. Phones use `text-body-touch` 15/22 and 16px inputs (no zoom on focus). Long documents use `text-reading` 15/24, at most 72 characters per line.
- Titles are short; one `text-title-lg` per screen.

### Space, radius, elevation
- 4px grid: `space-1` to `space-8`.
- Radii grow with the size of the thing: controls `radius-sm`, cards `radius-md`, sections and columns `radius-lg`, dialogs `radius-xl`, chips `radius-pill`.
- Borders, not shadows. `shadow-overlay` only for things above the page (palette, drawer, menu), always with `surface-raised`.

### Motion
- 120 ms for hover and press feedback, 160 ms for drawers and the palette, ease-out. No motion on data changes beyond a short highlight of the changed item.
- `prefers-reduced-motion`: no transitions at all.

## Layout

| Layout | Width | Shell |
|---|---|---|
| Wide | from `bp-wide` (1280px) | Header, rail (`rail-width`), main area, context panel (`panel-width`). Below `bp-panel-auto` the panel starts collapsed on the board. |
| Medium | `bp-medium` to `bp-wide` | Header, icon rail, main area. Context panel is a drawer (`z-drawer`). |
| Narrow | under `bp-medium` (768px) | Header, content, bottom tab bar (`tab-bar-height`): Inbox, Board, Search, More. |

- **Board**: eight columns, one per stage (`board-column-min`); scrolls sideways when narrower. On phones, one stage at a time from a sideways-scrolling stage row.
- **Request view**: header (meta line, title), StageStrip, stage detail. On phones the blocking question comes first, inline.
- **Dock**: open requests at the bottom of the main area (`dock-height`); on phones it becomes "recent and open" in Search.
- **Context panel**: scoped to what is on screen (whole project on the board, one request in a request). On phones it is the Inbox tab.
- Only the board, code blocks and tables scroll sideways. Nothing else does.

## Interaction

- Every view has a deep link; back and forward work. State survives a reload.
- Command palette (Cmd/Ctrl K) reaches every request, story, rule, run and command. On phones it is the Search tab.
- Keyboard shortcuts for frequent actions, shown in the palette next to each command.
- Actions answer at once (optimistic), then reconcile with the live update from the server (SSE).
- Destructive or outward actions (production deployment approval, contest) confirm in a dialog that names the effect.

## Accessibility

- WCAG 2.2 AA in both themes. Focus visible on every element: `focus-ring`, 2px outline, 2px offset.
- Touch targets at least `touch-target` (44px) on the narrow layout; no action reachable only by hover; safe-area insets respected.
- Landmarks: header, nav (rail, tabs, dock), main, aside (context panel). Stage strips are ordered lists with `aria-current="step"`.
- Status is text, not colour: screen readers hear "Build, Blocked".

## Iconography

No icon set yet: the first version uses text labels everywhere. When icons are added: one outline set, 16px on desktop and 20px on phones, always paired with a text label except in the bottom tab bar (where the label sits under the icon).

## Using this system

Since 2026-12-30, [ADR-0075](../decisions/ADR-0075-component-library.md) says what the library holds and that a screen uses only its pieces. Lot 4.3 brings this page and the component guidelines up to date with it.

- Tokens are CSS custom properties named after the tokens (`var(--surface-panel)`, `var(--space-3)`); switch theme with `data-theme="dark"` on the root.
- `components/components.css` (in the artifact copy: `components/bundle.css`) holds the component classes, prefixed `fx-`. Each component's README says its markup and states.
- The factory's own UI acceptance (ADR-0015) checks that screens use only these tokens and classes, at 390, 768, 1024 and 1440px.

## Known gaps (next versions)

- Icon set; data tables; forms and validation; the mockup viewer with annotations; charts for measurement pages; toasts and notification centre; empty and error states per view.
