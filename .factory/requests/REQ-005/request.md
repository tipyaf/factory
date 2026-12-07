---
format: 1
id: REQ-005
type: feature
title: Run measurement
wave: W0
components: [kernel]
rules: [CODE-002, CODE-003, TST-001]
---
## Need
The factory measures itself from its first run (ADR-0005). Each agent run through headless Claude Code leaves a record with its tokens per category, duration and cost, so waves can be compared and promotion criteria computed.

## Scope
- Reading the stream output of a headless Claude Code run.
- Cost from a monthly pricing table, next to the cost Claude Code reports.
- Run records.
- The `fx runs report` command.

## Out of scope
- Database storage, comparability groups, alerts (wave 3).
- Other engines (the Runner, wave 3).

## Stories
- S-1 — Read a headless run's output
- S-2 — Cost from the pricing table
- S-3 — Run records
- S-4 — The fx runs report command

## Notes
Test fixtures are output files captured from a real headless run of the Claude Code version pinned in REQ-004, stored under `packages/kernel/test/fixtures/claude-code/`, with their version in the file name.
