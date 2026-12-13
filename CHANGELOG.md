# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The project is not versioned yet: entries are grouped by wave until a first release.

## [Unreleased]

### Added
- **REQ-015 Kernel fixes from W1, the story loop** (lot 2.0a):
  - A run refused by the usage limit pauses the story until the reset time, with no defect. The step appends a `paused` record and fails with `USAGE_LIMIT`. `fx story run` refuses with `STORY_PAUSED` until then and resumes afterwards; `fx story status` prints `paused until <time>`. Each refused red attempt is recorded (`red_refused`).
  - The red gate and the fix round's red gate type-check the test files they changed (`RED_TYPECHECK`). They leave out the errors that code not written yet can still resolve, in tests that import a predicted file.
  - Existing tests that import a changed source file run with the story's checks (`impacted tests`); `fx check impacted` lists them for the spec writer.
  - After a developer, reviewer or verifier run, the paths it changed outside its writable paths are restored. A `discard` record names the agent. For the developer, the run also counts as a failed `writable paths` check.
  - A developer check that fails only in files the developer may not write ends the step at once. It becomes a dispute opened by the factory when those files are the story's tests, otherwise a `stuck` defect with `CHECK_OUT_OF_REACH`.
  - Agents receive an allowlisted environment (`agentEnv`): the proof variables, `LC_*`, `CLAUDE_CONFIG_DIR` and `FX_*`. Tokens and credentials such as `GH_TOKEN` and `ANTHROPIC_*` no longer reach them. The subscription login was checked with that environment before the story.
- **REQ-016 Kernel fixes from W1, review, specs and records** (lot 2.0b):
  - The reviewer no longer proves a finding with a mutation run. A finding whose proof runs the stack profile's mutation tool or command is classed `advisory` and its proof is not replayed. The reviewer playbook forbids mutation runs and test-gap findings, which the request's mutation pass finds.
  - `fx check debt <REQ-nnn>` lists the advisory findings of the request's latest reviews, the start of its mutation-debt stories.
  - The fix round's red gate checks the test budget over all the story's test files (`RED_OVER_BUDGET`).
  - The fail-before-code rule: the spec writer writes under `Notes` how each AC fails today. On the specs gate, the verifier refuses `ac-verifiable` for an AC that can hold before the story's code exists, or for a story whose `Notes` do not say how each AC fails.
  - `fx spec amend <REQ-nnn/S-n> --reason "<text>"`: checks the amended request folder and re-gates the story and its dependents. It then commits the amended files and records on the integration branch through a temporary index and appends an amendment record (`amendments.jsonl`).
  - `fx state sync` passes over an uncommitted file whose text equals the target's, and takes a records file that the target extends instead of refusing it with `STATE_DIVERGED`.
  - Override records carry a cause: `fx story retry` and `fx gate override` require `--cause code|test|spec|environment|kernel` (`OVERRIDE_CAUSE`).
  - `fx runs report --by step` and `--by request`. `fx check coverage` counts a template test title that starts with a full AC ID, which removes its standing false positive on REQ-007/S-1/AC-5.
  - Test-only stories (`kind: tests`, `KIND_INVALID` otherwise). Their red wants passing tests (`RED_TEST_FAILING`) and may write the story's predicted files outside `src/`. They have no green step and no review, and land as the red commit alone. The verifier judges them by `hold-on-current-code`.
- **REQ-017 Owning the W1 hotfix behaviours** (lot 2.0c, 4 test-only stories):
  - The tests of hotfixes #7 (the red gate's lint), #11 (proof replays in a clean environment, process group killed at the timeout) and #14 (a fix round resumes after its review red) now name the ACs of REQ-017/S-1, S-2 and S-3. Their bodies are unchanged and the "Hotfix outside the story loop" comments are gone, except the one over the agent environment tests of `env.test.ts`.
  - `.factory/mutation/equivalent.yaml` records the equivalent mutant named by #16 (`StringLiteral` in `lintDispute`, `src/story/dispute.ts`), and a unit test keeps the entry tied to the line of its expression.
- **REQ-018 Mutation debt, the W1 review's order** (lot 2.0d, 7 test-only stories):
  - New unit tests, no change under `src/`, prove behaviour the code already had and surviving mutants broke: the developer's helpers of `story/green.ts`, the decision check and checklist handling of `gate/run.ts`, the coverage, level and semantic item reports (`check/report.ts`, `measure/level-format.ts`, `gate/required-items.ts`), the decisions after green (`story/fix.ts`, `story/run.ts`, the mutation setting of `story/review.ts`), the review file's validation messages, `gate/verdict.ts` with `gate/override.ts`, and the loop settings of `story/config.ts`.
  - `pnpm mutation` on the integration branch: 80.98 % to 87.09 % over the whole kernel. All 11 files the stories target are now at or above 88 % (`story/green.ts` 60.56 to 98.33, `gate/override.ts` 58.02 to 96.30, `check/report.ts` and `measure/level-format.ts` 0 to 100).
- **REQ-019 Mutation debt, the rest and the equivalent mutants** (lot 2.0e, 6 test-only stories):
  - New unit tests, no change under `src/`, for the files the W1 review did not name: the equivalents file of `measure/mutation.ts`, the template titles of `check/coverage.ts`, the diff hunks of `check/forbidden.ts`, the writable globs of `story/scope.ts`, the project and playbook files (`spec/project.ts`, `spec/playbook.ts`) and the failure places of `story/reach.ts`.
  - `.factory/mutation/equivalent.yaml` records 53 more equivalent mutants (54 entries in all, 61 mutants counted), each tied to its expression by a unit test. The AC-1 of REQ-017/S-4 was amended: it asks for the entry of `story/dispute.ts` line 252 among others, no longer for exactly one.
  - `pnpm mutation` on the integration branch: 87.09 % to 90.82 % over the whole kernel. Every business logic file but `story/prompts.ts` (42.37 %, its text moves to playbook files in W2) is at or above 84 % (`measure/mutation.ts` 67.55 to 97.34, `check/coverage.ts` 68.10 to 91.43, `check/forbidden.ts` 74.55 to 84.55, `story/scope.ts` 65.67 to 95.52, `spec/project.ts` 75.00 to 94.05, `spec/playbook.ts` 79.27 to 95.12, `story/reach.ts` 77.68 to 91.96).
- **REQ-023 Request checks with installed dependencies, and agents with the tools they use** (lot 2.3b, 2 stories, the reviewer at effort medium, the test author, developer and verifier at `cache_ttl: 5m`; built by Local-Agent, verified by the orchestrator):
  - A stack profile may set `install: { command }`; `readProfileChecks` returns it. When the component's profile has one, `fx request check` runs it with `sh -c` at the worktree root, as a first check `install`, instead of linking the main checkout's `node_modules`, and a failed install stops the check. The factory's profile runs `pnpm install --offline --frozen-lockfile`, so `mutation-dry-run` no longer fails in the check worktree with `Cannot find package 'ai'`. Without `install`, the links stay as before.
  - `buildInvocation` adds `--tools=Bash,Read,Write,Edit` to every agent run (the `=` form, because `--tools` is variadic in Claude Code 2.1.307). The agents of 370 raw logs never called another tool.
  - Found at the end of the lot and fixed by hand on the integration branch (`fix(REQ-023/S-1)`, recorded with `fx story correct --cause kernel`): `excludeDependencyFolders` joined the root with the output of `git rev-parse --git-common-dir`, which is absolute in a linked worktree, so the first `fx request check` run from the integration worktree failed with ENOENT. It now uses `resolve`. Two integration tests (linked worktree: failed before the fix; main checkout).
  - Cost: 1.89 USD for the loop (2 stories, 8 runs), 0.58 USD for the two specs gates. `pnpm mutation` on the integration branch: 88.53 % over the whole kernel, as before the lot (the lot's new code is in `src/loop/` and `src/engine/`, outside the mutated files except `story/green.ts`).
- **REQ-022 Request run, request checks and the pull request of a request** (lot 2.3, 4 stories, the reviewer at effort medium, the test author, developer and verifier at `cache_ttl: 5m`):
  - `fx request run <REQ-nnn>` runs the request's stories that have not landed in dependency order (`storyOrder`, `src/story/order.ts`: dependencies first, then story number; `STORY_CYCLE` names a cycle, `DEPENDENCY_UNKNOWN` a dependency with no story file) and stops at the first story that does not land.
  - `fx request check <REQ-nnn>` runs, on a worktree of the integration branch's tip, the full unit and integration suites, the profile's test checks and rules, the AC ↔ test coverage of the request's stories and the profile's `request_checks` (the factory's: `pnpm mutation --dry-run`), and appends a `request_checked` record with the tip and the result. A worktree left by an interrupted check is removed first.
  - A failing test is attributed to the story its title's AC ID names (`REQ-nnn/S-n/AC-n`); the others are counted unattributed. `fx request check` prints `<story>: <n> failing tests` per story.
  - `fx request pr <REQ-nnn>` refuses a request whose stories have not all landed (`REQUEST_NOT_LANDED`) or whose tip has no passing check (`REQUEST_NOT_CHECKED`), or one already opened (`PR_EXISTS`); otherwise it pushes the integration branch and opens the PR with `gh` (`FX_GH_BIN` names a fake), with a body built from the records (stories and their `land` commits, runs and cost by step, specs-gate runs apart), and appends `pr_opened` with the URL.
  - The review proof of REQ-022/S-2's first finding: `fx story retry --cause test`, then the proof was corrected by hand (narrowed to the finding: exit 2 or "already exists") and recorded with `fx story correct`.
- **REQ-021 Agent prompt text in templates, and the prompt cache TTL** (lot 2.2, 3 stories, the reviewer at effort medium):
  - The agents' prompt wording lives in Markdown templates under `packages/kernel/playbooks/prompts/` (`red`, `red-tests`, `dispute`, `fix-red`, `green`, `review`, `diagnosis`, `verdict`, `rule-fail-before-code`, `rule-hold-on-current-code`, `facts`, `answers`, `findings`), rendered by the pure `renderTemplate` (`src/story/template.ts`: `{{name}}`, `{{#name}}…{{/name}}`, `{{^name}}…{{/name}}`, problems `TEMPLATE_UNKNOWN` and `TEMPLATE_UNCLOSED`). `promptTemplates()` (`src/loop/prompt-templates.ts`) loads them and the loop passes them to every prompt function. `src/story/prompts.ts` keeps no sentence (no string literal or template literal text part of more than three words). Every prompt is the same text as on `main` at `f26fb27`, byte for byte, for the inputs of the fixture files in `test/fixtures/prompts/`.
  - `.factory/project.yaml` may set `cache_ttl: 5m | 1h` for an agent (`agents:`). `5m` starts the engine with `FORCE_PROMPT_CACHING_5M=1`, `1h` with `ENABLE_PROMPT_CACHING_1H=1`; any other value gives `AGENT_CACHE_TTL_INVALID` and no setting. No agent of the factory sets it yet: the measured trial of the plan does.
  - The amendment of REQ-021/S-2's Notes (a review fix round adds new `it` cases with new titles) changed no AC. `cost_caps.story` was raised from 5 to 6 for S-2 only, with the user's approval, and set back to 5 after it landed.
  - `pnpm mutation` on the integration branch: 88.47 % to 90.07 % over the whole kernel; `src/story/prompts.ts` 42.37 % to 69.72 %, the new `src/story/template.ts` 83.04 %; `story/green.ts` 88.61 % to 84.71 % and `story/config.ts` 96.46 % to 95.16 %. Two entries of `equivalent.yaml` for `story/config.ts` (lines 120 and 144) no longer match, their lines moved.
- **REQ-020 Kernel follow-ups from lot 2.0, checks, records and the level count** (lot 2.1, 6 stories, the reviewer at effort medium):
  - `scripts/check-tests.ts` takes the lines of disabled tests from `disabledTestLines` (`src/check/test-rules.ts`), which ignores string literals: fixture text such as `describe.skip(` no longer fails `pnpm test`. Comments still count, as before.
  - A stack profile may list `test_checks` (`{ id, check }`). The red gate and the fix round's red gate run them after each test author run and refuse the red with `RED_TEST_CHECK`; the factory's profile runs `node scripts/check-tests.ts` (TST-003). Developer runs and the landing build gate do not run them.
  - `pnpm mutation --dry-run` runs Stryker's initial test run only (`Mutation dry run: passed|failed`); CI runs it as its last step on every pull request.
  - `fx state sync` merges the records files that both the checkout and the target extended (`mergeRecords`, ordered by `at`), prints `merged <path>: <n> local records not on origin/<main>`, and leaves no `STATE_DIVERGED` for them.
  - `fx spec amend <REQ-nnn/S-n> --reason "<text>" [--on <REQ-mmm>]` commits on the integration branch of the lot that needs the amendment, refuses a merged destination with `AMEND_BRANCH_MERGED`, lists only the files of this amendment, and commits its record with the amendment.
  - `fx story correct <REQ-nnn/S-n> --reason "<text>" --cause ... [--commit <sha>]` records a hand correction in `.factory/state/corrections.jsonl`. `fx level check` counts a correction like an override and leaves test-only stories out of the count (` (<n> test-only stories not counted)`).
  - The amendment of REQ-020/S-2's Notes (existing tests that read `node-ts.yaml` themselves) changed no AC.
  - `pnpm mutation` on the integration branch: 90.82 % to 88.47 % over the whole kernel, the new files `src/check/test-rules.ts` (69.90 %) and `src/story/correct.ts` (0 %: only an integration test reaches it, Stryker runs the unit tests) and the new lines of `story/green.ts` and `story/amend.ts` account for the fall.
- Specs of lot 2.0, kernel fixes from W1 (`docs/bootstrap/03-waves.md`): REQ-015 (the story loop, 6 stories) and REQ-016 (review, specs and records, 6 stories).
- Specs of test-only stories (REQ-016/S-6, `kind: tests`), of REQ-017 (owning the W1 hotfix behaviours #7, #11 and #14, and recording the equivalent mutant of #16, 4 stories), and of `fx state sync` over records `main` already extends (REQ-016/S-3, AC-5).
- Specs of the mutation-debt requests (W1 review, decision 3), all test-only: REQ-018 (the files the review names, in its order, 7 stories) and REQ-019 (the other files under 80 % and 53 equivalent mutants recorded, 6 stories), measured on `main` at `77a3e19` (80.98 %).
- Plan of W2 (`docs/bootstrap/03-waves.md`): eleven lots, 2.1 to 2.11, about 56 stories, in reverse pipeline order (each lot is used by the next one's build), with the cost estimate from W1 and lot 2.0 measures (about 135 USD).
- Specs of W2's first three lots: REQ-020 (kernel follow-ups from lot 2.0: check-tests ignores string literals, the red gates run the profile's test checks, Stryker's initial test run on every pull request, `fx state sync` merges records both sides extended, `fx spec amend` on the lot's branch, hand corrections and test-only stories in `fx level check`, 6 stories), REQ-021 (prompt text in playbook files, the prompt cache TTL per agent, 3 stories) and REQ-022 (`fx request run`: stories in dependency order, request checks on the integration branch, failing tests attributed to stories, the request's pull request, 4 stories).

### Changed
- `story_loop.max_green_runs` is 2 instead of 3 (W1 review, decision 3): no third developer run succeeded in W1.
- The reviewer runs at effort medium for W2's first ten reviewed stories, from REQ-020/S-1 (W1 review, decision 4), compared with the 24 stories reviewed at effort high (`docs/analyses/review-findings.md`).

### Fixed
- Disputes of the fix round's developer: `fx story run` takes an open dispute to the test author before the fix round too, as before green; once the green commit exists, an accepted ruling is judged like the fix round's tests (they load and pass the linter; a test that passes on the code in place is not refused) instead of by the red gate, which refused every story test; and a `dispute` commit after the review commit is in order. The fix round then resumes with the ruled tests (found while building REQ-015/S-4).

## W1 — One complete, measured story loop (2026-12-09)

Wave review: [docs/bootstrap/reviews/W1.md](docs/bootstrap/reviews/W1.md). 50 stories built at L1 by `fx story run`, 180 agent runs, 50.90 USD (notional, subscription). The L1 → L2 exit criterion is not met (`fx level check`: 2/10): W2 starts at L1 and promotion is checked during W2. ADR-0046 rejected for the MVP after the spike: the W3 Runner wraps the official engine.

### Added
- **REQ-006 Kernel fixes from W0**: each record carries the time it is written; `fx story retry` writes a build gate record; model and effort per agent from `.factory/project.yaml`, kept on run records; the developer may write predicted files outside `src`; state records committed with each landing; `fx state sync` after a merged PR; existing tests changed at red count as story tests.
- **REQ-014 Cost caps and the subscription engine**: `cost_caps.story` and `cost_caps.request` checked before every agent run (`COST_CAP_REACHED`); the engine runs on the subscription login, with `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` removed from its environment.
- **REQ-007 Playbooks v1**: playbook header and check; the engine receives the playbook body and default effort; prompts name the project layout, test commands and test budget; test author, developer, spec writer and reviewer playbooks.
- **REQ-008 Build checks**: `fx check coverage` (AC ↔ test titles); test budget in the red gate; forbidden patterns and stack profile rules at green and landing; source files classified as decision or I/O; the specs gate requires a unit AC for decision files; equivalent mutants recorded with a reason.
- **REQ-009 Disputes**: the developer returns an evidenced dispute, the test author rules on it (`fx story arbitrate`) and fixes the test in a `dispute` commit; beyond 2 disputes a human decides.
- **REQ-011 Review step**: one reviewer run per story after green, findings classified by their replayed proof, one fix round (`fx story review`, `fx story fix`); the build gate requires `review-closed`.
- **REQ-012 Verifier, escalation and level check**: infrastructure failures retried; verifier diagnosis before a defect; verifier on the specs gate; blocking questions, `fx inbox`, `fx question answer`, answers in prompts; `fx level check`.
- **REQ-013 Spike on the AI SDK over the claude CLI**: component `packages/spike` and `pnpm probe`, comparing tool calls, streaming, structured output and token usage per category.
- `README.md` and this changelog.
- MIT `LICENSE`.
- CI workflow (`.github/workflows/ci.yml`): lint, typecheck and tests on every pull request and on `main`.
- README banner in light and dark themes (`docs/assets/`), badges and quick links.

### Fixed
- Agent runs: permission rules are absolute (`//<worktree>/<path>`), so a `cd` in an agent's shell no longer drops the writable paths or the `test/**` deny.
- Red gate: ESLint runs on the test files a red changed (`RED_LINT`), so a lint error in a red test goes back to the test author instead of blocking the developer, who cannot edit tests. Messages about types the story has not written yet are left to green.
- Review: a finding's proof command is replayed with only an allowlisted environment (`PATH`, `HOME`, `TMPDIR`, locale, `TERM`, `USER`, `LOGNAME`, `SHELL`, `TZ`, `CI`), so the tokens and credentials in the environment of `fx` (`GH_TOKEN`, `ANTHROPIC_API_KEY`…) no longer reach it.
- Review: a proof command runs in its own process group, and the whole group is killed at the 120 s timeout, so a child such as `pnpm test` no longer outlives it.
- Review: a fix finding that is a test gap (a surviving mutant, a missing test) no longer stops the story with `review_red_failed`. When the fix round's new tests all pass on the green code, each finding's proof is replayed with them, the developer checks run without an agent, and the review closes on tests alone (`test(<target>): review`, then `review_fixed`); a proof that still fails gets the test author's second attempt, then the defect as before.
- Review: the fix round's red gate judges only the tests the round added, not the unchanged tests of a test file it edited. The round's tests are committed before the proofs are replayed (a proof may read the committed tree), and a failed round's commit is taken back with a `discard` record. In a round mixing a bug and a test gap, a finding whose proof now passes is closed by the tests, the others go to the developer when a new failing test names their criterion, and the review closes only once every proof succeeds after the fix.
- Review: a fix round resumes from git and the state records. When its tests are committed and recorded (`review_red`) but the developer stopped (usage limit, crash, Ctrl-C), a rerun no longer starts the test author again: the tests must still match their recorded fingerprints, every proof is replayed, the passing findings are closed, and the others go to the developer. A review commit left without a record (stopped while its proofs were replayed) is taken back with a `discard` record before a fresh round.
- Green: when the developer checks fail only because the linter rejects a story test, the factory opens the dispute itself (`dispute` step, claim "Opened by the factory"), naming the test that holds the first message, its criterion and the linter messages, instead of spending the developer's remaining runs on a test it may not edit. The test author rules on it as on any dispute (`test(<target>): dispute <n>`). A typed-lint message on a test that imports a module the story has not written yet (`no-unsafe-*` on a value typed `any`) is invisible to the red gate and appears only once the code exists. The dispute is not opened when a story test, a forbidden pattern or a source folder fails, when the changed source files have linter messages, at the dispute limit, or after a rejected ruling. The test author playbook asks to assert a field on its own rather than put an asymmetric matcher as an object-literal value.

### Quality
- 167 acceptance criteria, 595 tests (355 unit, 191 integration); `fx check coverage` reports 3 problems (1 false positive, 2 ACs over the test budget).
- Mutation 82.84 % on all business logic (`spec/` 90.52 %, `gate/` 83.40 %); 15 files under 80 %, listed as debt in the review.

## W0 — Bootstrap kernel (2026-12-07)

Wave review: [docs/bootstrap/reviews/W0.md](docs/bootstrap/reviews/W0.md). Autonomy level promoted from L0 to L1.

### Added
- **REQ-001 Toolchain and CLI**: pnpm workspace, strict TypeScript, ESLint, Vitest, Stryker, and the `fx` command with its command registry.
- **REQ-002 Spec format and validator**: `fx spec check`, with an in-memory file system for tests.
- **REQ-003 Gate script (layers 1 and 2)**: `fx gate <stage>`, `gate status` and `gate override`; checklist, anchors, fingerprints and gate records.
- **REQ-004 Story loop on headless Claude Code**: `fx story start|red|green|land|run|status|retry`; worktree per story, red gate, protected tests with integrity check, green step with the developer agent, commit order check, landing on the integration branch, resumable from git and state records.
- **REQ-005 Run measurement**: `fx runs report`; tokens per category, duration and computed cost per run, from dated price tables in `.factory/pricing`.
- Design (`docs/design`), 61 architecture decision records (`docs/decisions`), design system and bootstrap specs (`docs/bootstrap`).
- First end-to-end demo: one story run by `fx story run` with the real headless Claude Code, landed at the first attempt for $0.43.

### Quality
- 26 stories, 121 acceptance criteria, each covered by tests naming its ID.
- Mutation score above 80 % on `spec/` and `gate/`, above 95 % on `story/`.

## Repository

### Added
- Public GitHub repository, `main` published. History rewritten before publication so that every commit carries the GitHub noreply address.
