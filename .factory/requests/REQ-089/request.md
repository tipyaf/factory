---
format: 1
id: REQ-089
type: improvement
title: "The factory can build a screen: the kernel's side"
wave: W4
components: [kernel]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
W4 builds the interface of the factory (UN-15), and the factory must build it itself. Today it cannot: the story loop and the checks count only `*.test.ts` as tests, a test written with JSX is misread, the install setting of the interface packages is refused, and no sandboxed run can reach a browser. This request is the first half of lot 4.2 of `03-waves.md` (4.2a). The application and its browser tests are REQ-090 (4.2b).

## Scope
- A test in `.tsx` counts like a test in `.ts`, in the loop and in the checks
- A test written with JSX stays protected between the rounds of a story, and a skipped one is seen
- The one install setting that the interface packages need is accepted, and only as `true`
- A sandboxed run of the main checkout can read the folder of the factory's browsers

## Out of scope
- The application, its client and its tests in a real browser: REQ-090.
- The component library, the tokens as code, the CSS and its check: lot 4.3.
- A new rule in the command sandbox: none is needed (`probe.md`).
- An agent that installs a package.

## Stories
- S-1 — A test in .tsx counts in the loop and the checks
- S-2 — A test written with JSX stays protected, and a skipped one is seen
- S-3 — blockExoticSubdeps is accepted, only when true
- S-4 — A sandboxed run can read the folder of the browsers

## Notes
**Probe**: probe.md

**Items this request cites**: SEC-061 (S-3), SEC-089 (S-4), SEC-097, SEC-113.

- SEC-097, SEC-113: the install baseline does not get weaker. `onlyBuiltDependencies: []` and `minimumReleaseAge` do not change; S-3 accepts one more setting that only refuses.
- SEC-061: `pnpm-workspace.yaml` is an input: S-3 accepts one more key with one value and refuses every other (S-3, AC-2).
- SEC-089: S-4 widens by one folder what the sandbox of the agent runs and of the commands reads. Nothing else is added (S-4, AC-1 and AC-2), the folder is not writable (S-4, AC-3, and the host test of the pull request), and it is inside `~/Library/pnpm`, so the folders that SEC-089 denies stay closed (review item, SEC-150).

**Threat model.** S-1 and S-2 correct what the kernel reads of a test file. S-3 keeps a new setting from being turned off without a red check. S-4 opens one folder under `~/Library/pnpm` for reading, on macOS. No rule is added to the sandbox profile, no Mach name, no port.

**Order.** S-1 and S-3 go side by side, and S-2 after S-1, which changes the same readers of titles. **S-4 lands after S-1 and S-7 of REQ-087** (lot 4.5a): S-1 moves the folders of the tools out of `engine/sandbox-paths.ts`, which S-4 changes, and S-7 closes `~/.config/factory` and `~/.local/share/factory`, which S-4 must not open. S-3 and S-4 both change `docs/kernel/fx-commands.md`. REQ-090 starts after this request is on `main`.

**Files shared with other open requests**: `story/red.ts` and `loop/story-tests.ts` with REQ-086 S-3; `cli/commands/check.ts` and `loop/fix.ts` with REQ-087 S-2; `scripts/preflight.ts` with REQ-082 S-1, REQ-084 S-3 and S-5, and REQ-086; `engine/sandbox-paths.ts` with REQ-087 S-1; `docs/kernel/fx-commands.md` with several.

**Existing tests that turn red**: none found (HYPOTHESIS: no suite was run).

**By hand in the pull request** (no story).
- **H-1, the install setting.** `blockExoticSubdeps: true` in `pnpm-workspace.yaml`, after S-3. Done when `fx check supply-chain` passes with it.

**Forecast.** Four stories and the gates: about 13 USD (the median story of `runs.jsonl` cost 2.22 USD; S-2 is the hardest and may cost twice that). Caps: 5 a story, 40 a request. The plan keeps the 6 USD a story of the other W4 rows.
