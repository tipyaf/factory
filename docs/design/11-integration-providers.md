# 11 — Integration, installation, model providers

## Integration modes
| Mode | Integration effort | Auth & roles | Host tech dependency | Updates | UI effect | Status |
|---|---|---|---|---|---|---|
| Standalone app | Low | Own (local + OIDC) | None | Independent | Full control | **MVP** (ADR-0006) |
| Embedded in host (web component / iframe) | Medium | Shared OIDC or token exchange | Low (web standard) | Independent | Host theme via overridable tokens; nested navigation to handle | After MVP |
| Admin page of host app (same server) | High | Host's | High | Coupled to host releases | Native look | Not planned |
| Headless API only | Low | API tokens | None | Independent | Host builds its own UI | Available by construction |

Architecture consequence: **headless core** (API, workers, scheduler, Runner) separated from the UI; every capability is an API endpoint plus typed events.

## Guided installation
A step-by-step wizard with sensible defaults; each step validates before continuing:
1. Deployment target check (docker compose, ports, storage).
2. First administrator account; optional OIDC.
3. Model providers: pick providers, enter keys, **connection test** (list models, one tiny call, tool-call capability probe), choose default tiers mapping.
4. Confidentiality levels and allowed providers (ADR-0027).
5. First project: connect the repository (machine account, ADR-0031) and start onboarding (section 08).
Errors say what failed and what to do; the wizard can be resumed.

## Model providers
- **Runner** (ADR-0004), in TypeScript (ADR-0038): in-house minimal agent loop on a multi-provider library (Vercel AI SDK was the candidate; ADR-0046 rejected it for the MVP on 2026-12-09, and the MVP runs on the subscription-backed engine, ADR-0065); tools executed in the run container; **model calls made by the core**, so the container never holds provider keys.
- **Capabilities** declared per agent (tool calls, min context, structured output, quality tier); the factory refuses or flags an unsuitable model at configuration time.
- **Fallback** chains (ADR-0026), **confidentiality** checks before each call (ADR-0027).
- **Cost measurement** across providers: versioned price table per model and token category; providers that do not report cache tokens are marked "estimated"; local models measured in time.
- **Targets**: local (Ollama or compatible), Anthropic, OpenAI, OpenRouter (ZDR routing set from confidentiality levels); GitHub Copilot only through its official SDK, after the MVP, once its terms confirm automated use (ADR-0045).
- **MVP**: at least two providers, one local (per the user's MVP scope).

## Secrets
- **MVP (ADR-0068, section 1)**: every secret lives only in local `.env` files outside the repository, read by one validated config loader; secrets in the database come back only with their own ADR (W6).
- Stored encrypted at rest (envelope encryption; master key from an environment secret or external KMS), managed by maintainers, scoped per company/project.
- **Never exposed to agents**: model keys stay in the core; git credentials are used by factory scripts outside the agent container (push, PR, merge); deployment credentials are used by deployment scripts only.
- Secrets are masked in logs and before any model call.
