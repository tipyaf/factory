---
format: 1
id: REQ-089
type: improvement
title: "The factory can build a screen"
wave: W4
components: [kernel]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
W4 builds the interface of the factory (UN-15), and the factory must build it itself. Today it cannot: the story loop and the checks count only `*.test.ts` as tests, `node-ts.yaml` is the only stack profile, no test opens a browser, there is no application, and an agent cannot install a package. This request is lot 4.2 of `03-waves.md`.

## Scope
- A test in `.tsx` counts like a test in `.ts`, in the loop and in the checks
- A test written with JSX stays protected between the rounds of a story
- The one install setting that the interface packages need is accepted, and only as `true`
- Tests in a real browser at 390, 1024 and 1440 px
- An empty application with its route table and its API client

## Out of scope
- The component library, the tokens as code, the CSS and its check: lot 4.3.
- Any screen, the sign-in, a port, the headers of the files served: lots 4.6 and after.
- An agent that installs a package: the packages are installed by hand (H-2).

## Stories
- S-1 — A test in .tsx counts in the loop and the checks
- S-2 — A test written with JSX stays protected between rounds
- S-3 — blockExoticSubdeps is accepted, only when true

## Notes
**Items this request cites**: SEC-097, SEC-113.

- SEC-097, SEC-113: the install baseline does not get weaker. `onlyBuiltDependencies: []` and `minimumReleaseAge` do not change; S-3 accepts one more setting that only refuses.

**Threat model.** S-1 and S-2 correct what the kernel reads of a test file; S-3 keeps a new setting from being turned off without a red check. None adds a port, a secret or a sandbox right.

**Order.** S-1, S-2 and S-3 share no file and need no package: they go side by side. The stories of the browser and of the application come after the hand items.

**Files shared with open requests**: `story/red.ts` and `loop/story-tests.ts` with REQ-086 S-3; `scripts/preflight.ts` with REQ-082 S-1, REQ-084 S-3 and S-5, and REQ-086; `docs/kernel/fx-commands.md` with several.

**Existing tests that turn red**: none found for S-1 to S-3 (HYPOTHESIS: no suite was run).

**By hand in the pull request** (no story).
- **H-1, the install setting.** `blockExoticSubdeps: true` in `pnpm-workspace.yaml`, after S-3 and before any interface package. Done when `fx check supply-chain` passes with it.
- **H-2, the packages.** The interface packages of ADR-0060, React, React DOM and Vite are pinned and installed by hand, after H-1. Done when the lock file holds them and `pnpm audit` and the supply-chain check pass.
- **H-3, the settings for `.tsx`.** vitest reads `test/**/*.test.tsx`, ESLint applies its `.ts` rules to `.tsx`, and the application has a `tsconfig.json` with JSX and the types of the browser. Done when a `.tsx` test of the application runs under the unit command, and `pnpm lint` and `pnpm typecheck` read it.

**Forecast.** To be set with the stories that wait for the probe.
