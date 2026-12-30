# ADR-0075 — The component library: atoms, at most ten molecules, and entry rules

- Status: Proposed (lot 4.0; the user decides)
- Date: 2026-12-30
- Need: UN-15 ([04-user-needs.md](../bootstrap/04-user-needs.md)); the closed texts of UN-29
- Builds on: ADR-0010, ADR-0015, ADR-0049, ADR-0050, ADR-0068
- Changes, once accepted: [ADR-0051](ADR-0051-design-system-v1.md) and [ADR-0060](ADR-0060-ui-libraries.md), by the amendments below. Neither file is edited before that.
- Evidence: [component-library-study.md](../analyses/component-library-study.md)

## Context
The user decided on 2026-12-16 and 2026-12-17 that the interface is built only from one library; that it holds atoms and reusable molecules, with a limit on the molecules; that what is made of library pieces and serves one screen belongs to the application; and that a missing atom is added after checking that it does not exist. The limit and the entry rules were left to a study of proven design systems.

ADR-0051 lists 11 components without separating these classes. Several of them know requests, questions or decisions, and some appear in one place only.

## Decision (proposed)
1. **Four classes.** An *atom* uses at most one other library piece. A *molecule* uses two or more, imported or received in a named place, and never another molecule. Text, icon and layout atoms are *foundations*: using them does not count. An *application composition* is made of library pieces, has no style of its own, and is local (one view) or shared (several views).
2. **At most 10 molecules.** Real libraries hold 9 to 11 composed pieces for about 40 components, and the W4 screens need 9. When the places are taken, a new molecule enters only if another is merged or moved to the application, or if an amendment of this ADR raises the limit with its evidence. Atoms have no limit; above 50 pieces in total, the close-out of the wave reviews the list.
3. **Entry rules**, in this order:
   1. a validated drawing or a spec needs it now, otherwise nothing is created;
   2. if the index already holds it or a close variant, that one is used;
   3. if existing pieces cannot make it, it is a missing atom;
   4. if one view needs it, it is a local composition;
   5. if its properties need a word of the factory (request, question, decision, stage), it is a shared composition;
   6. if it holds atoms only, does one thing and a place is free, it is a molecule;
   7. it enters only when finished: tokens only, both themes, French and English, every state, keyboard, 390, 1024 and 1440 px, guideline written.
4. **Exit rule.** At each close-out, a piece that no view uses is removed, and a molecule that one view uses moves to the application.
5. **The application has no CSS**: no style file, no `style`, no `className`. Layout pieces are therefore part of the library. The application imports neither `react-aria-components` nor `@codemirror/*`.
6. **A script checks** the class of each piece against its imports, the limit, the imports of the application, the absence of style, the number of views that use each piece, and the factory words in property names. The reviewer checks the need, the duplicates and the single responsibility.

## Amendments proposed (not applied)
### To ADR-0051, dated 2026-12-30
- The line "First components" is replaced by the classification below. The index of `docs/design-system/components/` becomes the only list.

| Today | Becomes |
|---|---|
| Button, StatusBadge, DetailList | Atoms, kept |
| StageProgress | Atom `SegmentBar`, with a number of segments given as a parameter |
| StageStrip | Molecule `Steps`, which receives its steps as data |
| DecisionRow | Merged into the molecule `ListRow` |
| RequestCard, QuestionCard | Shared compositions of the application |
| Dock, BottomTabs, CommandPalette | Local compositions of the application |

- "Screens use only tokens and these classes" becomes "screens use only library pieces; only the library uses tokens and classes".
- The gaps are closed in lot 4.3 for icons, tables, forms, notifications and empty and error states: molecules `Field`, `Dialog`, `Notice`, `EmptyState`, `DataTable`, `SearchList`, `Section`, and the atoms listed in the study. The list is confirmed on the drawings of lot 4.1. The mockup viewer stays in W5; charts come with the first screen that needs one.
- The guidelines of the compositions leave `docs/design-system/components/` when the application holds them.

### To ADR-0060, dated 2026-12-30
- **React Aria Components**: kept, imported by the library only. Its Toast is not used while it is marked unstable.
- **CodeMirror 6**: kept, for source text, editing and differences only, behind the atom `CodeView`. Formatted reading of a document (`DocumentView`) needs a reader and a sanitizer, proposed in lot 4.12 by the tool-selection rule.
- **TanStack Query**: kept.
- **TanStack Router**: kept, on two conditions, because malware was published in two of its versions on 2026-05-11: `blockExoticSubdeps: true` is set in `pnpm-workspace.yaml` before any interface package is installed, and all routes stay in one table that the library does not know.
- **Icons**: the drawings needed are copied from Lucide into the library with their licence notices; no icon package.
- **No package** for tables, forms or the catalogue of texts.
- **Content security policy**: a probe in lot 4.2 proves that React Aria and CodeMirror work under `style-src 'self'`, with a nonce or a shadow root if needed. An exception follows SEC-064.

## Alternatives considered
- **No number, only rules.** Closest to Atomic Design, which gives none. Not kept: the user asked for a limit, and a script can check a number.
- **12 to 15 molecules.** Defensible if every component that uses at least one other is counted. Not proposed: W4 does not need them, and a free place invites a new piece instead of a reuse.
- **QuestionCard and RequestCard in the library**, since several views use them. Not proposed: the library would have to change each time the factory's vocabulary changes.
- **Layout CSS allowed in the application.** Fewer atoms, but the rule "only from this library" could no longer be checked by a script.
- **React Router.** Not proposed: OSV lists 26 advisories for it, and it would replace a choice already made without lowering the risk of a compromised package.

## Consequences
- A person or an agent who needs a new piece gets one answer from a short list, and a script refuses most mistakes.
- Lot 4.3 grows: about 33 atoms and 9 molecules, against 11 components drawn today. Its estimate (5 stories) must be reviewed in its specs.
- The atoms can start after lot 4.2; the molecules wait for the drawings of lot 4.1.
- Shared compositions need their own index in the application, so that they are not created twice.

## Open points
- The user's answers: the limit, the place of the shared compositions, the application without CSS, TanStack Router, the icons.
- HYPOTHESIS: the views that use each piece are read from the W4 plan, not from drawings.
- HYPOTHESIS: both packages work under the content security policy without an exception.
