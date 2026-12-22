---
format: 1
id: REQ-052
type: feature
title: A model setting can ask for the latest version of a family, from the pricing table
wave: W2
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
UN-32 (user, 2026-12-22, translated): "Move the models to version 5.6. This system must be centralised and always take the latest version of the model when the config says `<model name>@latest`." Lot 2.17b of `plan.yaml`. The move to 5.6 by configuration is a separate change (pull request 182, merged or not: nothing here depends on it).

**Today.** `agents.<name>.model` of `.factory/project.yaml` holds exact model IDs, read as written (`story/config.ts:189`, `readAgentSettings`). A new model is a hand edit of eight lines, and of the pricing table: a run on an unpriced model gets `cost: null` and `PRICE_UNKNOWN` (`measure/pricing.ts`, `priceRun`), so the cost caps no longer hold. The aliases of the pinned Claude Code (2.1.307) cannot serve: `opus` and `sonnet` resolve to the 5.5 models (checked by live calls on 2026-12-22).

## Scope
- S-1: a model written `<family>@latest` (for example `opus@latest`) is the highest version of that family in the pricing table that applies to the run's date. It is resolved in one place; everything after it sees the exact ID. A malformed value, an unknown family or a missing or invalid table refuses the command.
- S-2: `scripts/pricing-check.ts` reads the official pricing page and says which models or prices of the table are missing or different; `--write` updates the table; a new model is probed with the pinned Claude Code.
- S-3: the factory's own `project.yaml` asks for `opus@latest` and `sonnet@latest`, and the documents say so.

## Out of scope
- A tier-to-model map per company (design section 12, W3), other providers, and the Claude Code pin.
- Running `scripts/pricing-check.ts` on a schedule (Notes): no file under `.github/` changes.
- Grouping `fx runs report` by model (W3).

## Stories
- S-1 — `<family>@latest` resolves to an exact model ID in one place, and fails closed
- S-2 — A script says when the pricing table is behind the official page
- S-3 — The factory's own configuration asks for `@latest`

## Notes
**One list.** The pricing table (`.factory/pricing/<yyyy-mm>.yaml`) is the only list of models: a model with no price can never be chosen, so the cost caps hold, and a price and "latest" move in one reviewed commit.

**When it is resolved.** When a command opens a story or starts a stage, from the table of that day, and never again within that command for that story. Two stories of one request (or two commands on one story) can therefore run on different models when the table changes between them: the next one takes the new model, and each run record says which (`requested_model`). The written form `<family>@latest` is not recorded (no format change); the history of `project.yaml` holds it. A new model changes the verdict key (`gate/verdict-key.ts`), so a stored verdict is not reused.

**A model the pinned Claude Code does not know.** `@latest` can choose one. The kernel does not refuse it (orchestrator ruling 2026-12-22): the run works, but 2.1.307 then sends `max_tokens` 32000 instead of 128000 and assumes a 200K context window (measured for the 5.6 models against a local fake server, 2026-12-22). S-2's probe shows it to whoever reviews the table change.

**Other places that name a model** (searched on `origin/main` `ee2cbd49`): `.factory/project.yaml` (S-3); `docs/design/12-configuration.md` and `docs/kernel/configuration.md` (S-1, S-3); `packages/spike/probe.yaml` and `packages/spike/src/cli.ts:40` stay (the finished spike of ADR-0046, its own provider, no pricing table); `scripts/context-guard.mjs` stays (window sizes of desktop sessions, not a choice of model); `box/tests/sandbox-proof.sh` stays (a proof script that uses the CLI alias `haiku`, outside the kernel); `docs/bootstrap/06-local-inference-study.md`, reviews, analyses, records and test fixtures are history. A project that omits `model` uses the CLI default, unchanged.

**Keeping the table fresh: who runs the script** (none is built by this request):
- (a) a scheduled GitHub Actions workflow that runs the script and opens a pull request: no cost on a public repository with standard runners, needs a change under `.github/` and a token that can open pull requests (the user's decision);
- (b) a daily Claude scheduled task: spends tokens each day, needs the computer on;
- (c) a local scheduled job with `gh`: no tokens, needs the computer on;
- (d) by hand at each lot close-out: nothing to install, can be forgotten.

Proposed: (a), to be asked to the user.

**Prior art** (read 2026-12-22). Each Anthropic model ID is a pinned snapshot, without a date since the 4.6 models (https://platform.claude.com/docs/en/about-claude/models/model-ids-and-versions). Moving aliases change the model with no change on the caller's side: LiteLLM (https://docs.litellm.ai/docs/model_latest_aliases), OpenRouter, which advises to log the model that served (https://openrouter.ai/docs/guides/features/latest-resolution), Gemini (https://ai.google.dev/gemini-api/docs/models); Claude Code's own aliases move with the CLI version and it advises the full name to pin (https://code.claude.com/docs/en/model-config). The known harm is a change of behaviour under one name (Chen, Zaharia, Zou, arXiv 2307.09009). The answer here: the alias moves only by a reviewed commit of the pricing table, and every run record holds the exact ID.

**Threat model** (brief-template section 5; S-2 reads a page from the network).
- *Guards*: a changed page shape, added or injected text in the table, absurd or inconsistent prices, a redirect to another host, a huge body, another content type. On any doubt the script refuses the whole page and writes nothing. The kernel itself never reads the network.
- *Does not cover*: a plausible wrong price, or a false higher model, published on the official page itself. The review of the table's diff is the layer for that; a model that does not exist then fails at the first run (fail closed). A third-party price list is not used: it is not the provider's.
