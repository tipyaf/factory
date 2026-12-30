# ADR-0075 — The component library: atoms, at most ten molecules, and entry rules

- Status: Accepted (2026-12-30)
- Decided by: the user for three points (at most ten molecules, the business pieces that several screens share in a shared folder of the application, and no CSS in the application). The rest follows from them and is technical
- Date: 2026-12-30
- Need: UN-15 ([04-user-needs.md](../bootstrap/04-user-needs.md)); the closed texts of UN-29
- Builds on: ADR-0010, ADR-0015, ADR-0049, ADR-0050, ADR-0068
- Amends: [ADR-0051](ADR-0051-design-system-v1.md) and [ADR-0060](ADR-0060-ui-libraries.md); each file holds its own amendment
- Evidence: [component-library-study.md](../analyses/component-library-study.md)

## Context
The user decided on 2026-12-16 and 2026-12-17 that the interface is built only from one library; that it holds atoms and reusable molecules, with a limit on the molecules; that what is made of library pieces and serves one screen belongs to the application; and that a missing atom is added after checking that it does not exist. The limit and the entry rules were left to a study of proven design systems.

ADR-0051 lists 11 components without separating these classes. Several of them know requests, questions or decisions, and some appear in one place only.

## Decision
1. **Four classes.** An *atom* uses at most one other library piece. A *molecule* uses two or more, imported or received in a named place, and never another molecule. Text, icon and layout atoms are *foundations*: using them does not count. An *application composition* is made of library pieces, has no style of its own, and is local (one view) or shared (several views); the shared ones, such as `QuestionCard` and `RequestCard`, live in one shared folder of the application.
   - *What counts (technical precision, 2026-12-30, found while the mockups of lot 4.1 were drawn)*: the pieces that a molecule **imports or names**, a named place included. Its **free content** does not count: what the caller puts in it belongs to the caller. So `Dialog` may receive a `Field`, and `Section` may receive `ListRow`, although all four are molecules. Without this, no form could be shown in a dialog.
2. **At most 10 molecules.** Real libraries hold 9 to 11 composed pieces for about 40 components, and the W4 screens need 9. When the places are taken, a new molecule enters only if another is merged or moved to the application, or if an amendment of this ADR raises the limit with its evidence. Atoms have no limit; above 50 pieces in total, the close-out of the wave reviews the list.
3. **Entry rules**, in this order:
   1. a validated drawing or a spec needs it now, otherwise nothing is created;
   2. if the index already holds it or a close variant, that one is used;
   3. if existing pieces cannot make it, it is a missing atom;
   4. if one view needs it, it is a local composition;
   5. if its properties need a word of the factory (request, question, decision, stage), it is a shared composition;
   6. if it holds atoms only, does one thing and a place is free, it is a molecule;
   7. it enters only when finished: tokens only, both themes, French and English, every state, keyboard, 390, 768, 1024 and 1440 px, guideline written.
4. **Exit rule.** At each close-out, a piece that no view uses is removed, and a molecule that one view uses moves to the application.
5. **The application has no CSS**: no style file, no `style`, no `className`. Layout pieces are therefore part of the library. The application imports neither `react-aria-components` nor `@codemirror/*`.
6. **A script checks** the class of each piece against its imports, the limit, the imports of the application, the absence of style, the number of views that use each piece, and the factory words in property names. The reviewer checks the need, the duplicates and the single responsibility.

## Classification of the eleven components of ADR-0051

| Before | Now |
|---|---|
| Button, StatusBadge, DetailList | Atoms, kept |
| StageProgress | Atom `SegmentBar`, with a number of segments given as a parameter |
| StageStrip | Molecule `Steps`, which receives its steps as data |
| DecisionRow | Merged into the molecule `ListRow` |
| RequestCard, QuestionCard | Shared compositions of the application |
| Dock, BottomTabs, CommandPalette | Local compositions of the application |

## Alternatives considered
- **No number, only rules.** Closest to Atomic Design, which gives none. Not kept: the user asked for a limit, and a script can check a number.
- **12 to 15 molecules.** Defensible if every component that uses at least one other is counted. Not kept: W4 does not need them, and a free place invites a new piece instead of a reuse.
- **QuestionCard and RequestCard in the library**, since several views use them. Not kept: the library would have to change each time the factory's vocabulary changes.
- **Layout CSS allowed in the application.** Fewer atoms, but the rule "only from this library" could no longer be checked by a script.
- **React Router.** Not kept: OSV lists 26 advisories for it, and it would replace a choice already made without lowering the risk of a compromised package.

## Consequences
- A person or an agent who needs a new piece gets one answer from a short list, and a script refuses most mistakes.
- Lot 4.3 grows: about 33 atoms and 9 molecules, against 11 components drawn today. Its estimate (5 stories for the library; `03-waves.md` adds one for the policy of the page) must be reviewed in its specs.
- The atoms can start after lot 4.2; the molecules wait for the drawings of lot 4.1.
- Shared compositions need their own index in the application, so that they are not created twice.

## Open points
- The exact list of the pieces is confirmed on the drawings that the user validates (lot 4.1). The limit and the rules do not depend on it.
- HYPOTHESIS: the views that use each piece are read from the W4 plan, not from drawings.
- Measured on 2026-12-30 (`.factory/requests/REQ-089/probe.md`, part (b); macOS, Chromium only): that both packages work under the content security policy without an exception is **false** for `style-src 'self'`, and true with a nonce for each page response ([ADR-0068](ADR-0068-security-baseline.md), amendments of 2026-12-30). Three rules of the atoms follow, for lot 4.3:
  - Escape in an editor inside a dialog never loses a draft. Today it closes the dialog, from the completion list and from an editor with nothing open; no repair was tried;
  - a read-only editor uses `EditorState.readOnly` only (`EditorView.editable.of(false)` makes it unreachable by Tab and by click);
  - `CodeView` reads the nonce of the page and gives it to CodeMirror (`EditorView.cspNonce`).
