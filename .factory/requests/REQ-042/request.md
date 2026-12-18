---
format: 1
id: REQ-042
type: improvement
title: TypeScript 7 migration - build, typecheck, lint and tests on typescript 7.0.2
wave: W2
components: [kernel]
rules: [CODE-002, TST-001, TST-004, TST-005]
---
## Need
The user decided (2026-12-16/17) that the Dependabot pull requests #142 and #143 (`typescript` 6.0.3 to 7.0.2) "must pass". This request makes the repository build, typecheck, lint and test on `typescript` 7.0.2, so that #142 and #143 can be closed once it lands (the orchestrator closes them, not this request). It is tracked in our flow (wave W2, toolchain), not as a GitHub issue.

Facts (sources checked on 2026-12-18 with `gh pr view 142 143`, `gh run view --log-failed`, `pnpm-lock.yaml`, `package.json`):
- #142 and #143 change only `packages/kernel/package.json` and `packages/spike/package.json`. The root `package.json` (line 26) still pins `typescript` 6.0.3, so the three manifests would disagree.
- Their CI job "Lint, typecheck, test" fails at `pnpm install --frozen-lockfile` with `ERR_PNPM_OUTDATED_LOCKFILE ... typescript (lockfile: 6.0.3, manifest: 7.0.2)`. No TS7 compile error has been seen yet: the job stopped before any check ran.
- `typescript-eslint` 8.75.0 (root, pinned) declares the peer dependency `typescript: '>=4.8.4 <6.1.0'` and the optional peer `@typescript/native` for `>=7.1.0-dev` (`pnpm-lock.yaml` lines 773-814, 1772-1777). `eslint.config.js` uses `strictTypeChecked` with `projectService`: type-aware lint is the part of the toolchain most likely to break on 7.0.2.
- No file under `scripts/`, `packages/*/src` or `.factory/` imports the `typescript` module (grep for `from "typescript"`); Node 26 runs the `.ts` files itself. CORRECTION (amendment, Q-3, measured on `typescript` 7.0.2): `packages/kernel/test/integration/story/prompts-sentences.test.ts` (REQ-021/S-2) does `import ts from "typescript"` and calls the compiler API (`createSourceFile`, `ScriptTarget`, `forEachChild`, `isStringLiteral`); the main entry of 7.0.2 (`lib/version.cjs`) exports only `version` and `versionMajorMinor` (`node -e 'import("typescript").then(m=>console.log(Object.keys(m.default)))'`), so that test fails to typecheck (8 TS2339/TS2694) and at run time. TypeScript 7.1 is expected to ship the JS API; until then API consumers use a TypeScript 6 alias (prerequisite commit `69b7b99`). Stryker (`@stryker-mutator/core` 10.1.1, `vitest-runner`, no typescript checker plugin) and vitest 5.1.2 do not call the TypeScript API.

HYPOTHESES (all measured by the S-1 builder on 7.0.2, results in S-1 Notes): (1) `tsc` of 7.0.2 accepts `tsconfig.base.json` and the root `allowJs`/`checkJs` as they are: confirmed; (2) `typescript-eslint` 8.75.0 cannot load TS 7.0.2, and the latest 8.76.0 has the same peer range, so lint uses a lint-only TypeScript 6 alias through `.pnpmfile.cjs`: confirmed; (3) Stryker's dry run and vitest need nothing: refuted for Stryker (its `ts-config-preprocessor` calls an API TS 7 lacks, fixed by `tsconfigFile` in `stryker.config.json`), confirmed for vitest.

## Scope
- S-1: the three manifests and the lockfile pin `typescript` 7.0.2 together; a person-written prerequisite commit `69b7b99` on the integration branch already adds the alias `typescript6` (`npm:typescript@6.0.3`) to `packages/kernel` and changes the import line of `prompts-sentences.test.ts` to it; `pnpm typecheck`, `pnpm lint` (type-aware rules running; a `typescript-eslint` bump or lint-only alias only if TS7 requires it, source in Notes) and `pnpm mutation --dry-run` pass on it.
- S-2: a script `scripts/check-toolchain-pins.ts` computes whether the pins agree and are 7.x, runs in `pnpm test`, `pnpm test:linux` and CI. `pnpm test:linux` and `pnpm test:macos` on 7.0.2 are the request's checks and CI's jobs.

## Out of scope
- Any new TypeScript 7 feature or config option; any `tsconfig` change that TS7 does not require.
- Bumping any other dependency (vitest, eslint, Stryker, `@types/node`) unless TS7 requires it, with the source named.
- Closing #142 and #143 (the orchestrator, after merge); changing `.github/dependabot.yml`.
- The REQ-043 error hotfix.

## Stories
- S-1 — The repository builds, typechecks, lints and dry-runs mutation on typescript 7.0.2
- S-2 — A script computes the typescript pins and CI runs it

## Notes
Written against `main` at `0d5050b`. Order: S-1, then S-2 (S-2 checks the result). Lint and the mutation dry run sit in S-1, not in separate stories: each only holds once the pins move, so they cannot fail before S-1's code. Files: S-1 manifests, `pnpm-lock.yaml`, tsconfig files, `eslint.config.js`; S-2 `scripts/`, `package.json` scripts, `.github/workflows/ci.yml`. Overlap with REQ-043 (error hotfix, scripts `check-platform-tests.ts`, preflight): both may touch `package.json` scripts and `ci.yml`; merge by hand, keep both. `pnpm-lock.yaml` conflicts: regenerate with `pnpm install --lockfile-only` after the merge.

Why one request for #142 and #143: each bumps `kernel` or `spike` alone and breaks the frozen lockfile; the root is not bumped by either. The pins must move together. A builder that needs a network `pnpm install` to regenerate the lockfile does so inside the story's sandbox (the decided change); anything beyond the pins stops the story with a question.

Closing: when REQ-042 is merged, `.factory` state shows S-1 and S-2 landed; the orchestrator then closes #142 and #143 with a link to the merge.
