# ADR-0060 — UI libraries

- Status: Accepted
- Date: 2026-12-07
- Amends: ADR-0010
- Amended by: [ADR-0075](ADR-0075-component-library.md), 2026-12-30 (conditions of each package, icons; below)

## Decision
- **TanStack Router**: typed deep links, view state in the URL.
- **TanStack Query**: server cache, optimistic actions, targeted invalidation from the SSE stream.
- **React Aria Components**: accessible primitives (keyboard, screen readers, touch), styled only by the design system (ADR-0051).
- **CodeMirror 6**: reading and editing specs and documents, usable on phones.
- No styled component library. Mockup annotation is built in house on these primitives.
- Exact versions pinned at the start of W4.

## Amendment 2026-12-30 — the four packages and the component library (ADR-0075)
Technical; the evidence is in section 7 of the [study](../analyses/component-library-study.md).
- **React Aria Components**: kept, imported by the library only. Its Toast is not used while it is marked unstable.
- **CodeMirror 6**: kept, for source text, editing and differences only, behind the atom `CodeView`. The formatted reading of a document (`DocumentView`) needs a reader and a sanitizer, proposed in lot 4.12 by the tool-selection rule.
- **TanStack Query**: kept.
- **TanStack Router**: kept (orchestrator, 2026-12-30), on two conditions, because malware was published in two of its versions on 2026-05-11:
  - `blockExoticSubdeps: true` is in `pnpm-workspace.yaml` before any package of the interface is installed. The setting is **not there today**: `fx check supply-chain` refuses the key until a story of REQ-089 (lot 4.2) accepts it. It is then added by hand;
  - all routes stay in one table, which the library does not know.
- **Icons**: the drawings needed are copied from Lucide into the library with their licence notices; no icon package.
- **No package** for tables, forms or the catalogue of texts.
- **Content security policy**: a probe in lot 4.2 shows whether React Aria and CodeMirror work under `style-src 'self'`, with a nonce or a shadow root if needed. An exception follows SEC-064. Run on 2026-12-30 (`.factory/requests/REQ-089/probe.md`, part (b)): a nonce is needed and is enough; a shadow root is refused (in a dialog the keyboard does not reach the editor); no `unsafe-inline`. The policy of the page is in [ADR-0068](ADR-0068-security-baseline.md), amendments of 2026-12-30.
