# 12 — Configuration schema

Layered: **factory defaults (core) → company → project → component → agent**, each layer an override file (ADR-0034). The effective configuration of a run is resolved by script and its version recorded in the run record. Illustrative YAML (names are not final):

```yaml
# company.yaml — factory configuration repository
company:
  id: acme
  languages: { artifacts: en }            # ADR-0037; UI/chat language is per user
providers:
  anthropic: { kind: anthropic, secret: ANTHROPIC_KEY }
  local:     { kind: ollama, base_url: http://ollama:11434 }
tiers:                                    # tier → concrete model per provider
  frontier: [anthropic/claude-opus-5-5]
  standard: [anthropic/claude-sonnet-5-5, local/qwen-coder]
  small:    [anthropic/claude-haiku-5-5, local/small-model]
confidentiality:                          # ADR-0027
  public:       [anthropic, local]
  internal:     [anthropic, local]
  confidential: [local]
  restricted:   [local]
pricing_table: pricing/2026-12.yaml
alerts: { min_samples: 10, digest: daily }   # ADR-0028
improvement: { autonomy: suggest }           # suggest | approve | auto (ADR-0029)
```

```yaml
# <project-repo>/.factory/project.yaml (ADR-0055)
project:
  id: shop
  confidentiality: internal
  repositories: [ { url: git@host:acme/shop.git, main_branch: main } ]   # list from day one (ADR-0035)
components:
  web:
    path: apps/web
    stack_profile: profiles/react-ts.yaml
    business_logic: ["src/domain/**"]       # mutation scope (ADR-0014)
  api:
    path: services/api
    stack_profile: profiles/node-api.yaml
    business_logic: ["src/services/**"]
tests:
  budget: { max_tests_per_ac: 3, test_lines_per_code_line: 1.5, max_test_lines: 40 }   # ADR-0012
  mutation: { threshold: 0.8, blocking: false }                                       # ADR-0014
ci: { required: true }                    # false → PR waits for a human (ADR-0030)
deployment:                               # ADR-0032
  environments:
    - { name: staging,    deploy: "make deploy-staging", smoke: "make smoke-staging", rollback: "make rollback-staging" }
    - { name: production, deploy: "make deploy-prod",    smoke: "make smoke-prod",    rollback: "make rollback-prod", approver_required: false }
questions: { reminder_every: 4h }         # ADR-0020
scheduler: { max_parallel_requests: 3 }   # ADR-0024
```

```yaml
# profiles/react-ts.yaml — stack profile (ADR-0022)
runners:
  unit:        { command: "pnpm vitest run {files}" }
  integration: { command: "pnpm vitest run -c vitest.int.ts {files}" }
  e2e:         { command: "pnpm playwright test {files}" }
  full_suite:  { command: "pnpm test:all" }
mutation: { tool: stryker, command: "pnpm stryker run --incremental --mutate {files}" }
rules:
  - { id: LINT-001, check: "pnpm eslint --max-warnings 0 {changed}" }
  - { id: TYPE-001, check: "pnpm tsc --noEmit" }
  - { id: SEC-020,  check: "gitleaks detect --no-git --source {changed}" }
forbidden_patterns: ["eslint-disable", "@ts-ignore", "\\.skip\\(", "\\.only\\("]
```

```yaml
# agents/developer.override.yaml — per-agent override (company or project)
agent: developer
tier: standard
effort: medium
fallback: [anthropic/claude-sonnet-5-5, local/qwen-coder]
requires: { tool_calls: true, min_context: 128000, structured_output: true }
```
