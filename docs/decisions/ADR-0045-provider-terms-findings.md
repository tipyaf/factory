# ADR-0045 — Model provider terms: findings and constraints

- Status: Accepted
- Date: 2026-12-07
- Amended by: ADR-0065 (MVP: Anthropic only, through the user's subscription)

## Findings (checked 2026-12-07, to re-check before each integration)
- **OpenRouter**: API use is the intended use; users must comply with each model's terms. Zero-data-retention routing can be enforced globally or per request, which maps onto confidentiality levels (ADR-0027).
- **GitHub Copilot**: no general completion API; an official **Copilot SDK** exists, with usage events and premium-request billing. Reverse-engineered proxies are unsupported and may breach GitHub's terms.
- **Anthropic**: commercial retention by default; zero data retention per organization on request, with documented exceptions (some features and some models require retention).
- **OpenAI**: retention terms not verified yet.

## Decision
- OpenRouter is an allowed provider; its ZDR flag is set automatically for levels that require it.
- Copilot is reachable **only through the official Copilot SDK**, **not in the MVP**, and only after GitHub's product terms confirm automated use. No unofficial proxy, ever.
- Each provider's retention terms are recorded in its configuration and checked against the confidentiality levels before it is allowed (ADR-0027).

## Sources
- https://openrouter.ai/docs/guides/features/zdr
- https://openrouter.ai/terms-of-service-enterprise
- https://github.com/customer-terms/github-copilot-product-specific-terms
- https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/usage-and-billing
- https://github.com/orgs/community/discussions/181711
- https://platform.claude.com/docs/en/build-with-claude/api-and-data-retention
