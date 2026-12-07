# ADR-0013 — Mutation testing per story, targeted at business logic

- Status: Superseded by ADR-0014
- Date: 2026-12-06

## Context
Passing tests do not prove they catch regressions. Mutation testing measures their strength, but is slow if run on the whole codebase.

## Decision (superseded)
- Per story, after green and before the PR, on the business-logic files changed by the story, incremental, with per-test coverage, 80 % threshold, one mandatory round for the test author below the threshold.

## Why superseded
Per-story mutation testing was tried and dropped by the reference framework. ADR-0017 rules out reusing abandoned mechanisms.
