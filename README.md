<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg">
    <img alt="Software Factory: from a human request to delivered software, under its own specs, tests and gates." src="docs/assets/banner-light.svg" width="100%">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/tipyaf/factory/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/tipyaf/factory/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-2F5BD3"></a>
  <a href="docs/bootstrap/03-waves.md"><img alt="Wave: W0 done" src="https://img.shields.io/badge/wave-W0%20done-2F5BD3"></a>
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
> **Status: wave 0 (bootstrap kernel) is done, autonomy level L1.** The factory is being built by waves, each wave building the tool that builds the next one. Only the kernel and its `fx` command line exist today. No UI, no API, no database yet. See [the waves](docs/bootstrap/03-waves.md).

## Principles

- **Scripts decide, agents produce.** A stage is done when a deterministic script says so, never when an agent says so.
- **Specs before tests, tests before code.** Every acceptance criterion (AC) has at least one test that names its ID.
- **The code author never edits a test.** A wrong test is disputed and fixed by the test author.
- **Frugal and measured.** Every agent run is measured from the first one (tokens per category, duration, cost).
- **Nothing silent.** Every decision made without the human is traced and contestable.

The full vision and glossary are in [docs/design/00-vision-glossary.md](docs/design/00-vision-glossary.md).

## What exists today: the kernel

The kernel lives in [`packages/kernel`](packages/kernel) (TypeScript, Node, strict mode) and exposes one command, `fx`:

| Command | Purpose |
|---|---|
| `fx spec check [request-folder]` | Validate spec files (requests, stories, AC). |
| `fx gate <stage> <REQ-nnn/S-n>` | Run a stage gate: checklist, anchors, fingerprints, gate record. Also `gate status` and `gate override`. |
| `fx story start\|red\|green\|land\|run\|status\|retry <REQ-nnn/S-n>` | Run the story loop: worktree, red step, protected tests, green step, integrity and commit-order checks, landing. Resumable. Agents run through headless Claude Code. |
| `fx runs report [--target <id>] [--by agent\|target]` | Report on recorded agent runs: tokens, duration, cost. |

Project configuration is in [`.factory/project.yaml`](.factory/project.yaml); specs of the current wave are in [`.factory/requests`](.factory/requests).

## Getting started

Requirements: Node `>=26.14.0 <27` (see [`.nvmrc`](.nvmrc)) and pnpm 10. Running `fx story` for real also needs the `claude` CLI (Claude Code) on the `PATH`.

```bash
pnpm install
pnpm lint
pnpm typecheck
pnpm test          # unit and integration suites
pnpm mutation      # mutation testing (Stryker)
```

## Repository layout

| Path | Content |
|---|---|
| `packages/kernel/` | The kernel: spec validator, gate, story loop, measurement, `fx` CLI. |
| `.factory/` | The factory's own project configuration, specs, rules and price tables. |
| `docs/design/` | Design: vision, pipeline, agents, gates, execution, data model. |
| `docs/decisions/` | Architecture decision records. See the [index](docs/decisions/README.md). |
| `docs/bootstrap/` | How the factory is built: autonomy ladder, spec format, waves, wave reviews. |
| `docs/design-system/` | Design system for the future UI. |
| `scripts/` | Repository tooling (test budget check, mutation runner). |

## How it is built

The factory is built in waves, each ending with a review (ADR-0056):

| Wave | Goal | State |
|---|---|---|
| W0 | Bootstrap kernel | Done, [reviewed](docs/bootstrap/reviews/W0.md) |
| W1 | One complete, measured story loop | Done, [reviewed](docs/bootstrap/reviews/W1.md) |
| W2 | Chained stages | Outline |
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
