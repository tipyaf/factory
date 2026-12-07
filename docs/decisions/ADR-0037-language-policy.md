# ADR-0037 — Language policy

- Status: Accepted
- Date: 2026-12-07

## Context
The factory is published on GitHub and used by people who may speak different languages.

## Decision
- **Everything in the factory repository is in English**: code, configuration, SDD files (spec format, templates, guardrails), agent playbooks, ADRs and design documents.
- **Artifacts in projects are in English**: design dossier, specs, AC, project ADRs and rules (ADR-0018). The user's own words are kept verbatim as a quoted source.
- **Each user chooses their chat and display language** (UI internationalization). Agents talk to the user in that language and write artifacts in English.
- The UI copy of the **delivered application** (texts in mockups and screens) follows the project's product languages, a project setting independent from this policy.
- Local working notes that are never committed may be in any language.

## Consequences
- The UI is internationalized from the start (no hard-coded strings).
- Agents translate between the user's language and English when writing artifacts; the design gate checks that the dossier is in English.
