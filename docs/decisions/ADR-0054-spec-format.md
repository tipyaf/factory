# ADR-0054 — Spec format: Markdown with YAML front matter

- Status: Accepted
- Date: 2026-12-07
- Amends: ADR-0002

## Decision
- One Markdown file per request (`request.md`) and per story (`S-<n>.md`). Metadata in YAML front matter; prose and acceptance criteria in the body.
- Every file carries `format: <integer>`; the validator rejects unknown versions (ADR-0034).
- Acceptance criteria are headed `### AC-<n> — <title>`, written as Given / When / Then, with a `Level:` line (unit, integration, e2e).
- IDs: requests `REQ-<nnn>`, stories `S-<n>` unique within a request, full form `REQ-<nnn>/S-<n>`; AC full form `REQ-<nnn>/S-<n>/AC-<n>`. Tests name the full AC ID.
- Reference: `docs/bootstrap/02-spec-format.md`.

## Consequences
- Humans review specs in a PR as plain Markdown; scripts parse the front matter and headings.
- No Gherkin runtime: tests are written by the test author, not generated from the AC text.
