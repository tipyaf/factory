---
format: 1
id: REQ-090
type: improvement
title: "The application starts and is proven in a real browser"
wave: W4
components: [app]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
The interface of the factory (UN-15) has no application and no way to prove a screen. This request is the second half of lot 4.2 of `03-waves.md` (4.2b): an empty application with its route table and its API client, proven in a real browser at 390, 768, 1024 and 1440 px. REQ-089 gave the kernel what it needs for that.

## Scope
- An empty application with its route table and its API client
- Tests in a real browser at 390, 768, 1024 and 1440 px, with no port open

## Out of scope
- The component library, the tokens as code, the CSS and its check: lot 4.3.
- Any screen, the sign-in, a port, the headers of the files served: lots 4.6 and after.

## Stories
- S-1 — The application has a route table and an API client
- S-2 — The application is proven in a real browser at four widths

## Notes
**No probe**: the headless browser inside the sandbox was measured for REQ-089 before this request (`.factory/requests/REQ-089/probe.md`); part (b), which needed the packages, was measured the same day (below).

**Items this request cites**: SEC-062 (the client asks only the addresses of `ROUTES`, no other origin, S-1), SEC-063 (the built pages are tried under the policy of the core, S-2; the headers of served files are lot 4.6), SEC-064 (the styles of the libraries need a nonce, recorded by lot 4.3: see below), SEC-097 and SEC-113 (H-2: the install baseline does not get weaker), SEC-111 (H-2: `pnpm audit --audit-level high` passes with the new packages; an exception has its reason and its date in `.factory/security/audit-allow.yaml`), SEC-099 and SEC-110 (H-2: new dependencies, pinned to one exact version), SEC-114, SEC-115 and SEC-116 (H-3: the step of the CI workflow), SEC-061, in part (S-1), SEC-089 (S-2).

- SEC-061, in part: an address of no page gives the page not found (S-1, AC-5) and an answer that is not JSON is one error (S-1, AC-4); the fields of an answer are read by the views, from lot 4.7.
- SEC-089: the test browser has no sandbox of its own and stays inside the one of the run that starts it; no rule is added (review item, SEC-150).
- SEC-114, SEC-115, SEC-116: the step added to the workflow keeps every `uses:` pinned by commit, raises no permission and needs no secret (review items of the pull request by hand).

**Threat model.** No port, no secret, no rule added to a sandbox. The test browser runs with `--single-process` and without its own sandbox, inside the sandbox of the run that starts it.

**Why a request of its own.** A story's worktree takes its packages from the `node_modules` of the main checkout, and the check of a request waits for all its stories: the packages must be on `main` and installed before the first story starts.

**Order.** REQ-089 is on `main` and the kernel is updated. Then one pull request by hand (H-2 to H-5), merged and installed on the main checkout. Then S-1, then S-2.

**By hand before the stories** (one pull request, no story).
- **H-2, the packages.** The interface packages of ADR-0060, React, React DOM, Vite and `playwright-core` are pinned and installed by hand; this is a download, asked of the user. `knip.json` names those that no file imports yet. Done when the lock file holds them and `pnpm audit` and the supply-chain check pass.
- **H-3, the browser.** The headless shell of the pinned `playwright-core` is installed once, in a real folder (not a link): `PLAYWRIGHT_BROWSERS_PATH="$HOME/Library/pnpm/fx-browsers"`, then `playwright-core install --only-shell chromium`. About 190 MB, asked of the user. In CI, the job `integration` installs it too, in all three parts, with `--with-deps`, in Playwright's own cache. Done when the folder starts the browser on this Mac and the CI step passes.
- **H-4, the component.** `project.yaml` declares `app` (committed with the specs). `packages/app` gets a `package.json` with the dependency `@factory/core: workspace:*`, one source file and the lock file, as REQ-059 did for `core`. It uses `profiles/node-ts.yaml`: the profile of the interface is made by lot 4.3, whose CSS check is its first difference.
- **H-5, the settings for `.tsx`.** vitest reads `test/**/*.test.tsx`; ESLint applies its `.ts` rules to `.tsx`, the ban on `node:sqlite` of `packages/core/lint.config.js` included; `scripts/mutation.ts` mutates `.tsx` business logic; `.factory/check-scope.yaml` names `**/*.tsx`; `knip.json` names the entry of the application; the application has a `tsconfig.json` with JSX and the types of the browser; `vitest.integration.box.config.ts` leaves out the browser test, since the box has no browser. Done when a `.tsx` test of the application runs under the unit command, and `pnpm lint` and `pnpm typecheck` read it.

**Before lot 4.3.**
- **Part (b) of the probe is done** (`.factory/requests/REQ-089/probe.md`, 2026-12-30), so lot 4.2, where ADR-0060 as amended that day places it, can close. React, React Aria and CodeMirror work under the policy with a nonce for each page response, and not under `style-src 'self'` alone. Measured on macOS, in Chromium only: Safari, a real phone, a screen reader and Linux were not tried.
- The policy of the core is `style-src 'self'`, with no nonce (`rules/responses.ts`): it **must** change, for the page of the application only. That is the first story of lot 4.3 (ADR-0068, amendment of 2026-12-30; `03-waves.md`, row 4.3). No story of this request builds it: the empty application loads no component of either library, so S-2 tries the pages under `SECURITY_HEADERS` as it is.

**Not covered.** The story loop and the request check on Linux or in the box have no browser.

**Existing tests that turn red**: none found (HYPOTHESIS: no suite was run).

**Forecast.** Two stories and the gates: about 7 USD (the median story of `runs.jsonl` cost 2.22 USD). Caps: 5 a story, 40 a request. The plan keeps the 6 USD a story of the other W4 rows.
