# Probe of REQ-089 (2026-12-30, sandbox code of the branch of REQ-078, macOS 27.2.1, Node 26.14.0)

Can a test open a real browser inside the command sandbox, where no port can be opened? Browser: Playwright 1.58.2 and its headless shell 145, already on this Mac. The pages and the API answers were given by intercepted requests. Nothing was downloaded or installed.

## Measured (part a)
| Probe | Result |
|---|---|
| Headless shell, no sandbox | page, script, JSON answer and one event-stream block served with no port; widths 390, 1024, 1440 |
| Headless shell, command profile unchanged | does not start: `bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer.<pid>: Permission denied` |
| Full Chromium, installed Google Chrome 159, profile unchanged | do not start: `Failed to create a ProcessSingleton` (socket folder); the same with mach rules on `org.chromium.*` and `com.google.Chrome*`. Not looked into further |
| Headless shell, profile plus `mach-register` alone, or `mach-lookup` alone, on that one name | does not start |
| Headless shell, profile plus both rules on `^org\.chromium\.Chromium\.MachPortRendezvousServer\.[0-9]+$` | starts in 0.3 to 0.7 s; results identical to the run with no sandbox |
| Two sandboxed browsers at once | both pass |
| Process group of a sandboxed test killed with its browser open | 3 browser processes before, 0 after 3 s |
| Browser folder under a denied home, only that folder reopened for reading | starts; not reopened: does not start |
| Vite 8.4.1 builds a two-file application in memory, profile unchanged | passes, no added rule |

## Narrower: no Mach rule (red team, 2026-12-30)
Headless shell 145, command profile **unchanged**.
| Launch | Result |
|---|---|
| default flags | dies: `bootstrap_check_in … Permission denied (1100)` |
| `--single-process` | works: same page, the three widths, same policy results and event stream |
| `--single-process`, 24 browsers in a row, and two such series at once | 24 of 24 each |
| `--single-process`, a second context in the same browser | fails: one context a browser |
| the same in a rebuilt copy of the sandbox of agents (public `sandbox-runtime` source) | 24 of 24; the default flags fail. No real agent session was run |

Runs with the flag leave macOS crash reports (`SIGTRAP`); they do not fail.

**Why the two rules are not added.** With them, one sandboxed run passed an open file to another one through a name it registered, and took the names of future processes, so that a browser outside the sandbox did not start. A real Chromium server answers a stranger with no port.

## What the browser does under `style-src 'self' 'nonce-…'`
| A script adds a style by | Applied |
|---|---|
| a `<style>` element with the nonce | yes |
| a `<style>` element without a nonce (document or shadow root) | no |
| `element.style`, `insertRule`, a constructed style sheet (document or shadow root) | yes |
| `setAttribute("style", …)` | no |

## Read in the code
| Where | What it means |
|---|---|
| `loop/start.ts` (`linkDependencies`) | a story's worktree links each installed package of the main checkout: a browser inside `node_modules` is found there |
| `loop/request-check.ts` (`installChecks`, `checkRequest`) | the request check installs into a new worktree and runs the whole suite there: a browser inside `node_modules` is missing. So the browser lives in one folder outside the repository |
| `story/sandbox.ts` (`pathProblems`) | under `~/Library`, only `~/Library/pnpm` may be opened |
| React Aria `utils/getNonce.ts` (main branch, not the pinned version) | its `<style>` takes the nonce from `<meta property="csp-nonce">` |
| CodeMirror `EditorView.cspNonce`, `style-mod` | a `<style>` with that nonce in a document; a constructed sheet in a shadow root |

## Part (b): BLOCKED
React, React Aria and CodeMirror are not on this Mac; no download was made. HYPOTHESIS: both work under the policy with a nonce and no exception (SEC-064). It is measured right after the packages are installed (H-2 of the request), before lot 4.3.

## Not probed
Linux (CI without a sandbox, the box). The sandbox of an agent's own session (it needs a paid run). Another Playwright or Chromium version: the Mach name may change, which the browser test of the application would show. React, React Aria and CodeMirror with `--single-process`.
