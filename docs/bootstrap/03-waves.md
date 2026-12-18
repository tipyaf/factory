# 03 — Waves and lots

A **lot** is one request, delivered by one PR, 3 to 8 stories (ADR-0056). A **wave** is several lots and ends with a **wave review**: promotion criteria (ADR-0052), measurements, plan for the next wave. Specs of a wave are written at its start; later waves below are outlines and will change.

| Wave | Goal | Level while building | Target level at exit |
|---|---|---|---|
| W0 | Bootstrap kernel | L0 | L1 |
| W1 | One complete, measured story loop | L1 | L2 |
| W2 | Chained stages for a whole request | L1 → L2 | L2 |
| W3 | Core: API, database, Runner, events | L2 | L2 |
| W4 | UI, authentication, PWA and push | L2 | L2 |
| W5 | Switch: the factory builds itself; deployment, mutation, UI acceptance | L2 → L3 | L3 |
| W6 | Onboarding, multiple providers, improvement | L3 | L3 → L4 |

## W0 — Bootstrap kernel (specified)
Built with Claude Code in interactive mode; every story validated by the user. Specs: [`/.factory/requests`](../../.factory/requests).

| Lot | Request | Stories |
|---|---|---|
| 0.1 | REQ-001 Toolchain and CLI | 4 |
| 0.2 | REQ-002 Spec format and validator | 6 |
| 0.3 | REQ-003 Gate script (layers 1 and 2) | 5 |
| 0.4 | REQ-004 Story loop on headless Claude Code | 7 |
| 0.5 | REQ-005 Run measurement | 4 |

Order: 0.1 → 0.2 → 0.3; 0.5 can start after 0.1; 0.4 needs 0.2, 0.3 and 0.5.
**Exit**: kernel suite green, mutation ≥ 80 % on `spec/` and `gate/` code, one demo story run end to end by `fx story run` → promotion to L1.
**Review**: [reviews/W0.md](reviews/W0.md) — exit criteria met; promoted to L1 on 2026-12-07; W1 adjusted there (new lot 1.0, disputes early).

## W1 — One complete, measured story loop (specified)
Built at L1: every story by `fx story run` (kernel scripts + headless Claude Code), the human validating gate results only; each human correction is an override record. Specs: [`/.factory/requests`](../../.factory/requests), REQ-006 to REQ-014. Plan from the [W0 review](reviews/W0.md#6-w1-plan-adjustments), decisions in [section 7](reviews/W0.md#7-decisions).

| Lot | Request | Stories |
|---|---|---|
| 1.0 | REQ-006 Kernel fixes from W0 (record times, retry gate record, model and effort per agent, predicted files writable, state records committed, `fx state sync`, changed tests run) | 8 |
| 1.0b | REQ-014 Cost caps per story and per request, engine on the subscription login (ADR-0066, ADR-0065) | 4 |
| 1.1 | REQ-007 Playbooks v1 (header and check, project facts in prompts, test author, developer, spec writer, reviewer) | 7 |
| 1.2 | REQ-008 Build checks (AC ↔ test coverage, test budget at red, forbidden patterns and profile rules, decision and I/O folders, unit AC for decisions, equivalent mutants) | 8 |
| 1.3a | REQ-009 Disputes (ADR-0011 point 6) | 6 |
| 1.3b | REQ-011 Review step (ADR-0017) | 5 |
| 1.4 | REQ-012 Verifier, escalation, questions and `fx level check` | 8 |
| 1.5 | REQ-013 Spike ADR-0046 on the subscription-backed engine (component `spike`, set up by hand first; ADR-0065) | 4 |

Order: 1.0 → 1.0b → 1.1 → 1.2 → 1.3a → 1.3b → 1.4 → 1.5, one lot after the other: lots in parallel would conflict on the state files at their second merge. Lot 1.0b comes right after 1.0 so that every later lot runs under the cost caps. Lot 1.3 is split in two requests because disputes and review together exceed 8 stories; disputes come first (W0 review, finding 3). `REQ-010` is skipped: it is reserved for test fixtures (`02-spec-format.md`).

Process per lot (decisions 2 and 3 of the W0 review; ADR-0016, ADR-0062):
- One integration branch `fx/REQ-<nnn>/integration` and **one PR to `main`** per lot. Stories run in `depends_on` order.
- The loop runs the kernel of the main checkout, so a lot's kernel changes take effect only once its PR is merged: **merge each lot before starting the next**. After the merge, `fx state sync` (from lot 1.0) brings `main` into the main checkout and keeps its records.
- State records are committed with each landing (from lot 1.0; by hand for lot 1.0's own landings); specs gate records are committed with the specs.
- Before the PR, on the integration branch, by script or by hand until W2: `pnpm typecheck`, `pnpm lint`, `pnpm test` (the full suite, ADR-0016), and from lot 1.2 `fx check coverage`. A failure goes back to its story for one fix round.
- Models and efforts per agent come from `.factory/project.yaml` (ADR-0063); from lot 1.0b, so do the cost caps (`cost_caps`, ADR-0066). The engine runs on the user's subscription login, never on an API key (ADR-0065).

Chore outside the story loop: a GitHub Actions workflow running `pnpm lint`, `pnpm typecheck` and `pnpm test` on every PR and on `main` (decision 7 of the W1 specs review). It belongs to no component, so it is written by hand, in its own small PR, after the W1 specs PR is merged and before lot 1.0 starts; from then on it replaces the full suite run by hand before each lot's PR.

**Exit**: 10 consecutive stories with no human correction of a gate → L2, computed by `fx level check` (lot 1.4) and confirmed at the W1 review.
**Review**: [reviews/W1.md](reviews/W1.md) — all eight lots delivered, 50.90 USD for 50 stories; exit criterion not met (`fx level check` 2/10): W2 starts at L1, promotion during W2; AI SDK rejected for the MVP (ADR-0046); lot 2.0 of kernel fixes before W2's lots (decisions of 2026-12-09, section 7).

## W2 — Chained stages (planned; lots 2.0 to 2.3 specified)
Design dossier files and a command-line design session; breakdown, architecture and specs stages with their gates; per-request integration branch, full suite once, PR; a file-based scheduler that chains stages and serializes predicted overlaps (ADR-0024). Stuck-detection thresholds calibrated from W1 data.

**Before W2's lots: lot 2.0, kernel fixes from W1** ([W1 review](reviews/W1.md#6-w2-plan-adjustments), decisions of 2026-12-09 in [section 7](reviews/W1.md#7-decisions)). Built by the loop at L1, like lot 1.0, before any other W2 lot. Its kernel changes hold twelve stories, split in two requests, one PR each, as lot 1.3 was; a third request of four test-only stories follows them, then the mutation-debt requests (decision 3), thirteen test-only stories in two requests, since a lot holds at most eight (ADR-0056). Specs: [`/.factory/requests`](../../.factory/requests), REQ-015 to REQ-019.

| Lot | Request | Stories |
|---|---|---|
| 2.0a | REQ-015 Kernel fixes from W1, the story loop (usage-limit pause and refused red attempts, red type check of test files, impacted tests with the story's checks and `fx check impacted`, changes outside the writable paths restored, failures out of the developer's reach stop the step, agent environment allowlist after a login probe) | 6 |
| 2.0b | REQ-016 Kernel fixes from W1, review, specs and records (fix round test budget, reviewer without mutation-run proofs and `fx check debt`, fail-before-code rule, `fx spec amend`, override cause, runs by step and request, template titles in coverage, `fx state sync` over records `main` extends, test-only stories `kind: tests`) | 6 |
| 2.0c | REQ-017 Owning the W1 hotfix behaviours (red gate lint #7, proof replay isolation #11, fix round resume #14: their tests renamed to name ACs; the equivalent mutant of #16 recorded; #13's is not equivalent), all `kind: tests` | 4 |
| 2.0d | REQ-018 Mutation debt, the W1 review's order (`story/green.ts`, `gate/run.ts`, `check/report.ts` with `measure/level-format.ts` and `gate/required-items.ts`, `story/fix.ts` with `story/run.ts` and `story/review.ts`, `gate/verdict.ts` with `gate/override.ts`, `story/config.ts`), all `kind: tests` | 7 |
| 2.0e | REQ-019 Mutation debt, the rest and the equivalent mutants (`measure/mutation.ts`, `check/coverage.ts`, `check/forbidden.ts` with `story/scope.ts`, `spec/project.ts` with `spec/playbook.ts`, `story/reach.ts`; 53 equivalent mutants recorded), all `kind: tests` | 6 |

Order: 2.0a → 2.0b → 2.0c, each merged before the next (the loop runs the main checkout's kernel). `story_loop.max_green_runs` is 2 from these specs on (W1 review, decision 3). REQ-015/S-6 is built only if its login probe passes; otherwise it is removed by amendment and the allowlist waits for W3. REQ-017's stories are written without `kind` (the key exists once REQ-016/S-6 lands); they get `kind: tests` with `fx spec amend` and are re-gated before they run. Then 2.0d → 2.0e, the mutation-debt requests (decision 3): measured on `main` at `77a3e19` (80.98 % as recorded in REQ-018's measurement note, 19 business logic files under 80 %), they follow the review's order, and REQ-019/S-6, which records the equivalent mutants, runs after every other story of both. `story/prompts.ts` is left out of them pending a decision (question 1 of their specs PR). The reviewer's 10-story trial at effort medium (decision 4) moves to W2's first code lots: `kind: tests` stories have no review. The review's story 8 became REQ-016/S-6 (the story kind) and REQ-017 (option A of the lot 2.0 specs question, 2026-12-09).

**W2's lots** (plan of 2026-12-12, after lot 2.0 landed). Built by the loop at L1 (the user's decision of 2026-12-12: `fx level check` says 12/10, but promotion is decided at the W2 review, once it counts hand corrections and treats test-only stories deliberately, REQ-020/S-6). The lots run in reverse pipeline order: each one gives the next one's build a tool it uses, so the factory runs its own new stages as early as possible. First the kernel follow-ups that keep `pnpm test` and the records sound on every later lot (2.1); then the agents' prompts out of `story/prompts.ts` (2.2), which unblocks its tests debt; then the request run (2.3), which runs every later lot from 2.4 on; then the request gates, the specs, architecture and breakdown stages, the design dossier and the scheduler. Specs: [`/.factory/requests`](../../.factory/requests), REQ-020 to REQ-024; the later lots' specs are written when the lot before them is merged, with their requests numbered then.

| Lot | Request | Stories | Depends on | Estimate (USD) |
|---|---|---|---|---|
| 2.1 | REQ-020 Kernel follow-ups from lot 2.0, checks, records and the level count (check-tests ignores string literals; the red gates run the profile's test checks; Stryker's initial test run on every pull request; `fx state sync` merges records both sides extended; `fx spec amend` on the lot's branch; hand corrections and test-only stories in `fx level check`) — specified | 6 | — | 14.4 + 1.7 gates |
| 2.2 | REQ-021 Agent inputs, prompt text in playbook files and the prompt cache (prompt templates and the test author's prompts; the developer's, reviewer's and verifier's prompts; prompt cache TTL per agent) — specified | 3 | 2.1 | 7.2 + 0.8 |
| 2.3 | REQ-022 Request run, stories in order, request checks and the pull request (`fx request run` in dependency order; request checks on the integration branch; failing tests attributed to stories; `fx request pr`) — specified | 4 | 2.1 | 9.6 + 1.1 |
| 2.3b | REQ-023 Request checks with installed dependencies, and agents with the tools they use (`fx request check` installs with the profile's `install` command instead of linking `node_modules`, which Stryker's sandbox does not follow; every agent run gets `--tools=Bash,Read,Write,Edit`, 26 to 36 % of the loop's cost in token-consumption.md (removed in lean mode, see git history)) — specified | 2 | 2.3 | 4.8 + 0.6 |
| 2.4 | REQ-024 Lot 2.4's tests debt (mutation debt of lot 2.3's request files — `story/request.ts` 43.48 % and `story/pr-body.ts` 42.24 % on lot 2.3's mutation run, under ADR-0014's 80 %; the stale `EQUIVALENT_STALE` entry `gate/run.ts:102 ArrayDeclaration` dropped; the hotfix tests of tests-without-ac.md (removed in lean mode, see git history) owned by AC-named tests — #12, #13 and #21 fix round, #16 lint dispute, #11 agent environment; the `STORY_KIND_TESTS` refusals and the `land` next step proved) — specified, first lot run by `fx request run`; the rows that wait (lot-2-4-scope.md (removed in lean mode, see git history)): the `CHECKLIST_MISSING` path fix, the kind decisions out of io, the `story/prompts.ts` survivors | 7 | 2.2, 2.3b | 2.1 + 2.0 |
| 2.5 | REQ-025 Stuck detection and record gaps (a run past its per-step threshold, computed from the run records by the ADR-0028 method, raises one alert, [stuck-detection-data.md](../analyses/stuck-detection-data.md); the error reason of a failed run in `runs.jsonl`; `verify` step records and the reason of a discard; the actor of an override and of a correction; `fx check debt` names the stories with no review; `.claude/worktrees` out of `eslint .` and of the toolchain tests' temp workspace) — specified | 6 | 2.3 | 14.4 + 1.7 |
| 2.6 | REQ-027 Request gates and the acceptance stage (gates on a request target; `checklists/<stage>.yaml` per request; an attributed failure sends its story to one fix round; the hotfix REQ-026, the agent sandbox, took REQ-026) — specified, [lot-2-6-scope.md](../analyses/lot-2-6-scope.md) | 6 | 2.3, 2.5 | 14.4 + 1.7 |
| 2.7 | REQ-028 The specs stage (the `specs` stage gates a request: items, checklist, stories gated first; the verifier judges a request; a landed story's Notes amended without the verifier; `fx spec amend REQ-nnn` re-gates every stale story, then the request; `fx spec write` runs the spec writer in a worktree, stages what it left, checks, copies, gates and commits; SEC-089, REQ-026, is a dependency) — specified, [lot-2-7-scope.md](../analyses/lot-2-7-scope.md) | 7 | 2.6 | 16.8 + 2.5 |
| 2.8 | REQ-030 The architecture stage (the technical plan `architecture.md` and the ADR proposals `adr/P-<n>.md` with a checker; the `architecture` stage on a request, its gate and verifier; `fx spec architect` runs the architect in a worktree through REQ-028's staging and copy, then gates and commits; the specs stage reads the plan; a run whose target is a request is capped by `cost_caps.request`; SEC-089, REQ-026, is a dependency) — specified, [lot-2-8-scope.md](../analyses/lot-2-8-scope.md) | 8 | 2.7 | 19.2 + 2.2 |
| 2.9 | REQ-031 The breakdown stage (the planner agent splits a request into stories in `breakdown.md`, each with its component, dependencies and the needs it serves, the needs being the items of the request's Scope, mapped both ways by script; the breakdown gate; `fx spec breakdown`; the architecture stage reads the breakdown and re-gates with it; **predicted files stay with the architecture stage** (REQ-030), as the design puts them after the breakdown and a planner that reads no code cannot name them) — specified, [lot-2-9-scope.md](../analyses/lot-2-9-scope.md) | 6 | 2.8 | 14.4 + 1.7 |
| 2.10 | REQ-032 Design dossier files and the command-line design session (one `designer` agent, the Domain and Product roles, in a worktree through REQ-030's staging and copy; the dossier `dossier/{domain,decisions,questions}.md` with a checker, the answers in `answers.md` written by the kernel only; the `design` stage on a request with its gate and verifier; `fx design REQ-nnn` asks the open blocking questions in a terminal; **the dossier's validation is the human's**: `fx design validate REQ-nnn`, a terminal-only command, refused inside an agent run, whose `design_validated` record, bound to the gate's fingerprints, no sandboxed agent can write once REQ-026 is built; the breakdown stage reads a validated dossier; the designer runs at Opus 5.5 / medium, ADR-0063) — specified, [lot-2-10-scope.md](../analyses/lot-2-10-scope.md) | 7 | 2.9 | 16.8 + 2.0 |
| 2.11 | REQ-033 The file-based scheduler (`fx schedule` with `status`, `plan`, `run`, `hold`, `resume` and `stop`: a deterministic script, no agent, that reads each request's stage from its gate and step records and starts the next stage as a child `fx` command; the human's rank and request dependencies in `.factory/backlog.yaml`; requests whose predicted files overlap an in-flight request, or whose files changed on `main`, wait, and every deviation from the rank is recorded with its reason; the ceiling `scheduler.max_parallel` defaults to 1 and the stages that write the main checkout are exclusive; a failed stage blocks its request and what depends on it, a usage-limit pause waits; one lease per repository created without following a link, and the stage commands refuse beside a live scheduler; the design, the validation, `fx spec amend` and the merge stay the person's; the merge queue stays W3's) — specified, [lot-2-11-scope.md](../analyses/lot-2-11-scope.md) | 9 | 2.10 | 21.6 + 2.5 |
| 2.13 | REQ-037 Toolchain self-check (P-10 with P-20: a plain-JavaScript launcher `bin/fx.js` refuses a Node outside the kernel's `engines` before loading TypeScript; `fx` checks the tools each command needs, `git`, `gh`, `pnpm` and the sandbox, and stops with one message naming each problem and its fix, exit 2; the red step checks the agent's `node` against the project's `engines` or `.nvmrc`, the runner programs, the worktree's dependency links and the sandbox, and stops before the test author runs with an `environment_refused` record) — specified; off the 2.5→2.11 chain, built when a parallel build slot frees | 3 | — | 7.2 + 0.8 |
| 2.14 | REQ-038 Gate canaries (P-15: `scripts/gate-canaries.ts` runs each real deterministic gate, `fx spec check`, `fx gate specs`, `fx gate build`, `fx check coverage` and the profile's test checks, as a child process on good and bad fixture projects and asserts the real exit code and problem code; it fails when a gate has no good and bad canary or when a stub `fx` that passes everything would pass; CI runs it in the `suite` job) — specified; off the 2.5→2.11 chain, built when a parallel build slot frees | 2 | — | 4.8 + 0.6 |
| 2.18 | REQ-042 TypeScript 7 migration (the Dependabot pull requests #142 and #143 must pass: the manifests and the lockfile pin typescript 7.0.2 together and `pnpm typecheck` passes; lint passes with type-aware rules running, a typescript-eslint bump or lint-only alias only if TS7 requires it; `scripts/check-toolchain-pins.ts` computes the pins, runs in test and CI; tests and the Stryker dry run pass on 7.x; supersedes #142/#143) — specified; off the 2.5→2.11 chain | 3 | — | 7.2 + 0.8 |
| hotfix | REQ-043 Error hotfix (error root-cause study §4, user decision 2026-12-16/17, hotfix lane ADR-0067: `scripts/preflight.sh` runs the cheap checks on the committed head, `scripts/preflight-check.ts` checks its summary block against the pull request head; the preflight refuses `npx`/`dlx` of a package that is not a dependency; `check-platform-tests` requires `withStoryRepo` and specs-gate test files in the macOS list; the context guard refuses new tool calls at the 60 % stop except the handoff; the red step lets the test author fix lint and type errors on its own tests; playbook rules and `docs/kernel/attack-checklist.md`; the reviewer at effort high for one lot, compared by `fx runs report --agent reviewer --by effort`) — specified | 7 | — | 16.8 + 2.0 |

About 71 stories, 64 of them code (lot 2.4's seven are test-only). **Estimate**: a code story costs 2.40 USD (lot 2.0b, 14.38 USD for 6 stories, review and fix rounds about 60 % of it) to 3.30 USD (REQ-015, 19.80 USD for 6); a test-only story 0.30 USD (REQ-018's red runs, 0.19 to 0.34); a specs gate about 0.28 USD. Lots 2.1 to 2.3: about 31 USD of builds and 3.6 USD of gates, each request under its 40 USD cap. W2 as a whole: about 176 USD (the lot table, lots 2.1 to 2.11, sums to 176.2 USD: 155.7 of builds and 20.5 of gates), depending on fix rounds; lot 2.11's nine stories are one over ADR-0056's three to eight, each story kept under the 5 USD cap ([lot-2-11-scope.md](../analyses/lot-2-11-scope.md), "Cost and size").

**Trials** (closed in lean mode, 2026-12-15): the reviewer at effort medium (REQ-020 to REQ-022/S-1) and the 5-minute cache TTL trials stay as configured in `.factory/project.yaml`; their analysis files were removed, see git history.

**Process**. Lot 2.3b (REQ-023, two stories, kept small so lot 2.4 starts on its fixes) runs after lot 2.3 is merged and before lot 2.4. Lots 2.1 to 2.3 are built story by story with `fx story run`, by hand, like lot 2.0; from lot 2.4, `fx request run` builds each lot and `fx request pr` opens its pull request. Kernel defects that block the loop go through the hotfix lane (ADR-0067), not through these lots. The specs gates of a lot run before its build, on its merged specs.

**Left out of W2**: the red gate's mutation proof (W5, ADR-0014); red retries on test author mistakes (four `red_refused` in lot 2.0: REQ-016/S-2, S-3 and S-4 cleared by the second attempt; S-5's second attempt ended in error on the usage limit and its red cleared by the resumed run after the pause; measured again at the W2 review); moving the state records out of the main checkout (W3, with the database; `fx state sync` merges them in the meantime, REQ-020/S-4).

**W2 closing** (decided 2026-12-15, docs/bootstrap/04-user-needs.md, wave plan): one retrospective for W2, generated by a script from the run, gate and step records, then read by the user (P-12; it replaces per-lot findings; per part of the wave if the wave is too large); the coordination log is rotated once no build writes to it, closed entries moving to a dated archive with a one-paragraph summary (P-14); the promotion to L2 is decided at the W2 review, from `fx level check` with the hand corrections counted.

**Exit**: requests flow from validated design to PR with the human only at design and PR review.

## W3 — Core (outline)
Headless core in TypeScript (ADR-0038): API, SQLite database and migration path to Postgres, state records moved from files to the database, typed SSE events, Runner on the chosen library with the A/B harness (ADR-0057), measurement and comparability groups (ADR-0047), alerts (ADR-0028).
Every W3 lot obeys the security baseline [ADR-0068](../decisions/ADR-0068-security-baseline.md) and cites the items of the [security checklist](../analyses/security-checklist-w3-w5.md) it touches; a one-story request turning on the engine's OS sandbox for every agent run (SEC-089) comes first, then lot 3.0, security foundations, before any database code.

## W4 — UI (outline)
Pinned libraries (ADR-0060) and design system (ADR-0051): shell and three layouts, board, request view, context panel, inbox and questions, decisions with Contest, command palette, document reader; authentication with Better Auth (ADR-0058) and roles; last lot: PWA and web push (ADR-0061). UI acceptance at 390, 1024 and 1440 px.
Every W4 lot obeys [ADR-0068](../decisions/ADR-0068-security-baseline.md) (OAuth only, allowlist, sessions, headers, push) and cites its [checklist](../analyses/security-checklist-w3-w5.md) items; the authentication lot starts after W3's Runner isolation (SEC-091).

## W5 — Switch (outline)
Design session in the UI with mockups and annotations; the factory takes its own requests through its UI and Runner; acceptance stage complete (E2E, UI acceptance ADR-0015, mutation ADR-0014, spec promotion); deployment stage (ADR-0032).
Every W5 lot obeys [ADR-0068](../decisions/ADR-0068-security-baseline.md) and cites its [checklist](../analyses/security-checklist-w3-w5.md) items (passkey step-up for sensitive actions, sandboxed mockups, work only from allowlisted accounts, deployment secrets, access only through a private network).
**Exit**: 2 requests end to end without human action outside design and PR review → L3.

## W6 — Reach (outline)
Onboarding existing projects (design section 08), other providers and confidentiality routing (ADR-0027), project index and consultation (ADR-0048), continuous improvement at level "suggestion" (ADR-0029, ADR-0059), host-application integration after that.
