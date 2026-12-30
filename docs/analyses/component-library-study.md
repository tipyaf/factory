---
consumer: ADR-0075, then the W4 interface specs (lots 4.1, 4.2, 4.3 and every screen)
expires: when the library of lot 4.3 is built and its index replaces section 6
---
# What the component library may hold

Study of lot 4.0 (UN-15), read on 2026-12-30. It proposed; the decision taken the same day is [ADR-0075](../decisions/ADR-0075-component-library.md), accepted. Where the two differ, the ADR holds: it says that the free content of a molecule does not count.

Already decided by the user and not discussed here: the interface is built only from this library; the library holds atoms and reusable molecules, with a limit on the molecules; what is made of library pieces and serves one screen belongs to the application; before creating a piece, one checks that it does not exist; a missing atom is added.

A statement marked **HYPOTHESIS** was not checked. Lot numbers above 4.0 come from the proposed plan of W4 (branch `claude/w4-plan`, not merged on that date). Every figure about a public system is the state of its page or code on 2026-12-30.

## 1. Result

- **Limit proposed: 10 molecules.** W4 needs 9 of them. Atoms have no limit, only entry rules.
- **The 11 components of today**: 4 become atoms, 1 becomes a molecule, 5 become compositions of the application, 1 is merged. None is removed without a successor.
- **The library expected for W4**: 33 atoms (4 exist, 29 are missing) and 9 molecules (1 exists as a drawing, 1 replaces a merged piece, 7 are missing).
- **The biggest gap is not in the list of known gaps**: without layout pieces, the application would have to write its own CSS, and "only from this library" could not be checked.
- **Packages of [ADR-0060](../decisions/ADR-0060-ui-libraries.md)**: all four can stay. TanStack Router had a malware incident in May 2026, so it stays only with one more protection. CodeMirror and React Aria both insert `<style>` elements, which our content security policy refuses: a probe is needed in lot 4.2.

## 2. What each source says

### Atomic Design
| Source | What it says | What it does not say |
|---|---|---|
| [Atomic Design, chapter 2](https://atomicdesign.bradfrost.com/chapter-2/) | An atom stops working if it is split further (label, input, button). A molecule is a small group of atoms that works as one unit and has a single responsibility. An organism is a larger section, made of molecules, atoms or other organisms, and it can be reused too. The five levels are a way of thinking, not steps to follow in order, and other names are allowed | No maximum number, at any level |
| [Atomic web design](https://bradfrost.com/blog/post/atomic-web-design/) (2013) | Same levels. Molecules are fairly simple combinations built for reuse. Colours and fonts count as atoms there | No maximum number |
| [Why the labels don't matter](https://www.qt.io/blog/atomic-design-systems-why-the-labels-dont-matter) (Qt, 2025, updated 2026) | What lasts is building large pieces from small reusable ones, not the chemistry names. Use names that say the purpose, put design tokens underneath, build a piece once, assemble new features from existing pieces | No maximum number, no entry rule |

Consequence: the limit cannot be cited from Atomic Design. It has to be derived from real systems (section 4).

### Public design systems
**IBM Carbon.** The [component page](https://carbondesignsystem.com/components/overview/components/) shows 41 components. The [pattern page](https://carbondesignsystem.com/patterns/overview/) lists 14 patterns and separates them clearly: a component is coded and ready to import, a pattern describes ways to meet a need with several components. For a new component, the [lifecycle page](https://www.carbondesignsystem.com/getting-started/contributing/product-development-lifecycle) asks whether it is useful to many teams, whether it repeats something, and, if so, for proof that it is better; it later asks for 5 to 8 teams to try it. Experiments live apart, in [Carbon Labs](https://www.carbondesignsystem.com/getting-started/contributing/carbon-labs). A component is finished only when its [checklist](https://carbondesignsystem.com/contributing/component-checklist/) is complete (design, code, tests, design kit).

**GOV.UK Design System.** 37 [components](https://design-system.service.gov.uk/components/) and 30 [patterns](https://design-system.service.gov.uk/patterns/). A component is a reusable part of an interface; a pattern is a solution for a task or a type of page and often uses several components. Its [criteria](https://design-system.service.gov.uk/community/contribution-criteria/) are the clearest found. To be proposed, a piece must be useful (evidence that many services need it) and unique (it repeats nothing, or it is proved better than what it replaces). To be published, it must be usable (tested with people, including people with disabilities), consistent (it reuses existing styles and components) and versatile (it works in different services, browsers and assistive tools).

**Shopify Polaris.** The React version is [archived](https://github.com/Shopify/polaris-react) and no longer maintained; web components replaced it. The [current list](https://shopify.dev/docs/api/app-home/polaris-web-components) has 50 components, plus 4 for analytics in another library. [Patterns](https://shopify.dev/docs/api/app-home/patterns) are apart: 4 templates (full pages) and 10 compositions (small groups of components for one task, for example a resource list or a setup guide). The pages read give no rule for accepting a new component.

**Atlassian.** The [component page](https://atlassian.design/components) shows 58 interface components, 13 layout and text primitives (box, stack, inline, grid, text and others), and 18 entries that are libraries, tools or deprecated pieces. The primitives are the base on which the components are built. The [contribution page](https://atlassian.design/contribution) accepts fixes and small additions such as an icon, and for now may refuse new components and patterns. Its [release phases](https://atlassian.design/release-phases) say that a stable piece is never removed without an announced period of deprecation. The pattern page of that site now leads elsewhere, so no pattern count is given.

**Material 3.** The [component page](https://m3.material.io/components) shows 36 components, sorted by purpose (action, containment, communication, navigation, selection, text input), not by size. No rule for accepting a component was found on the pages read. The web implementation, [material-web](https://github.com/material-components/material-web), is in maintenance mode.

### Comparison
| System | Components | Larger compositions, kept apart | Base and composed pieces separated how | Rule for a new component |
|---|---|---|---|---|
| Carbon | 41 | 14 patterns (guidance) | Coded and importable, or guidance | Useful to many, not a repetition, 5 to 8 teams try it, full checklist |
| GOV.UK | 37 | 30 patterns (guidance) | Part of an interface, or solution for a task | Useful, unique, then usable, consistent, versatile |
| Polaris | 50 (+ 4 analytics) | 10 compositions, 4 page templates | Component, composition, template | Not found |
| Atlassian | 58, on 13 primitives | Not found | Primitives, then components | New components may be refused for now |
| Material 3 | 36 | Not found | By purpose only | Not found |

Three facts come back:
1. **The complete systems stay between 36 and 58 components**, although they serve far more screens than ours will.
2. **Carbon, GOV.UK and Polaris keep the solution for a task or a page outside the component list.** This is the border the user already chose between the library and the application.
3. **Where an entry rule exists, it starts with the same two questions**: who needs it, and does it already exist.

## 3. How many components of a real library are composed

No system publishes this number, so it was measured in the public code of the two systems whose source could be read: for each documented component, how many **other components** of the same library its code imports.

| Library (commit) | Components | Import two or more others | Share |
|---|---|---|---|
| [govuk-frontend](https://github.com/alphagov/govuk-frontend) (`62070ee734`) | 39 in the code | 9: character count, checkboxes, date input, file upload, input, password input, radios, select, textarea | 23 % |
| [Carbon React](https://github.com/carbon-design-system/carbon) (`0498705816`) | 41 documented | 9: AI label, code snippet, data table, file uploader, menu buttons, modal, search, tag, text input | 22 % |
| The same, counting the AI label that decorates other components | 41 | 11 (also multiselect and tile) | 27 % |

Polaris gives a third point of another kind: 10 compositions beside 50 components, 17 % of the total.

Limits of this measure:
- Two code bases are a small sample.
- Sub-pieces of Carbon were counted with their parent (an overflow menu is a menu).
- An import does not see a piece that receives others as content. Counting components that import **at least one** other gives higher figures: 15 of 39 for GOV.UK, 27 of 41 for Carbon (22 without the AI label).
- The number of composed pieces does not prove quality. It shows what a maintained library lives with.

## 4. The limit on molecules

Three separate calculations lead to nearly the same number.

| Calculation | Result |
|---|---|
| Composed pieces counted in real libraries | 9 (GOV.UK), 9 to 11 (Carbon), 10 (Polaris) |
| Their share (17 to 27 %) applied to the 42 pieces expected for W4 | 7 to 11 |
| Molecules that the W4 screens need, one by one (section 6) | 9 |

**Proposal: 10.** It is in the measured range and leaves one free place after W4. The need alone would give 9, with no margin: the first forgotten piece would already break the rule. Our definition (section 5) also counts pieces that receive others as content, so 10 is a little stricter for us than for the systems measured.

What the limit does:
- When the ten places are taken, a new molecule enters only if another one is merged, is moved to the application, or if an amendment of ADR-0075 raises the limit with its evidence.
- Atoms have no limit, because the user's decision is that a missing atom is added. A **signal**, not a limit: above 50 pieces in total, the close-out of the wave reviews the list. Four of the five systems have 50 components or fewer.

Any value from 9 to 11 can be defended with these data. A value of 12 to 15 needs the wider count; it gives more freedom and less pressure to reuse.

## 5. Entry rules

### The classes, defined so that a script can count
- **Foundation**: an atom for text, icon or layout. It is an atom, but using it does not count as composition (nearly every piece uses them).
- **Atom**: uses at most one other library piece, foundations not counted.
- **Molecule**: uses two or more other library pieces, imported or received in a named place, foundations not counted. It holds atoms only, never another molecule.
- **Application composition**: made of library pieces only, with no style of its own. It is *local* (one view) or *shared* (several views).

The factory's five statuses are part of the design system ([ADR-0051](../decisions/ADR-0051-design-system-v1.md)), so `StatusBadge` may know them. No other library piece knows a word of the factory such as request, question, decision or stage.

### The decision list
Ask in this order; stop at the first answer that ends the list.

| # | Question | If the answer is no | If yes | Taken from |
|---|---|---|---|---|
| 1 | Does a validated drawing or a spec need it now? | Stop: nothing is created | Go on | GOV.UK (useful), Carbon |
| 2 | Does the index of the library already hold it, or a variant of it? | Go on | Stop: use it, or add the variant | GOV.UK (unique), Carbon |
| 3 | Can existing pieces be composed to make it? | It is a missing **atom**: go to 7 | Go on | The user's decision |
| 4 | Do two or more views need it? | **Local composition**, in the application | Go on | The user's decision ("one screen") |
| 5 | Can its properties be described without any word of the factory? | **Shared composition**, in the application | Go on | GOV.UK (versatile) |
| 6 | Does it hold atoms only, do one thing, and is one of the ten places free? | Simplify, merge, or keep it in the application | **Molecule**: go to 7 | Atomic Design, section 4 |
| 7 | Is it finished: tokens only, light and dark, French and English, every state, keyboard, 390, 768, 1024 and 1440 px, guideline written? | It does not enter yet | It enters, with its line in the index | Carbon (checklist), GOV.UK (usable, consistent) |

No source gives a number of screens for question 4: GOV.UK and Carbon say "many". Two is the direct result of the user's decision, since one screen means the application.

**Exit rule.** At each close-out, a piece that no view uses is removed. A molecule that only one view still uses moves to the application. Nothing outside the factory depends on this library, so no period of deprecation is needed.

### What a script can check
Each guideline of `docs/design-system/components/` gets a small header: `class`, `uses`, `slots`. From it and from the code, a script checks:
1. the class in the header is the class computed from the imports and the named places;
2. there are at most 10 molecules, and no molecule uses a molecule;
3. the application imports the library only, never `react-aria-components` or `@codemirror/*`;
4. the application has no CSS, no `style` and no `className`;
5. each library piece is used by at least one view, each molecule by at least two (computed from imports; a warning during the wave, an error at the close-out);
6. no exported property has a name from the list of factory words.

Questions 1, 2 and 6 (one responsibility) stay with the reviewer.

## 6. Classification

### The 11 components of today
| Component | Class | Why, and what changes |
|---|---|---|
| Button | **Atom** | Kept. It gains an icon variant, always with a label for screen readers |
| StatusBadge | **Atom** | Kept as it is |
| StageProgress | **Atom**, renamed `SegmentBar` | It cannot be split. The number of segments becomes a parameter: the choice between eight stages and four steps is still open (question 6 of the W4 plan) |
| DetailList | **Atom** | Kept. It holds text only |
| StageStrip | **Molecule**, renamed `Steps` | Made of links and status badges. Two views use it: the request, and the choice of a stage on the board of a phone. It receives its steps as data |
| DecisionRow | **Merged** into the molecule `ListRow` | A text, a meta line and an action: the same shape as a line of the inbox, of the sessions or of the lots. "Contest" is only its button |
| RequestCard | **Shared composition** | It knows requests and stories. Made of `Card`, `Text`, `SegmentBar`, `StatusBadge` |
| QuestionCard | **Shared composition** | Panel, inbox and request use it, but it knows questions and recommended answers. Made of `Card`, `StatusBadge`, `Text`, `Button` |
| Dock | **Local composition** | It exists once, in the frame. Made of `NavItem` and `Button` |
| BottomTabs | **Local composition** | It exists once, in the frame. Made of `NavItem` and `CounterBadge` |
| CommandPalette | **Local composition** | It exists once. Made of `Overlay` and the molecule `SearchList`, which the Search tab of the phone also uses |

Count: 4 atoms, 1 molecule, 5 compositions (2 shared, 3 local), 1 merged, 0 removed.

`components.css` also holds pieces that have no guideline: `fx-meta` becomes a variant of `Text`, `fx-card` the atom `Card`, `fx-scrim` a part of `Overlay`, `fx-tabs__badge` the atom `CounterBadge`.

### The atoms expected for W4 (33)
In bold, the four that exist.

| Group | Atoms | Main users (lots of the W4 plan) |
|---|---|---|
| Foundations (7) | Text, Icon, Stack, Inline, Grid, ScrollArea, AppFrame | All |
| Surfaces (3) | Card, Overlay, Disclosure | 4.7, 4.8, 4.11 |
| Actions (4) | **Button**, Link, Menu, ToggleGroup (the filters of the board) | All |
| Form (8) | Label, FieldMessage, TextInput (one line, several lines, search), Select, Checkbox, RadioGroup, Switch, Slider | 4.11, 4.15, 4.16 |
| Status (4) | **StatusBadge**, CounterBadge, **SegmentBar**, Loading | 4.7, 4.8, 4.13 |
| Navigation (1) | NavItem | 4.7 |
| Data (4) | **DetailList**, Table, OptionList, DateTime (start, end and duration, in the user's language) | 4.8, 4.13 |
| Documents (2) | DocumentView (the one sanitizing component of SEC-065), CodeView (reading, editing, differences) | 4.12, 4.16 |

`AppFrame` places the header, the rail, the main area, the panel, the dock and the tabs in the three layouts of [ADR-0050](../decisions/ADR-0050-responsive-ui-smartphone.md). It serves one place only, but it is an atom by question 3: nothing else can produce those layouts, and the application writes no CSS. Atlassian and Polaris keep layout pieces in their systems for the same kind of need.

### The molecules expected for W4 (9 of 10 places)
| Molecule | Made of | Views that need it | Gap it closes |
|---|---|---|---|
| Field | Label, FieldMessage, one form atom | New request, answer, autonomy, design conversation | Forms and validation |
| Dialog | Overlay, Button | Contest, validate, end a session | Confirmations |
| Steps | Link, StatusBadge | Request, board on a phone | (exists: StageStrip) |
| ListRow | StatusBadge, Link, Button | Inbox, decisions, sessions, waves and lots | (replaces DecisionRow) |
| Notice | Link, Button | Every view: error, lost connection, alert | Notifications, error states |
| EmptyState | Link, Button | Every view: nothing yet, no result, cannot load | Empty and error states |
| DataTable | Table, DetailList (on a phone), Loading | Costs, runs, lots | Data tables |
| SearchList | TextInput, OptionList | Command palette, Search tab of a phone | — |
| Section | Disclosure, CounterBadge, Button | Context panel, request, summary of an absence | — |

**HYPOTHESIS**: the users of each piece are read from the plan of W4, not from drawings, which do not exist yet. The exact list is confirmed after the user's session on the screens (lot 4.1). The limit and the rules do not depend on it.

### The other known gaps
- **Icons**: one atom, `Icon`, with a closed list of names. Source of the drawings: section 7.
- **Notification centre**: a composition of the application (`Section`, `ListRow`). The sentence of the design system stays true: nothing important lives only in a toast.
- **Toasts**: not in W4. In React Aria, [Toast](https://react-aria.adobe.com/Toast) is still exported with the prefix `UNSTABLE_`. `Notice` in a fixed region covers the need.
- **Mockup viewer with annotations**: W5, a composition of the application; it may need one or two atoms.
- **Charts**: no W4 screen needs one according to the plan. Later, one atom per form of chart.

### Order of work: one point to correct in the plan
The plan of W4 lets lot 4.3 start after 4.0 and 4.2. Question 4 (two views) needs the drawings of lot 4.1. The atoms do not wait for them; the molecules do. Proposal: the first stories of 4.3 build the foundations and the atoms, and the molecules come after 4.1.

## 7. The packages of ADR-0060 against the tool-selection rule

The [rule](../bootstrap/README.md) asks for the need and its gaps, security, maintenance, and a way out. Versions and dates come from the npm registry; known vulnerabilities from [OSV](https://osv.dev), queried by package name.

| Package | Need covered | Security | Maintenance | Way out | Verdict |
|---|---|---|---|---|---|
| **React Aria Components** 1.23.0 (2026-12-02) | Behaviour, keyboard, touch and screen readers for nearly every interactive atom: [list](https://react-aria.adobe.com/llms.txt) with buttons, fields, dialogs, tables, menus, sliders. No style included. [Autocomplete](https://react-aria.adobe.com/Autocomplete) covers the command palette, [Virtualizer](https://react-aria.adobe.com/Virtualizer) the long lists of ADR-0010. Gap: Toast is unstable | No known vulnerability. No npm provenance attestation on this version. Inserts one `<style>` element (below) | Adobe, Apache-2.0, 12 stable releases in 12 months | Hidden behind our atoms: replaced piece by piece, screens do not change | **Keep** |
| **TanStack Query** 5.109.0 (2026-12-27) | Server data, optimistic actions, refresh from the event stream | No known vulnerability; declared clean in the incident below | MIT, 87 stable releases in 12 months, provenance | One module of the application holds every query | **Keep** |
| **TanStack Router** 1.172.1 (2026-12-23) | Typed links and state in the address; [works with React Aria links](https://tanstack.com/router/latest/docs/framework/react/guide/custom-link) | **Malware published in versions 1.169.5 and 1.169.8 on 2026-05-11** ([advisory](https://github.com/TanStack/router/security/advisories/GHSA-g7cv-rxg3-hmpx)) | MIT, 168 stable releases in 12 months, provenance | One route table; the library never imports the router | **Keep, with the protection below** (question for the user) |
| **CodeMirror 6** (`view` 6.44.5, 2026-12-24) | Reading and editing text files, [differences](https://codemirror.net/docs/ref/#merge), phones ([its site](https://codemirror.net/) announces native selection there). Gap: it shows the source of a Markdown file, not a formatted page | No known vulnerability in version 6 (one in version 5, fixed in 5.58.2). No provenance attestation. Inserts a `<style>` element (below) | MIT, one npm maintainer, own code host; 37 stable releases of `view` in 12 months | Only `CodeView` uses it. Fallback: plain text to read, a text area to edit | **Keep, for source text and differences only** |

### The TanStack Router incident
On 2026-05-11, 84 malicious versions of 42 TanStack packages were published in six minutes with the project's real publishing identity. The code ran at install and stole access keys (npm, GitHub, SSH, cloud). An outside researcher reported it about 26 minutes later, and the versions were deprecated within two hours ([report of the project](https://tanstack.com/blog/npm-supply-chain-compromise-postmortem)).

What this repository already has: a refusal of versions younger than three days (SEC-113) and no build script at install (`onlyBuiltDependencies: []`). The first would have refused these versions, given how fast they were found. What it lacks: the attack went through a dependency fetched from a git address, and pnpm has a setting that refuses those for indirect dependencies, [`blockExoticSubdeps`](https://pnpm.io/10.x/settings), off by default in version 10 and available since 10.26 (the repository uses 10.32.1). **Proposal: switch it on in lot 4.2, before any interface package is installed.**

The other well-known router, React Router, is no safer choice on this criterion: OSV lists 26 advisories for it, 12 of which were read and all concern 2026. Several concern its server modes, which we would not use.

### The content security policy
[ADR-0068](../decisions/ADR-0068-security-baseline.md) (section 4) allows styles from our own files only (`style-src 'self'`). Two packages insert a `<style>` element in the page, which this policy refuses unless it carries a nonce:
- React Aria, in [`usePress`](https://github.com/adobe/react-spectrum/blob/main/packages/react-aria/src/interactions/usePress.ts): one rule on touch behaviour. We can write the same rule in our own style file.
- CodeMirror, through [`style-mod`](https://unpkg.com/style-mod/src/style-mod.js): all the styles of the editor. Two ways exist: a nonce given to the page by the server (`EditorView.cspNonce`), or an editor placed in a shadow root, where the same code uses a constructed style sheet instead of an element.

The probe that opens lot 4.2 had to say whether, with one of these ways, the interface works under the policy with no exception. If not, SEC-064 asks for a recorded exception, for styles only.

**Measured** on 2026-12-30 (`.factory/requests/REQ-089/probe.md`, part (b); macOS, Chromium only): a nonce for each page response is needed and is enough; a shadow root breaks the keyboard in a dialog. The policy is in [ADR-0068](../decisions/ADR-0068-security-baseline.md), amendments of 2026-12-30.

### What the list does not cover
| Need | Proposal | New package? |
|---|---|---|
| Icons | Copy the drawings we need (a few dozen, **HYPOTHESIS**) from [Lucide](https://github.com/lucide-icons/lucide) (ISC, some MIT; the notices are kept) into the library. The package `lucide-react` 1.96.0 is maintained (113 stable releases in 12 months, no known vulnerability), but it is one more dependency for fixed drawings | No |
| Tables | React Aria's Table and Virtualizer | No |
| Forms and validation | React Aria's form support; the server validates (SEC-061) | No |
| Closed texts in French and English (UN-29) | A typed catalogue in the repository, and the browser's `Intl` for dates, numbers and plurals. **HYPOTHESIS**: enough for our texts | No |
| Formatted reading of a specification | Not solved by CodeMirror. A Markdown reader and a sanitizer must be compared in the specs of lot 4.12, by the same rule. Facts to start from: `react-markdown` 10.1.0 had no release since 2025-03; `marked`, `markdown-it` and `dompurify` had one in December 2026 | To propose in 4.12 |

React, React DOM and Vite come from ADR-0010, not ADR-0060. No open problem was found for React (19.3.1, 2026-10-14). Vite has 31 advisories in OSV, many on its development server: it must not listen outside this machine, and its version is pinned to the last fixed one in lot 4.2.

## 8. What was not verified

- The users of each piece come from the W4 plan, not from drawings (section 6).
- This study installed, built and tried no package. The probe of lot 4.2 measured the behaviour under the content security policy afterwards (section 7). Size in the page and use on a real phone were not tried.
- OSV was queried by package name for the packages of the table; their indirect dependencies were not.
- The component counts of Atlassian and Material are read from their pages, which mix several levels. The composition measure covers GOV.UK and Carbon only.
- Contrast and sizes of the new atoms: checked when they are designed.
