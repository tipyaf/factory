# ADR-0015 — UI acceptance against mockups, without screenshot comparison

- Status: Accepted
- Date: 2026-12-06

## Context
The reference framework removed its screenshot-based visual check: about 2 h 20 per frontend story, 82 % of it retries and a hung test stack. We do not reuse it (ADR-0017), but the delivered UI must still match the validated mockups.

## Decision
UI acceptance is **deterministic**, with no screenshots and no image comparison:
1. **States and exact texts**: every screen and every state of a validated mockup (empty, loading, error, nominal) becomes an acceptance criterion, proven by tests that read what the person sees (roles, labels, texts), never CSS selectors.
2. **Design system compliance**: a script rejects hard-coded styles (colors, sizes, inline style) and any change to generated tokens.
3. **Structure**: a script compares the delivered structure (components, roles, hierarchy) with the validated mockup's.
4. **Review**: the reviewer reads the gap between delivered screens and validated mockups; a change no criterion justifies is a finding.
5. **E2E**: a single test per essential journey, on the real stack, without mocking our own services, without fixed waits.

## Consequences
- Requires mockups as real code (components and tokens), to be confirmed in the mockups phase.
- No retry loop on screenshots; acceptance time is measured.
