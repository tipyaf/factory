# ADR-0053 — Minimal bootstrap kernel, written at L0

- Status: Accepted
- Date: 2026-12-07

## Context
Something must exist before the pre-factory can build anything. The more is written by hand, the less the factory builds itself under its own rules.

## Decision
The kernel (wave 0) is the smallest set that lets the pre-factory build the rest under its own rules:
1. **Toolchain**: pnpm workspace, strict TypeScript, linter, test runner, mutation tool, one CLI entry point `fx`.
2. **Spec format and validator** (ADR-0054).
3. **Gate script**, layers 1 and 2 of ADR-0001: checklist, anchors, fingerprints, gate record. The independent verifier (layer 3) comes in wave 1.
4. **Story loop**: worktree, red step, protected tests, green step, integrity and commit-order checks, landing, resumption, with agents run through headless Claude Code (ADR-0005).
5. **Measurement** from headless Claude Code output: tokens per category, duration, cost, per run.

Even at L0, the kernel follows the factory's rules: specs before tests, tests before code, tests not edited by the code author.

## Consequences
- Scheduler, stage chaining, review, compliance checks and the verifier are built by the pre-factory in waves 1 and 2.
- Kernel playbooks for the test author and developer are minimal and rewritten in wave 1.
