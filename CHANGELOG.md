# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The project is not versioned yet: entries are grouped by wave until a first release.

## [Unreleased]

### Added
- `README.md` and this changelog.
- MIT `LICENSE`.
- CI workflow (`.github/workflows/ci.yml`): lint, typecheck and tests on every pull request and on `main`.
- README banner in light and dark themes (`docs/assets/`), badges and quick links.

### Fixed
- Red gate: ESLint runs on the test files a red changed (`RED_LINT`), so a lint error in a red test goes back to the test author instead of blocking the developer, who cannot edit tests. Messages about types the story has not written yet are left to green.
- Review: a finding's proof command is replayed with only an allowlisted environment (`PATH`, `HOME`, `TMPDIR`, locale, `TERM`, `USER`, `LOGNAME`, `SHELL`, `TZ`, `CI`), so the tokens and credentials in the environment of `fx` (`GH_TOKEN`, `ANTHROPIC_API_KEY`…) no longer reach it.
- Review: a proof command runs in its own process group, and the whole group is killed at the 120 s timeout, so a child such as `pnpm test` no longer outlives it.
- Review: a fix finding that is a test gap (a surviving mutant, a missing test) no longer stops the story with `review_red_failed`. When the fix round's new tests all pass on the green code, each finding's proof is replayed with them, the developer checks run without an agent, and the review closes on tests alone (`test(<target>): review`, then `review_fixed`); a proof that still fails gets the test author's second attempt, then the defect as before.
- Review: the fix round's red gate judges only the tests the round added, not the unchanged tests of a test file it edited. The round's tests are committed before the proofs are replayed (a proof may read the committed tree), and a failed round's commit is taken back with a `discard` record. In a round mixing a bug and a test gap, a finding whose proof now passes is closed by the tests, the others go to the developer when a new failing test names their criterion, and the review closes only once every proof succeeds after the fix.
- Review: a fix round resumes from git and the state records. When its tests are committed and recorded (`review_red`) but the developer stopped (usage limit, crash, Ctrl-C), a rerun no longer starts the test author again: the tests must still match their recorded fingerprints, every proof is replayed, the passing findings are closed, and the others go to the developer. A review commit left without a record (stopped while its proofs were replayed) is taken back with a `discard` record before a fresh round.
- Green: when the developer checks fail only because the linter rejects a story test, the factory opens the dispute itself (`dispute` step, claim "Opened by the factory"), naming the test that holds the first message, its criterion and the linter messages, instead of spending the developer's remaining runs on a test it may not edit. The test author rules on it as on any dispute (`test(<target>): dispute <n>`). A typed-lint message on a test that imports a module the story has not written yet (`no-unsafe-*` on a value typed `any`) is invisible to the red gate and appears only once the code exists. The dispute is not opened when a story test, a forbidden pattern or a source folder fails, when the changed source files have linter messages, at the dispute limit, or after a rejected ruling. The test author playbook asks to assert a field on its own rather than put an asymmetric matcher as an object-literal value.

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
