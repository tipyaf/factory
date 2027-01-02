<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg">
    <img alt="Factoria, software factory: turns a written request into software in production, built and checked by its own specs, tests and gates. You write the request and validate the design; the factory breaks it into stories, writes specs and tests, builds, runs acceptance, opens the pull request with CI and deploys to staging then production." src="docs/assets/banner-light.svg" width="100%">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/tipyaf/factory/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/tipyaf/factory/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-2F5BD3"></a>
  <a href="docs/decisions/ADR-0052-autonomy-ladder.md"><img alt="Autonomy: L1" src="https://img.shields.io/badge/autonomy-L1-2F5BD3"></a>
  <a href=".nvmrc"><img alt="Node 26" src="https://img.shields.io/badge/node-26-5C6B80"></a>
  <img alt="pnpm 10" src="https://img.shields.io/badge/pnpm-10-5C6B80">
  <img alt="TypeScript strict" src="https://img.shields.io/badge/TypeScript-strict-5C6B80">
</p>

<p align="center">
  <a href="docs/design/00-vision-glossary.md">Vision</a> ·
  <a href="docs/bootstrap/03-waves.md">Waves</a> ·
  <a href="docs/decisions/README.md">Decisions</a> ·
  <a href="docs/design-system/README.md">Design system</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

**Factoria turns a written request into software in production, built and checked by its own specs, tests and gates.** You describe what you want: a new application, a feature, a bug fix or an improvement. Factoria helps you shape it into a design; once you validate it, it splits the work into stories, writes the specs and tests first, builds the code, runs the acceptance checks, opens one pull request with CI, and deploys to staging then production, rolling back on a failed smoke test.

**Where you act:** you validate the design. Then you review and merge the pull request, or, at level L1 only, hand the merge to the session that steers the build ([ADR-0016](docs/decisions/ADR-0016-pr-and-full-suite-per-request.md)), until the factory reaches the autonomy level where it merges on green CI by itself ([ADR-0052](docs/decisions/ADR-0052-autonomy-ladder.md)). A production approver can be required before each production deployment ([ADR-0025](docs/decisions/ADR-0025-roles-per-project.md)). Every stage in between is checked by a script, not by the agent's word, and every decision made without you is traced and can be contested.

**Today:** Factoria is a software factory that builds itself, wave by wave, under its own rules. Its kernel, the `fx` command, runs the story loop (tests first, then code, review and gates) with headless Claude Code, one story at a time, up to the pull request; a human validates gate results and merges, or hands the merge to the session that steers the build ([who decides](docs/bootstrap/orchestrator.md#1-who-decides); autonomy level L1). Chaining the stages for a whole request is the goal of wave W2, and deployment comes in wave W5 ([the waves](docs/bootstrap/03-waves.md)); the note below says how to read where the build stands.

> [!NOTE]
> **Where the build stands is computed, not written here.** Factoria is built by waves, each wave building the tool that builds the next one ([the waves](docs/bootstrap/03-waves.md)); the state of each wave and lot is read from the state records in [`.factory/state`](.factory/state) and the merged pull requests, and `fx status` computes it once lot 2.19 lands (build process rules, [docs/bootstrap/README.md](docs/bootstrap/README.md)). Wave reviews: [docs/bootstrap/reviews](docs/bootstrap/reviews). [`packages/`](packages) holds the kernel with its `fx` command line, and `packages/spike`, the AI SDK spike of REQ-013, kept as a harness per [ADR-0046](docs/decisions/ADR-0046-multi-provider-library-spike.md).

## Principles

- **Scripts decide, agents produce.** A stage is done when a deterministic script says so, never when an agent says so.
- **Specs before tests, tests before code.** Every acceptance criterion (AC) has at least one test that names its ID.
- **The code author never edits a test.** A wrong test is disputed and fixed by the test author.
- **Frugal and measured.** Every agent run is measured from the first one (tokens per category, duration, cost).
- **Nothing silent.** Every decision made without the human is traced and contestable.

The full vision and glossary are in [docs/design/00-vision-glossary.md](docs/design/00-vision-glossary.md).

## What exists today: the kernel

The kernel lives in [`packages/kernel`](packages/kernel) (TypeScript, Node, strict mode) and exposes the `fx` command. Every command accepts `--json`; `fx --version` and `fx help` are built in:

| Command | Purpose |
|---|---|
| `fx spec check [request-folder]` | Validate spec files (requests, stories, AC). |
| `fx check coverage [REQ-nnn ...]` | Check that every AC is named by a test title, within the test budget. |
| `fx check impacted <file> ...` | List the test files that import, directly or not, the given files. |
| `fx gate <stage> <REQ-nnn/S-n>` | Run a stage gate (`specs` or `build`): checklist, anchors, fingerprints, gate record. Also `gate status <target>` and `gate override <stage> <target> --reason "<text>" --cause <cause>`, which needs an actor (below). |
| `fx story start\|red\|green\|land\|arbitrate\|review\|fix\|run\|status <REQ-nnn/S-n>` | Run the story loop: worktree, red step, protected tests, green step, disputes (`arbitrate`), review and its fix round, integrity and commit-order checks, landing. Also `story retry <REQ-nnn/S-n> --reason "<text>" --cause <cause>`, which needs an actor (below). Resumable. Agents run through headless Claude Code. |
| `fx runs report [--target <id>] [--by agent\|target]` | Report on recorded agent runs: tokens, duration, cost. |
| `fx state sync` | Update the main checkout after a merged pull request, keeping the local records. Outside the box it answers `BOX_RISK_NOT_ACCEPTED` until a person accepts that risk ([from-a-clone.md](docs/install/from-a-clone.md#install-the-repository-and-type-fx)); so do `fx schedule run` and others. |
| `fx level check` | Check the promotion criterion of the autonomy level. |
| `fx inbox` | List what waits for the human: questions, disputes, defects, overrides. |
| `fx question answer <Q-id> --text "<answer>"` | Answer a blocking question of an agent. |

A command that records a decision (`gate override`, `story correct`, `story retry`, `story restart`, `spec amend`, the `spec` and `design` stages that amend at their end, and `schedule run`) is refused without a declared actor. Write `FX_ACTOR=user` in front of the command when you type it yourself, never in a shell profile; see [the command reference](docs/kernel/fx-commands.md#commands-that-need-a-declared-actor).

Project configuration is in [`.factory/project.yaml`](.factory/project.yaml); specs of the current wave are in [`.factory/requests`](.factory/requests).

## Getting started

Requirements: Node `>=26.14.0 <27` (see [`.nvmrc`](.nvmrc)) and pnpm 10. Running `fx story` for real also needs the `claude` CLI (Claude Code) on the `PATH`. Commits and pushes need [gitleaks](docs/kernel/secret-guard.md) (`brew install gitleaks`; on Linux, [the release with its checksum](docs/install/from-a-clone.md#install-the-tools-on-ubuntu-2404)): `pnpm install` turns on git hooks that refuse a commit or push carrying a secret. `fx check sast` needs Opengrep. Plan 8 GiB of memory (not tried; 4 GiB is too little for `pnpm unused`).

How to install each of these on a Mac or on Ubuntu 24.04, and how to uninstall: [docs/install/from-a-clone.md](docs/install/from-a-clone.md).

```bash
pnpm install
pnpm lint          # ESLint and copied code (docs/kernel/code-quality.md)
pnpm unused        # unused code and import cycles (Knip)
pnpm typecheck
pnpm test          # unit and integration suites (all of them; needs macOS)
pnpm test:linux    # what CI runs for a pull request of code: everything that works off macOS; on Linux, run it in the factory box (it needs bubblewrap 0.12.0 or later)
pnpm test:macos    # the integration files that need macOS (node scripts/check-platform-tests.ts --list), those for both systems and the top of the host folders
pnpm mutation      # mutation testing (Stryker)
pnpm exec fx help  # the fx command, from a clone: pnpm exec fx <command>
```

**The core** ([`packages/core`](packages/core)) copies the state files into a database and answers a read-only API on a local socket. How to start it: [docs/core/core-commands.md](docs/core/core-commands.md).

### Factory box

Factoria is moving its agents, tests and CI checks into a Linux sandbox machine, the **factory box**: a VM on your computer or a VPS, built by one idempotent recipe ([ADR-0071](docs/decisions/ADR-0071-factory-box-linux-sandbox.md)); measurements in [box/MEASUREMENTS.md](box/MEASUREMENTS.md). Installing it and connecting Claude desktop: [docs/install/factory-box.md](docs/install/factory-box.md).

**Works on a Mac with Apple silicon** (with [Lima](https://lima-vm.io), from a clone of this repository). On Linux the desktop steps and the VPS recipe were tried on a blank Ubuntu 24.04 (arm64) virtual machine only: a real computer, x86_64 and a rented VPS are not tried yet ([what was tried](docs/install/factory-box.md)).

```bash
box/host/box-up.sh
```

**One-line install** (a signed, pinned release; until the first release exists, this command cannot work). Replace `X.Y.Z` with the version you want and `REPLACE_WITH_RELEASE_KEY` with the release public key (one `K` line per key; the key and its fingerprint are given in [docs/install/factory-box.md](docs/install/factory-box.md#install-a-release)). The command checks the signature of a `bootstrap.sh` made for that exact version before it runs anything, and the bootstrap then verifies and unpacks the release and calls `box/host/box-up.sh`. Details, the trust limit and the `fx box` commands: [docs/install/factory-box.md](docs/install/factory-box.md#install-a-release).

<!-- install-command -->
```bash
V=X.Y.Z
K='factory-release namespaces="factory-bootstrap-*" ssh-ed25519 REPLACE_WITH_RELEASE_KEY'
d="$(mktemp -d)" && printf '%s\n' "$K" > "$d/signers" &&
curl -fsSL --proto '=https' --proto-redir '=https' --tlsv1.2 -o "$d/bootstrap.sh" "https://github.com/tipyaf/factory/releases/download/v$V/bootstrap.sh" &&
curl -fsSL --proto '=https' --proto-redir '=https' --tlsv1.2 -o "$d/bootstrap.sh.sig" "https://github.com/tipyaf/factory/releases/download/v$V/bootstrap.sh.sig" &&
/usr/bin/ssh-keygen -Y verify -f "$d/signers" -I factory-release -n "factory-bootstrap-$V" -s "$d/bootstrap.sh.sig" < "$d/bootstrap.sh" &&
bash "$d/bootstrap.sh" "$V"
```
<!-- /install-command -->

### Continuous integration

A pull request of code runs the secret scan and Linux jobs side by side: lint, unused code and typecheck; unit tests and the Stryker dry run; the integration tests that work off macOS, in three parts. The required check `Lint, typecheck, test` passes only when every part succeeded. A pull request of documents onto `main` runs less: the secret scan and, when tests read a changed document, those tests only; a green check there does not say that the other tests ran ([who follows the table](docs/kernel/code-quality.md#which-checks-a-change-needs)). The integration tests that need macOS (the OS sandbox, the pinned darwin Claude Code binary, `/private/tmp` fixtures; which they are is [computed from their texts](docs/kernel/code-quality.md#the-integration-tests-that-need-macos)) are not run by GitHub on its own: the proof is made locally on the pull request's head before a merge of code, by `pnpm test:macos` (the gate canaries, then these tests, those for both systems and the top of the host folders) or by a preflight that ran all of them. Their workflow, [`macos.yml`](.github/workflows/macos.yml) (`macOS sandbox`), runs by hand only (`workflow_dispatch`: the Actions tab, or `gh workflow run macos.yml --ref <branch>`), which checks them on a clean hosted machine; a run cancelled with "The job was not acquired by Runner of type hosted" is macOS runner capacity, not a test failure. Builds also run the full suite locally (`fx request check`, checked on the exact head) and a verifier reviews each PR. `scripts/check-platform-tests.ts` (run by `pnpm test:linux` and by the macOS job) refuses a fault of the computation, so that no test file is lost between the two jobs. The factory box ([ADR-0071](docs/decisions)) is planned to move these files to Linux (lot 2.15).

## Repository layout

| Path | Content |
|---|---|
| `packages/kernel/` | The kernel: spec validator, gate, story loop, measurement, `fx` CLI. |
| `packages/spike/` | Spike of the AI SDK over the `claude` CLI (REQ-013, ADR-0046): a harness, run with `pnpm probe`. |
| `.factory/` | Factoria's own project configuration, specs, rules and price tables. |
| `docs/design/` | Design: vision, pipeline, agents, gates, execution, data model. |
| `docs/decisions/` | Architecture decision records. See the [index](docs/decisions/README.md). |
| `docs/bootstrap/` | How Factoria is built: autonomy ladder, spec format, waves, wave reviews. |
| `docs/analyses/` | Analyses that feed decisions. See the [index](docs/analyses/README.md). |
| `docs/kernel/` | Reference of the kernel: the [`fx` commands](docs/kernel/fx-commands.md) and the [configuration files](docs/kernel/configuration.md), the [secret guard](docs/kernel/secret-guard.md). |
| `docs/core/` | Reference of the core: the [`core` commands](docs/core/core-commands.md). |
| `docs/design-system/` | Design system for the future UI. |
| `scripts/` | Repository tooling (test budget check, mutation runner). |

## How it is built

Factoria is built in waves (ADR-0056), each ending with a close-out lot and a review signed by the user before the builds of the next wave start ([the waves](docs/bootstrap/03-waves.md)):

| Wave | Goal |
|---|---|
| W0 | Bootstrap kernel |
| W1 | One complete, measured story loop |
| W2 | Chained stages |
| W3 | Core: API, database, runner, events |
| W4 | UI, auth, PWA and push |
| W5 | Switch: Factoria builds itself |
| W6 | Onboarding, multiple providers, improvement |

Autonomy is earned step by step (L0 to L4, [ADR-0052](docs/decisions/ADR-0052-autonomy-ladder.md)). Each lot (one request) goes through one pull request ([ADR-0016](docs/decisions/ADR-0016-pr-and-full-suite-per-request.md)).

## Contributing

Everything in this repository is written in English ([ADR-0037](docs/decisions/ADR-0037-language-policy.md)). Decisions are recorded as ADRs and an accepted one is not reopened unless a new ADR supersedes it. Changes follow the rules above: specs first, then red tests, then code.

Notable changes are listed in the [changelog](CHANGELOG.md).

## License

[MIT](LICENSE).
