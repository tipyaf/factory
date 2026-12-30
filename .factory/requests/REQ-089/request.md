---
format: 1
id: REQ-089
type: improvement
title: "The factory can build a screen"
wave: W4
components: [kernel, app]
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
- S-4 — A test command can start a headless browser
- S-5 — The application has a route table and an API client
- S-6 — The application is proven in a real browser at three widths

## Notes
**Probe**: probe.md

**Items this request cites**: SEC-097, SEC-113.

- SEC-097, SEC-113: the install baseline does not get weaker. `onlyBuiltDependencies: []` and `minimumReleaseAge` do not change; S-3 accepts one more setting that only refuses.

**Threat model.** S-1 and S-2 correct what the kernel reads of a test file; S-3 keeps a new setting from being turned off without a red check. S-4 adds two rights to the command sandbox, one Mach name of the headless browser, and one folder it may read: its story says what that opens. S-5 and S-6 open no port and hold no secret.

**Order.** S-1 to S-4 need no package and go side by side; S-3 and S-4 both change `docs/kernel/fx-commands.md`. S-5 needs H-4. S-6 needs S-4, S-5, H-1 to H-3 and H-5, and a kernel that holds S-4 runs it: the request check too.

**Files shared with open requests**: `story/red.ts` and `loop/story-tests.ts` with REQ-086 S-3; `scripts/preflight.ts` with REQ-082 S-1, REQ-084 S-3 and S-5, and REQ-086; `story/sandbox.ts` with REQ-086 S-1 and S-2; `docs/kernel/fx-commands.md` with several.

**Existing tests that turn red**: the table of `command-profile.test.ts` (S-4). None found for the others (HYPOTHESIS: no suite was run).

**By hand in the pull request** (no story).
- **H-1, the install setting.** `blockExoticSubdeps: true` in `pnpm-workspace.yaml`, after S-3 and before any interface package. Done when `fx check supply-chain` passes with it.
- **H-2, the packages.** The interface packages of ADR-0060, React, React DOM, Vite and `playwright-core` are pinned and installed by hand, after H-1; this is a download, asked of the user. `knip.json` names those that no file imports yet. Done when the lock file holds them and `pnpm audit` and the supply-chain check pass.
- **H-3, the browser.** The headless shell of the pinned `playwright-core` is installed once: `PLAYWRIGHT_BROWSERS_PATH="$HOME/Library/pnpm/fx-browsers"`, then `playwright-core install --only-shell chromium`. About 190 MB, asked of the user. CI installs it too, with its system libraries. Done when the browser test passes on this Mac and in CI.
- **H-4, the component.** `project.yaml` declares `app` (committed with these specs) and `packages/app/package.json` is made, as REQ-059 did for `core`. It uses `profiles/node-ts.yaml`: the profile of the interface is made by lot 4.3, whose CSS check is its first difference.
- **H-5, the settings for `.tsx`.** vitest reads `test/**/*.test.tsx`, ESLint applies its `.ts` rules to `.tsx`, and the application has a `tsconfig.json` with JSX and the types of the browser. Done when a `.tsx` test of the application runs under the unit command, and `pnpm lint` and `pnpm typecheck` read it.
- **Part (b) of the probe**, after H-2: React Aria and CodeMirror under the strict `style-src`, with a nonce. An exception would follow SEC-064. It goes before lot 4.3.

**Not covered.** The request check in a container (Linux, the box) has no browser.

**Forecast.** Six stories at about 6 USD and 2 USD of gates: about 38 USD under the cap of 40 (the plan says 24 + 2).
