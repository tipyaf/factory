---
format: 1
request: REQ-098
---
## Modules
- **Judgement** (`src/check/sandbox-result.ts`, new, business logic): the key from the lines of `git ls-tree`, what makes a pass, the test files no component owns, the shape of a result and what the reader answers.
- **Run and read** (`src/loop/sandbox-check.ts`, new, io): the worktree, the settings of `origin/<main branch>`, the digests, the result file and the refusals. It uses the install and the runner checks of `src/loop/request-check.ts`, so both commands run the tests one way.
- **Command** (`src/cli/commands/check.ts`): `fx check sandbox`.
- **Merge** (`scripts/merge.ts`): asks the reader of `main` and refuses without a pass.

## Interfaces
- `sandboxKey` — `(lsTree: string) => string`: the SHA-256 of the NUL-separated entries of `git ls-tree -r -z`, those of `.factory/state/*.jsonl` left out.
- `judgeSandbox` — `(input: { install; runners: { name, files, code, report }[]; tracked: string[]; components: string[] }) => { result: "pass" | "fail"; checks; missing: string[] }`, pure.
- `readSandboxResult` — `(input: { text: string | undefined; kernel: string; settings: string }) => { answer: "pass" | "refused"; why: string }`, pure.
- `runnerChecks` and `installChecks` — exported by the request check; each takes the settings it reads and the run of a command as arguments.
- `checkSandbox` — `(root, head, ports) => Promise<outcome>`: the ports give the sandbox mode and the run, so that a test uses a stand-in.
- `fx check sandbox --head <sha> [--read]` — the lines and exit codes of S-1 and S-2.

## Data changes
One file per key, `sandbox/<key>.json`, in the folder of `FX_REVIEW_RECORDS`. No state record changes.

## Stories
### S-1 — One command runs the tests of a commit in the sandbox and keeps the result
Component: kernel
Depends on: none
Interfaces: sandboxKey, judgeSandbox, runnerChecks and installChecks, checkSandbox, fx check sandbox
Predicted files:
- packages/kernel/src/check/sandbox-result.ts
- packages/kernel/src/loop/sandbox-check.ts
- packages/kernel/src/loop/request-check.ts
- packages/kernel/src/loop/sandboxed.ts
- packages/kernel/src/cli/commands/check.ts
- .factory/project.yaml
- docs/kernel/fx-commands.md
- packages/kernel/test/unit/check/sandbox-result.test.ts
- packages/kernel/test/integration/cli/check-sandbox.test.ts
- scripts/macos-integration-tests.txt

### S-2 — The merge refuses a code pull request without that result
Component: kernel
Depends on: S-1
Interfaces: readSandboxResult, fx check sandbox
Predicted files:
- packages/kernel/src/check/sandbox-result.ts
- packages/kernel/src/loop/sandbox-check.ts
- packages/kernel/src/cli/commands/check.ts
- scripts/merge.ts
- scripts/test/unit/merge.test.ts
- docs/bootstrap/orchestrator.md
- docs/kernel/fx-commands.md
- packages/kernel/test/unit/check/sandbox-result.test.ts
- packages/kernel/test/integration/cli/check-sandbox.test.ts

### S-3 — The request check keeps the same result
Component: kernel
Depends on: S-1
Interfaces: judgeSandbox, runnerChecks and installChecks
Predicted files:
- packages/kernel/src/loop/request-check.ts
- packages/kernel/src/loop/sandbox-check.ts
- docs/kernel/fx-commands.md
- packages/kernel/test/integration/cli/request-check-sandbox.test.ts
- scripts/macos-integration-tests.txt

## Decisions
- D-1 — The result is a file in the folder of the review records, not a state record: it says something of one computer, and no branch can bring it (cites: ADR-0062)
- D-2 — The key is the content of the commit without the state records, so that the commit of the records after a request check asks no second run; a test that reads those records still runs in CI on each code pull request (cites: ADR-0062)
- D-3 — Every unit and integration test runs, not only those of the change: no test is left out for its duration (cites: ADR-0076)
- D-4 — The settings come from `origin/<main branch>` and the kernel is named in the result: a change never sets how it is judged (cites: ADR-0067)
- D-5 — An inherited sandbox writes no result: the code under test could write the file (cites: CODE-002)
- D-6 — The tests of `scripts/` are run by declaring a component `scripts`, not by a special case in the kernel: a project says where its tests are in one place (cites: CODE-002)
- D-7 — `scripts/merge.ts` asks the kernel of `main` instead of reading the file itself: the rule has one place and its tests (cites: ADR-0062)

## Risks
- **Time.** Every hand code pull request gets one more run, and a second one after `main` moved. measures.md holds the measured figure.
- **A test that passes only outside the sandbox on the Mac** fails here and not in the macOS proof: it is corrected in the pull request that meets it.
- **The component `scripts`** is read by every place that lists the components; S-1 runs the whole suite and `fx plan check`, `fx spec check` with it.
- **Lot 3.10** changes `scripts/merge.ts` too: one is built after the other.
- **The first merge with this rule** needs a result for each open code pull request: one run of the command for each.
