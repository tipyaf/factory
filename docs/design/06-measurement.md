# 06 — Measurement, alerts, continuous improvement

## Collection (from logs, never by an LLM)
One **run record** per agent execution, written by the Runner:
- identifiers: request, Epic, story, stage, agent, run, attempt;
- model, provider, tier, fallback flag;
- tokens per category: input, cache write, cache read, output; **weighted cost** from a versioned price table;
- context size at start, injected rules size, files read, **files re-read unchanged**;
- iterations, retries;
- **time breakdown**: model generation, test runs, scripts, git, reading/search, waiting for the human;
- versions: playbook, configuration, rules set.

Local models: no per-token price; cost = measured compute time × an optional configured hourly cost, shown separately.

Measurement starts with the pre-factory, on the factory's own construction (Phase 1 ter).

## Data pages
- Consumption by stage, agent, request type, model, provider, project; trends; end-to-end cost per request.
- Time per stage and where it is lost (test waits, loops, re-reads).
- **Before/after per version** of configuration or playbook: did a change help?

## Reduction levers
Minimal context per agent; logs read by their failing lines; model tier per task; short isolated sessions with stable prompt prefixes for caching; unused tools and servers not loaded; scripts instead of agents. **Never cut**: AC, tests, review, acceptance.

## Alerts (ADR-0028)
Script-detected, relative to the recent median of comparable runs, minimum ~10 samples, one alert per cause, immediate only for loops or strong anomalies, otherwise a daily digest. Each alert: finding, figures, stage/agent, proposed solutions with expected effect. Alerts feed the **improvement backlog**; maintainers accept, reject or apply, and the effect is measured afterwards.

Detected frictions (initial set): consumption far above median, slow test waits, unchanged re-reads, very long outputs, oversized starting context, oversized injected rule, repeated retries, oversized model for a small task.

## Continuous improvement (ADR-0029)
Baseline → diagnosis (performance analyst) → **one** change → trial on a share of comparable runs → keep or roll back → log. Levers: model per agent, context size, injected rules, playbooks. Quality is a constraint (AC met, acceptance, iterations, production bugs), cost is the objective. Autonomy levels: suggest → apply with approval → apply alone on low-risk levers.

**Comparability (ADR-0047)**: runs are compared within the same request type, stage, component stack and size bucket (predicted files, AC count).
