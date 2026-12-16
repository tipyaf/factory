<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg">
    <img alt="Software Factory: from a human request to delivered software, under its own specs, tests and gates." src="docs/assets/banner-light.svg" width="100%">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/tipyaf/factory/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/tipyaf/factory/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-2F5BD3"></a>
  <a href="docs/bootstrap/reviews/W1.md"><img alt="Wave: W1 done" src="https://img.shields.io/badge/wave-W1%20done-2F5BD3"></a>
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

A factory that turns a human request into delivered software, under its own spec, test and gate rules.

A person describes what they want: a new application, a feature, a bug fix or an improvement. The factory helps define the request, and once the design is validated it builds the software on its own, request after request. It obeys its own rules from the first line of code, starting with its own construction.

> [!NOTE]
> **Status: wave 1 (one complete, measured story loop) is done, autonomy level L1** ([W1 review](docs/bootstrap/reviews/W1.md)); promotion to L2 is checked during wave 2 ([the waves](docs/bootstrap/03-waves.md)). Lot 2.0, the kernel fixes from W1, is done ahead of the other wave 2 lots: REQ-015 to REQ-017 (the story loop, review/specs/records, the W1 hotfix behaviours owned) and the mutation-debt requests REQ-018 and REQ-019 ([changelog](CHANGELOG.md)); `pnpm mutation` reached 90.82 % over the whole kernel, every business logic file but `story/prompts.ts` (42.37 %, its text moves to playbook files in wave 2) at or above 84 %. The factory is being built by waves, each wave building the tool that builds the next one. [`packages/`](packages) holds the kernel with its `fx` command line, and `packages/spike`, the AI SDK spike of REQ-013, kept as a harness per [ADR-0046](docs/decisions/ADR-0046-multi-provider-library-spike.md). No UI, no API, no database yet. See [the waves](docs/bootstrap/03-waves.md).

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
| `fx gate <stage> <REQ-nnn/S-n>` | Run a stage gate (`specs` or `build`): checklist, anchors, fingerprints, gate record. Also `gate status <target>` and `gate override <stage> <target> --reason "<text>"`. |
| `fx story start\|red\|green\|land\|arbitrate\|review\|fix\|run\|status <REQ-nnn/S-n>` | Run the story loop: worktree, red step, protected tests, green step, disputes (`arbitrate`), review and its fix round, integrity and commit-order checks, landing. Also `story retry <REQ-nnn/S-n> --reason "<text>"`. Resumable. Agents run through headless Claude Code. |
| `fx runs report [--target <id>] [--by agent\|target]` | Report on recorded agent runs: tokens, duration, cost. |
| `fx state sync` | Update the main checkout after a merged pull request, keeping the local records. |
| `fx level check` | Check the promotion criterion of the autonomy level. |
| `fx inbox` | List what waits for the human: questions, disputes, defects, overrides. |
| `fx question answer <Q-id> --text "<answer>"` | Answer a blocking question of an agent. |

Project configuration is in [`.factory/project.yaml`](.factory/project.yaml); specs of the current wave are in [`.factory/requests`](.factory/requests).

## Getting started

Requirements: Node `>=26.14.0 <27` (see [`.nvmrc`](.nvmrc)) and pnpm 10. Running `fx story` for real also needs the `claude` CLI (Claude Code) on the `PATH`. Commits and pushes need [gitleaks](docs/kernel/secret-guard.md) (`brew install gitleaks`): `pnpm install` turns on git hooks that refuse a commit or push carrying a secret.

```bash
pnpm install
pnpm lint
pnpm typecheck
pnpm test          # unit and integration suites (all of them; needs macOS)
pnpm test:linux    # what the pull request CI runs: everything that works off macOS
pnpm test:macos    # the integration files that need macOS (scripts/macos-integration-tests.txt)
pnpm mutation      # mutation testing (Stryker)
```

### Factory box

The factory is moving its agents, tests and CI checks into a Linux sandbox machine, the **factory box**: a VM on your computer or a VPS, built by one idempotent recipe ([ADR-0071](docs/decisions/ADR-0071-factory-box-linux-sandbox.md)); measurements in [box/MEASUREMENTS.md](box/MEASUREMENTS.md). Installing it and connecting Claude desktop: [docs/install/factory-box.md](docs/install/factory-box.md).

**Works today** (Mac or Linux with [Lima](https://lima-vm.io), from a clone of this repository):

```bash
box/host/box-up.sh
```

**Planned** one-line install (does not exist yet; tracked as P-34 in `docs/bootstrap/04-user-needs.md`; it will be a pinned, checksummed, signed bootstrap that ends by calling `box/host/box-up.sh`, not an unpinned `curl | bash`):

```bash
curl -fsSL https://raw.githubusercontent.com/tipyaf/factory/main/scripts/install.sh | bash
```

### Continuous integration

A pull request runs a fast Linux job (`Lint, typecheck, test`: lint, typecheck, unit tests, the integration tests that work off macOS, the Stryker dry run) and the secret scan. The integration tests that need macOS (the OS sandbox, the pinned darwin Claude Code binary, `/private/tmp` fixtures; the one list is [`scripts/macos-integration-tests.txt`](scripts/macos-integration-tests.txt)) run in their own workflow, [`macos.yml`](.github/workflows/macos.yml) (`macOS sandbox`), after a merge on `main`, every night and on demand (`workflow_dispatch`), not on a pull request, because hosted macOS runners are scarce and slow. This is safe because builds already run the full suite locally (`fx request check`, checked on the exact head) and a verifier reviews each PR; a failure on `main` is fixed or reverted at once, while a run cancelled with "The job was not acquired by Runner of type hosted" is macOS runner capacity, not a test failure (the separate workflow keeps `CI` green then). `scripts/check-platform-tests.ts` (run by `pnpm test:linux` and by the macOS job) keeps the list right so that every test file runs in exactly one job. The factory box ([ADR-0071](docs/decisions)) will move these files to Linux.

## Repository layout

| Path | Content |
|---|---|
| `packages/kernel/` | The kernel: spec validator, gate, story loop, measurement, `fx` CLI. |
| `packages/spike/` | Spike of the AI SDK over the `claude` CLI (REQ-013, ADR-0046): a harness, run with `pnpm probe`. |
| `.factory/` | The factory's own project configuration, specs, rules and price tables. |
| `docs/design/` | Design: vision, pipeline, agents, gates, execution, data model. |
| `docs/decisions/` | Architecture decision records. See the [index](docs/decisions/README.md). |
| `docs/bootstrap/` | How the factory is built: autonomy ladder, spec format, waves, wave reviews. |
| `docs/analyses/` | Analyses that feed decisions. See the [index](docs/analyses/README.md). |
| `docs/kernel/` | Reference of the kernel: the [`fx` commands](docs/kernel/fx-commands.md) and the [configuration files](docs/kernel/configuration.md), the [secret guard](docs/kernel/secret-guard.md). |
| `docs/design-system/` | Design system for the future UI. |
| `scripts/` | Repository tooling (test budget check, mutation runner). |

## How it is built

The factory is built in waves, each ending with a review (ADR-0056):

| Wave | Goal | State |
|---|---|---|
| W0 | Bootstrap kernel | Done, [reviewed](docs/bootstrap/reviews/W0.md) |
| W1 | One complete, measured story loop | Done, [reviewed](docs/bootstrap/reviews/W1.md) |
| W2 | Chained stages | Lot 2.0 (kernel fixes from W1, REQ-015 to REQ-019) done, the rest outlined |
| W3 | Core: API, database, runner, events | Outline |
| W4 | UI, auth, PWA and push | Outline |
| W5 | Switch: the factory builds itself | Outline |
| W6 | Onboarding, multiple providers, improvement | Outline |

Autonomy is earned step by step (L0 to L4, [ADR-0052](docs/decisions/ADR-0052-autonomy-ladder.md)). Each lot (one request) goes through one pull request ([ADR-0016](docs/decisions/ADR-0016-pr-and-full-suite-per-request.md)).

## Contributing

Everything in this repository is written in English ([ADR-0037](docs/decisions/ADR-0037-language-policy.md)). Decisions are recorded as ADRs and an accepted one is not reopened unless a new ADR supersedes it. Changes follow the rules above: specs first, then red tests, then code.

Notable changes are listed in the [changelog](CHANGELOG.md).

## License

[MIT](LICENSE).
