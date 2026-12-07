# ADR-0006 — MVP as a standalone application with a separate headless core

- Status: Accepted
- Date: 2026-12-06

## Context
Three possible modes: standalone application, admin page inside a host application, embeddable SDK/component.

## Decision
- MVP = **headless core** (API + workers) + **standalone web UI** with its own authentication, OIDC-compatible.
- Integration into a host application (web component or iframe + OIDC SSO) comes **after the MVP**, on the same API.

## Consequences
- The core depends on no host stack; every feature goes through the API.
- The factory UI is just another API client.
- Host theme and navigation: handled at integration time (overridable design tokens).
