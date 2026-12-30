# Probe of REQ-089 (2026-12-30, sandbox code of the branch of REQ-078, macOS 27.2.1, Node 26.14.0)

Can a test open a real browser inside the command sandbox, where no port can be opened? Browser: Playwright 1.58.2 and its headless shell 145, already on this Mac. The pages and the API answers were given by intercepted requests. Nothing was downloaded or installed for part (a).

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
| React Aria `utils/getNonce` (react-aria 3.54.0, the version of part (b)) | its `<style>` takes the nonce from `<meta property="csp-nonce">` |
| React Aria `usePreventScroll` (react-aria 3.54.0) | on iOS only, one more `<style>` each time an overlay opens (`overscroll-behavior`) |
| CodeMirror `EditorView.cspNonce`, `style-mod` | a `<style>` with that nonce in a document; a constructed sheet in a shadow root |

## Part (b): measured (2026-12-30)
React, React Aria and CodeMirror under a strict `style-src`. **Both work with a nonce for each page response, with no `unsafe-inline`.** Under the header of the core as it is today (`style-src 'self'`) they do not: CodeMirror is left unstyled and React Aria's own styles are refused. What was tried: the server sends `style-src 'self' 'nonce-<random>'` and the page holds `<meta property="csp-nonce" nonce="<random>" content="<random>">`. React Aria reads that tag by itself; CodeMirror takes the nonce through `EditorView.cspNonce.of(nonce)` in each editor.

Downloaded for this part, into a folder outside the repository, with exact versions and no install script run or present (48 packages): `react` and `react-dom` 19.3.1, `react-aria-components` 1.23.0 (`react-aria` 3.54.0, `react-stately` 3.52.0), `codemirror` 6.0.2, `@codemirror/view` 6.44.5, `@codemirror/state` 6.7.6, `vite` 8.4.6.

One page built by Vite (dialog, select, slider, an editor in the page and one in a dialog, read-only editors), in the headless shell 145, run twice with the same results: served on 127.0.0.1 with `SECURITY_HEADERS` of the core outside the sandbox, and inside the command sandbox with `--single-process`, no port and intercepted requests. The Vite build ran inside that sandbox.

| Policy / editor | Violations | Editor styled | Keyboard in a dialog |
|---|---|---|---|
| header of today, editor in the document | 4 (iPhone emulation: 6) | no (completion list off screen) | ok |
| with a nonce, editor in the document | 0 (iPhone: 0) | yes | ok |
| header of today, editor in a shadow root | 1 (React Aria) | yes | broken |
| header plus two `sha256-` of React Aria's rules, shadow root | 0 (iPhone: 0) | yes | broken |
| the same plus `enableShadowDOM()` | 0 | yes | ok |

With the nonce, at 390, 1024 and 1440 px: the dialog fits, focus is trapped in it and returns to its button, Escape closes the dialog and the select, the slider and the editor work, the read-only view takes no text.

**Why not without a nonce.** In a shadow root the Tab key of a React Aria dialog skips the editor, and Escape in its search panel closes the dialog; the repair is a `private` export of `react-stately`. Hashes of React Aria's rules change with any upgrade and do nothing for CodeMirror in a document.

**Found for the atoms of lot 4.3.** Escape on the completion list of an editor, or in an editor with nothing open, closes the whole dialog: a draft would be lost. `EditorView.editable.of(false)` makes a view unreachable by Tab and by click: a read-only view uses `EditorState.readOnly` only. Tab leaves the editor by default (keep it so).

**Not tried**: Safari, WebKit, Firefox, Google Chrome, a real phone (the iPhone runs are Chromium with an iPhone user agent), a screen reader, Linux, `playwright-core` other than 1.58.2; TanStack Router and Query; `@codemirror/merge`, language and lint packages; React Aria pieces other than the dialog, the select and the slider; the development server of Vite and its `html.cspNonce` option; server rendering.

## Not probed
Linux (CI without a sandbox, the box). The sandbox of an agent's own session (it needs a paid run). Another Playwright or Chromium version: the Mach name may change, which the browser test of the application would show.
