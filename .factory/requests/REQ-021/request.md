---
format: 1
id: REQ-021
type: improvement
title: Agent inputs, prompt text in playbook files and the prompt cache
wave: W2
components: [kernel]
rules: [CODE-001, CODE-002, CODE-003, CODE-004, TST-001, TST-002, TST-004, TST-005]
---
## Need
Two follow-ups on what an agent run receives. `src/story/prompts.ts` is the one business logic file under 80 % mutation score (42.37 % after lot 2.0e): 131 of its 187 survivors are string mutants of the prompt wording, which no test should pin word by word, and the wording cannot be reviewed like the playbooks it completes. The user chose option a of PR #27's question 1 on 2026-12-12: move the prompt text into playbook files outside `business_logic`, then a test story for the structural survivors. And cache writes at the 1-hour price are 53.7 % of the factory's notional cost (`docs/analyses/run-costs.md`, data as of `4c0cd67`); writing them at the 5-minute price would save at most 20.2 %, an upper bound that holds only while consecutive runs stay within 5 minutes (W1 review, finding 7). The Claude Code documentation names `FORCE_PROMPT_CACHING_5M` to force the 5-minute cache; the factory needs a setting to try it, measured, not tuned blind.

## Scope
- Prompt templates: Markdown files under `packages/kernel/playbooks/prompts/`, rendered by a small pure template function; the prompt functions take their wording from them and produce the same text as today.
- The test author's prompts and the shared prompt sections first, then the developer's, reviewer's and verifier's prompts; `src/story/prompts.ts` keeps no sentence.
- A per-agent setting `cache_ttl: 5m | 1h` in `.factory/project.yaml`; `5m` starts the engine with `FORCE_PROMPT_CACHING_5M=1`.

## Out of scope
- Changing any prompt's wording: the text of every prompt stays byte for byte the same.
- The test story for `prompts.ts`'s structural survivors: specified after this request lands, on the file as it then is (lot 2.4).
- Choosing the cache TTL: the setting stays absent (the engine's default) until the measured trial of the plan (`docs/bootstrap/03-waves.md`, lot 2.2).

## Stories
- S-1 — Prompt templates and the test author's prompts
- S-2 — The developer's, reviewer's and verifier's prompts in templates
- S-3 — Prompt cache TTL per agent

## Notes
Lot 2.2, after lot 2.1 (REQ-020) is merged. Its stories run under the reviewer's trial at effort medium, which counts its first ten reviewed stories from REQ-020/S-1 on (REQ-020's Notes).

Integration tests build their repositories with `withStoryRepo` and `fakeClaude` of `packages/kernel/test/support/story-repo.ts`; fixture stories use `REQ-010`, which is reserved.

Fail-before-code: each story's `Notes` say how each AC fails on `main` at `f26fb27`; REQ-020 changes none of the files these ACs rely on.
