---
format: 1
id: REQ-014
type: feature
title: Cost caps and the subscription engine
wave: W1
components: [kernel]
rules: [CODE-001, CODE-002, CODE-003, CODE-004, TST-001, TST-002, TST-004, TST-005]
---
## Need
From W1 each story runs several agents, some on Opus with effort high (ADR-0063), and a stuck story could spend far more than planned before a human looks. The user asked for a cap per story and per lot, set in configuration (ADR-0066). The user also chose to run the factory on their Claude subscription, never on an API key (ADR-0065); the `claude` CLI uses an API key from its environment when one is there, so the kernel must not pass one on. Lot 1.0b, right after lot 1.0, so that every later lot runs under the caps.

## Scope
- `cost_caps.story` and `cost_caps.request` in `.factory/project.yaml`, in USD.
- What a story and its request have spent, against the caps.
- No agent run once a cap is reached.
- No API credential in the environment of the engine.

## Out of scope
- Caps per wave or per day, and alerts before a cap (W4 inbox).
- Passing a budget to the engine so that it stops in the middle of a run.
- Token caps: the caps are in USD, notional with a subscription (ADR-0065).

## Stories
- S-1 — Cost cap settings
- S-2 — Spent against the caps
- S-3 — No agent run past a cap
- S-4 — The engine runs on the subscription login

## Notes
Depends on REQ-006 (lot 1.0): S-1 extends the settings that REQ-006/S-3 reads in `src/story/config.ts`, and S-3 and S-4 change `runAgent`, which REQ-006/S-3 and S-4 change first. A request is a lot (ADR-0016): the request of a target `REQ-<nnn>/S-<n>` is `REQ-<nnn>`. The cost of a run record is `cost_computed`, or `cost_reported` when it is `null`, as in `fx runs report` (`src/measure/report.ts`); a run with neither counts 0. The caps are read by `runAgent` itself, so that the agents added by later lots (reviewer, verifier) are capped without their callers passing anything. Fixture projects of existing tests have no `cost_caps`, so they have no cap. `withStoryRepo`, `fakeClaude` and `appendLine` in `packages/kernel/test/support/story-repo.ts` build the integration test repositories; fixture stories use `REQ-010`, which is reserved.
