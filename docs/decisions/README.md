# Decisions (ADR)

One short file per decision. An accepted decision is not reopened unless a new ADR supersedes it.

| ADR | Subject | Status |
|---|---|---|
| [0001](ADR-0001-readiness-gate-three-layers.md) | Three-layer "ready for next stage" gate | Accepted |
| [0002](ADR-0002-new-sdd.md) | A new SDD, not based on the previous framework | Accepted |
| [0003](ADR-0003-llm-agents-and-scripts.md) | About a dozen LLM agents, everything else in deterministic scripts | Accepted |
| [0004](ADR-0004-multi-provider-runner.md) | In-house Runner on a multi-provider library | Accepted |
| [0005](ADR-0005-pre-factory-scripts-claude-code.md) | Pre-factory: scripts + headless Claude Code | Accepted |
| [0006](ADR-0006-mvp-standalone-separate-core.md) | MVP as a standalone application with a separate headless core | Accepted |
| [0007](ADR-0007-pipeline-order.md) | Pipeline order: architect before specs, acceptance testing before the PR | Accepted |
| [0008](ADR-0008-self-hosted-docker-execution.md) | Self-hosted docker compose, one isolated execution per task | Accepted |
| [0009](ADR-0009-state-git-and-database.md) | State: knowledge in git, operational state in a database | Accepted |
| [0010](ADR-0010-ui-stack-react-spa-sse.md) | UI: React SPA fed by an SSE event stream | Accepted |
| [0011](ADR-0011-tdd-protected-tests.md) | TDD: tests written before code by a dedicated agent, off-limits to the dev | Accepted |
| [0012](ADR-0012-essential-tests-budget.md) | Test what matters: a test budget | Accepted, amended by ADR-0077 |
| [0013](ADR-0013-mutation-testing-per-story.md) | Mutation testing per story, targeted at business logic | Superseded by ADR-0014 |
| [0014](ADR-0014-mutation-testing-per-request.md) | Mutation testing once per request, non-blocking | Accepted |
| [0015](ADR-0015-ui-acceptance-without-screenshots.md) | UI acceptance against mockups, without screenshot comparison | Accepted |
| [0016](ADR-0016-pr-and-full-suite-per-request.md) | One PR and one full suite run per request | Accepted |
| [0017](ADR-0017-autonomy-without-abandoned-mechanisms.md) | Autonomy, without reusing mechanisms the reference abandoned | Accepted |
| [0018](ADR-0018-artifacts-in-project-repo.md) | Project artifacts in its repository, in an isolated folder | Accepted |
| [0019](ADR-0019-rules-mandatory-and-default.md) | Layered rules: mandatory or default | Accepted |
| [0020](ADR-0020-question-framework.md) | Question framework after design | Accepted |
| [0021](ADR-0021-continuous-flow-optional-sprints.md) | Continuous flow, optional sprints | Accepted |
| [0022](ADR-0022-compliance-executable-rules.md) | Code compliance through executable rules | Accepted |
| [0023](ADR-0023-prioritization-human-rank.md) | Prioritization by human rank and dependencies | Accepted |
| [0024](ADR-0024-parallelism-predict-and-serialize.md) | Parallelism: predict overlaps and serialize | Accepted |
| [0025](ADR-0025-roles-per-project.md) | Five roles, assigned per project | Accepted |
| [0026](ADR-0026-provider-fallback.md) | Provider fallback: declared and compliant | Accepted |
| [0027](ADR-0027-confidentiality-levels.md) | Confidentiality: data levels and allowed providers | Accepted |
| [0028](ADR-0028-alert-thresholds-from-history.md) | Alert thresholds relative to history | Accepted |
| [0029](ADR-0029-progressive-continuous-improvement.md) | Continuous improvement with progressive autonomy | Accepted |
| [0030](ADR-0030-targeted-upgrade-poorly-tooled-projects.md) | Poorly tooled projects: targeted upgrade | Accepted |
| [0031](ADR-0031-repo-rights-machine-account.md) | Repository rights: minimal machine account | Accepted |
| [0032](ADR-0032-deployment-staging-then-production.md) | Deployment: staging then production, automatic rollback | Accepted |
| [0033](ADR-0033-post-production-intake-drafts.md) | Requests raised after production: drafts to validate | Accepted |
| [0034](ADR-0034-updates-core-and-overrides.md) | Updates: versioned core and overrides | Accepted |
| [0035](ADR-0035-monorepo-then-multi-repo.md) | Monorepo in the MVP, multi-repository afterwards | Accepted |
| [0036](ADR-0036-one-company-per-installation.md) | One company per installation | Accepted |
| [0037](ADR-0037-language-policy.md) | Language policy | Accepted |
| [0038](ADR-0038-backend-typescript-node.md) | Backend in TypeScript/Node, Python only as CLI sidecars | Accepted |
| [0039](ADR-0039-no-acceptance-agent.md) | No dedicated acceptance agent | Accepted |
| [0040](ADR-0040-embedded-auth-library.md) | Authentication through an embedded library | Accepted |
| [0041](ADR-0041-rule-selection-and-pinning.md) | Deterministic rule selection, rules pinned per request | Accepted |
| [0042](ADR-0042-failure-and-retry-policy.md) | Failure and retry policy | Accepted |
| [0043](ADR-0043-flaky-tests.md) | Flaky tests: flag and fix, never quarantine | Accepted |
| [0044](ADR-0044-usability-analytics.md) | Privacy-respecting usability analytics | Accepted |
| [0045](ADR-0045-provider-terms-findings.md) | Model provider terms: findings and constraints | Accepted |
| [0046](ADR-0046-multi-provider-library-spike.md) | Multi-provider library: Vercel AI SDK, confirmed by a wave-1 spike | Rejected for the MVP (2026-12-09, W1 review, decision 2); to be checked again when a second provider returns (W6) |
| [0047](ADR-0047-run-comparability.md) | Run comparability groups | Accepted |
| [0048](ADR-0048-consultation-and-project-index.md) | Consultation requests and project index | Accepted |
| [0049](ADR-0049-ui-direction-cockpit-board.md) | UI direction: cockpit board (mix of directions A and C) | Accepted (layout will evolve once built) |
| [0050](ADR-0050-responsive-ui-smartphone.md) | Responsive UI, usable on a smartphone | Accepted |
| [0051](ADR-0051-design-system-v1.md) | Design principles and first design system | Accepted |
| [0052](ADR-0052-autonomy-ladder.md) | Autonomy ladder for building the factory | Accepted |
| [0053](ADR-0053-bootstrap-kernel.md) | Minimal bootstrap kernel, written at L0 | Accepted |
| [0054](ADR-0054-spec-format.md) | Spec format: Markdown with YAML front matter | Accepted |
| [0055](ADR-0055-factory-folder.md) | Factory folder in a project: `.factory/` | Accepted |
| [0056](ADR-0056-waves-and-lots.md) | Waves and lots: pipeline first, UI after | Accepted |
| [0057](ADR-0057-runner-switch-per-agent.md) | Engine switch agent by agent, after an A/B replay | Accepted |
| [0058](ADR-0058-better-auth.md) | Authentication library: Better Auth | Accepted |
| [0059](ADR-0059-improvement-values.md) | Continuous improvement values | Accepted |
| [0060](ADR-0060-ui-libraries.md) | UI libraries | Accepted |
| [0061](ADR-0061-pwa-push-wave.md) | PWA and web push in wave 4 | Accepted |
| [0062](ADR-0062-state-records-committed-with-landing.md) | State records are committed with the landing | Accepted |
| [0063](ADR-0063-model-and-effort-per-agent.md) | Model and effort per agent, in configuration and on run records | Accepted |
| [0064](ADR-0064-agent-output-files.md) | Structured agent outputs as files under `.fx/` | Accepted |
| [0065](ADR-0065-anthropic-through-subscription.md) | MVP model provider: Anthropic, through the user's subscription | Accepted |
| [0066](ADR-0066-configurable-cost-caps.md) | Configurable cost caps per story and per request | Accepted |
| [0067](ADR-0067-kernel-hotfix-lane.md) | Kernel hotfix lane | Accepted |
| [0068](ADR-0068-security-baseline.md) | Security baseline for W3, W4 and W5 (secrets, database, OAuth authentication, API and web, agent isolation, supply chain, audit, threat model) | Accepted |
| [0069](ADR-0069-session-context-guard.md) | Session context guard: compact at 35-45 %, hand off and clear at 55 %, stop at 60 % (project hook) | Accepted |
| [0070](ADR-0070-kernel-agent-context-management.md) | Kernel agent context management (ADR-0069's rule for the agents the kernel runs: working window, measure first, hard stop in enforce, bounded tuning) | Accepted |
| [0071](ADR-0071-factory-box-linux-sandbox.md) | The factory box: a Linux sandbox machine, local or remote | Accepted with amendments (design agreed with the user on 2026-12-15; the spike of the same day confirmed it on a Mac and amended it, see "Amendments from the spike") |
| [0075](ADR-0075-component-library.md) | The component library: atoms, at most ten molecules, and entry rules (UN-15) | Accepted (2026-12-30) |
| [0077](ADR-0077-useful-tests-only.md) | Useful tests only: when a test is written, at which level, how one is merged or removed (UN-50) | Accepted (user, 2026-12-30) |
| [0078](ADR-0078-fewer-review-rounds.md) | Fewer review rounds: nothing that blocks is put off, a fresh reader before each paid round and each push, a correction closes the class (UN-51) | Accepted (user, 2026-12-31) |
| [0079](ADR-0079-no-legacy.md) | No legacy: a known defect enters the main version only as a last resort, with four conditions and the yes of the user (UN-52) | Accepted (user, 2026-12-31) |

## Open (proposed, not decided)
| ADR | Subject | Status |
|---|---|---|
| [0072](ADR-0072-installs-on-another-machine.md) | Installs on another machine: gateway in front of the core, row-level security in Postgres (UN-34) | Accepted for the need, what the row-level security separates, and the reach (user, 2026-12-23); the rest is proposed until the W5 deployment specs |
| [0073](ADR-0073-runner-container-exceptions.md) | Runner container: no image, a root made from the machine's own folders, and one exception on `/proc` | Accepted (user, 2026-12-23) |
| [0074](ADR-0074-one-state-folder-per-request.md) | State records: one folder per request, one reader, and a `landed` record that names its commit | Proposed (with the specs of REQ-084); the need, P-46, is agreed by the user (2026-12-20) |
| [0076](ADR-0076-stop-for-a-cause.md) | A running process is stopped for a named cause, never for its duration (UN-49) | Accepted (user, 2026-12-30), the five causes included. `scripts/watch-run.ts` stops a command by itself for three of them (lost, useless result, a nearly full disk); a person judges the rest, and the kernel's own runs wait for a later request. |
