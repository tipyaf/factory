# ADR-0043 — Flaky tests: flag and fix, never quarantine

- Status: Accepted
- Date: 2026-12-07

## Decision
A failing test is re-run once to classify it; the re-run is recorded. A test with different results on the same commit is flagged **flaky**: an alert is raised and a test-author story is queued. No quarantine, no exclusion (ADR-0022).
