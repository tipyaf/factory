---
format: 1
id: REQ-038
type: improvement
title: Gate canaries for every deterministic gate
wave: W2
components: [kernel]
rules: [CODE-002, TST-001, TST-004, TST-005]
---
## Need
The factory's gates are what lets it run with less human review: a gate that passes everything is worse than no gate, because it is trusted. Today the kernel's gate code is unit-tested and mutated (ADR-0014), which proves its decisions; nothing proves the **wiring**: that the real command, called the way the loop and CI call it, on a real project folder, exits 1 on a bad input and 0 on a good one. Only the secret guard has such canaries (`scripts/secret-guard-canaries.sh`, run in the CI `secrets` job). In the ai-framework that the user asked to study (docs/analyses/autonomy-settings-study.md, PR #117) an audit found three gates inoperative on every story while their harness stayed green; the fix was a harness that runs each real gate on known-good and known-bad fixtures and reads the real exit code.

Proposal P-15 (gate canaries), agreed by the user on 2026-12-15 (docs/bootstrap/04-user-needs.md). Since the same day mechanical checks replace LLM verifiers wherever they can (P-7, `specs-pr-check`), so more of the factory's trust rests on these gates.

## Scope
- **Harness and spec-side canaries** (S-1): `scripts/gate-canaries.ts` copies each fixture project of `scripts/canaries/fixtures/gates/` into a fresh folder, runs the real `fx` command on it as a child process and compares the real exit code (and, for a bad fixture, the problem code) with what the fixture expects; canaries for `fx spec check`, `fx gate specs` (layers 1 and 2) and `fx check coverage`.
- **Build-side canaries, completeness and CI** (S-2): canaries for `fx gate build` and for the profile's test checks (`test_checks`); the harness fails when a gate stage of the kernel or a test check of the profile has no good and no bad canary, and when a stub `fx` that always exits 0 would pass it; CI runs the harness in the `suite` job.

## Out of scope
- Gate layer 3 (the verifier): it is an LLM run and has no fixed exit code; the fixtures set `gates.verify: []`.
- The secret guard: it keeps its own canaries (`scripts/secret-guard-canaries.sh`).
- `fx request check` and the profile's `rules` checks (`pnpm typecheck && pnpm lint`): they run the project's own toolchain on a whole repository, which a small fixture cannot stand for; their wiring is proven by the request checks of every landed request.
- New gates: each new gate adds its canaries with it, which S-2's completeness check enforces.

## Stories
- S-1 — The gate canary harness and the spec-side canaries
- S-2 — Build-side canaries, a completeness check, and CI

## Notes
Written against `main` at `c8b37e3`. Lot 2.14 of W2 (docs/bootstrap/03-waves.md). **Built off the 2.5→2.11 chain, when a parallel build slot frees**: it needs nothing from REQ-027 to REQ-033 and touches none of their files (only `scripts/`, its fixtures and `.github/workflows/ci.yml`). A gate that the chain changes (a new code, a new stage) updates its canaries in the same story, which S-2's completeness check makes visible.

Order. S-1: none; S-2: S-1. Build order S-1, S-2.

Shared decisions.
- **The harness is a script, not a kernel command**, like `scripts/secret-guard-canaries.sh`: it is part of the factory's own CI, not of what the kernel offers a project. It is TypeScript run by Node (as `scripts/check-tests.ts` and `scripts/mutation.ts`), so it is linted and type-checked with the repository (`tsconfig.json` includes `scripts/**/*.ts`); its tests go in `scripts/test/integration/` (`vitest.integration.config.ts` includes them).
- **Real command, real exit code**: each canary runs `node <kernel entry> --json <args>` with the fixture copy as its current folder, the kernel entry being `packages/kernel/src/cli/main.ts` of the repository unless `FX_CANARY_KERNEL` names another file (S-2's self-test). Nothing is imported from the kernel: a broken import, a wrong root resolution or a wrong argument parse fails the canary as it would fail the loop.
- **Fixtures** are small project folders under `scripts/canaries/fixtures/gates/<fixture>/`: a `.factory/` (its `project.yaml` sets `gates.verify: []` and a component whose `path` is `.`), one request `REQ-001` with one story, and whatever the gate reads. A `bad-*` fixture differs from the `good` one of its gate by one defect, which its canary names by the problem code it expects. Every fixture path holds a `fixtures` segment, so the repository's own `scripts/check-tests.ts` (TST-003), which walks `scripts/`, skips them. The fixtures hold no secret-shaped text (the secret guard scans them) and no text the profile's `forbidden_patterns` refuse (a build that adds such a file is refused): a bad input of that kind is written by the harness at run time from parts, as `secret-guard-canaries.sh` does for its fake secrets.
- **Output**, as `secret-guard-canaries.sh`: one line per canary, `ok    <gate>: <fixture>` or `FAIL  <gate>: <fixture> (<why>)`; then `All gate canaries passed.` and exit 0, or `<n> gate canary check(s) failed.` and exit 1.

Size. Two stories with fixtures and no agent run in the harness: about 3 USD each with their gates; request about 6 USD.
