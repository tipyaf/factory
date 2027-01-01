---
format: 1
request: REQ-062
---
## Modules
Two independent parts of the kernel. S-1 and S-2 add a local code analysis, `fx check sast`. S-4 and S-3 change `fx box ci`. In each, pure functions of `src/check/**` decide and thin modules of `src/loop/**` run processes and read files.

**Local code analysis** (S-1, then S-2)
- `src/check/sast.ts` (business logic, new): the pin, the list of files, the options, the reading of the report, and the verdict on a scan.
- `src/check/sast-rules.ts` (business logic, new): the rule ids and the canaries. S-1 adds the module with an empty list, and an empty list is a refusal. S-2 fills it. So `fx check sast` never passes before our rules exist.
- `src/check/sast-baseline.ts` (business logic, new, S-2): the baseline file and its comparison with the findings.
- `sast/rules.yaml` (S-2): the rules, plain Semgrep YAML, shipped with the kernel.
- `src/loop/sast.ts` (io, new): finds and hashes the binary, lists the files, copies them and writes the canaries in two temporary folders, runs the two scans under one time limit.
- `src/cli/commands/check.ts` (io): the action `sast`.
- `src/loop/request-check.ts` (io): gives a request check the list of tracked files, because git cannot read the repository inside the command sandbox.

Path of `fx check sast`: pin, binary and digest, rules, list of files, scan of the canaries, scan of the tree, baseline. The first refusal ends the command.

**Box checks** (S-4, then S-3)
- `src/check/box-ci.ts` (business logic, S-4): the environment that gives the token to one `git fetch`.
- `src/loop/box-ci.ts` (io, both): S-4 changes the fetch. S-3 runs the kernel checks between the refusal rules and the install.
- `src/check/box-checks.ts` (business logic, S-3): the key `kernel_checks` of `box/checks.yaml`.
- `src/check/box-kernel.ts` (business logic, new, S-3): what the kernel checks judge, and their commit status.
- `src/check/box-install.ts` (business logic, S-3): the audit runs in the install sandbox, with another command.
- `src/loop/box-kernel.ts` (io, new, S-3): reads the tree of the commit from git objects and runs the four checks.
- `src/loop/supply-chain.ts` (io, S-3): the supply-chain check takes its paths and texts from the caller, so that the disk and the git objects go through the same code.
- `src/cli/commands/box.ts` (io, S-3): the real ports.

**By hand, outside the stories**, in the pull request of the build: the files the request's Notes list. This plan adds four points to them.
- `box/checks.yaml` gets the key `kernel_checks` with the four ids. Without it the box runs none of them.
- `box/install.sh`: `TimeoutStartSec` grows by the sum of the `timeout_min` of the kernel checks, and `box/tests/runner-check.sh` asserts the new value. The clone and the fetch of the runner script use the same settings as `fetchEnv`, set for that one command: `fx box ci` refuses to start when a `GIT_` variable is set. `fx box ci` no longer starts git's automatic maintenance, so the script runs `git maintenance run --auto` itself, without the token.
- `.factory/profiles/node-ts.yaml`: the request check is `node packages/kernel/src/cli/main.ts check sast --tracked {tracked}`.
- `docs/bootstrap/02-spec-format.md`: `sast-baseline.yaml` in the layout. It has a reason and no expiry date.

## Interfaces
- `fx.opengrepVersion` — field of `packages/kernel/package.json`: the text `2.2.0`.
- `fx.opengrepSha256` — field of `packages/kernel/package.json`: a map from `<platform>-<arch>` to 64 lower-case hex digits. It holds `darwin-arm64` and `linux-arm64`, with the digests the request gives. Another key is added once a run on it is measured and recorded.
- `sastPin` — `(manifestText: string, platform: string, arch: string) => { readonly version: string; readonly sha256: string } | { readonly problem: Problem }`, pure, in `src/check/sast.ts`. `SAST_PLATFORM` when the map has no key for the platform; the message names the platform and says that no run on it was measured. `SAST_PIN_INVALID` when the text is not JSON, a field is missing or a digest is malformed.
- `sastTargets` — `(paths: readonly string[]) => string[]`, pure: the paths whose extension is `.js`, `.jsx`, `.mjs`, `.cjs`, `.ts`, `.tsx`, `.mts` or `.cts`, whatever its case, sorted, each once. No folder is left out: tests, fixtures and root configuration files are in.
- `SastRuleSet` — `{ readonly rules: readonly { readonly id: string; readonly canary: { readonly files: readonly { readonly name: string; readonly text: () => string }[]; readonly found: readonly string[] } }[] }`. An id matches `^[a-z][a-z0-9-]*$`, so it holds no dot. A `name` is a plain file name with a TypeScript extension, used once in the whole set; `found` holds the names, at least one, of the files in each of which the rule must report.
- `SAST_RULE_SET` — constant of `src/check/sast-rules.ts`, a `SastRuleSet`. S-1: no rule. S-2: the five rules of `sast rules`.
- `sastRuleProblems` — `(rulesText: string | undefined, set: SastRuleSet) => Problem[]`, pure. `SAST_RULES_INVALID` when the set is empty, when the text is absent or is not YAML with a list `rules`, when an id is there twice, or when the ids of the text and of the set are not the same.
- `sastArgs` — `(rulesFile: string) => string[]`, pure: `scan`, `--json`, `--quiet`, `--enable-interfile`, `--interfile-dedup-by=source-sink`, `--disable-nosem`, `--max-target-bytes=0`, `--timeout=30`, `--jobs=4`, `--config=<rulesFile>`, `.`. Without the dedup option Opengrep reports one finding per sink, so a new unsafe caller of an accepted helper would change nothing. The canaries and the tree get the same list. Opengrep 2.2.0 has no `--metrics` and no `--disable-version-check`: it refuses them.
- `SastReport` — `{ readonly findings: readonly SastFinding[]; readonly scanned: readonly string[]; readonly skippedRules: readonly string[]; readonly warnings: readonly string[] }`. `scanned`: `paths.scanned`, without a leading `./`. `skippedRules`: the entries of `skipped_rules`, each as text. `warnings`: the `message` of each entry of the list `errors`, whatever its level and its type, then each line of the error output that is not blank. A normal run with `--quiet` writes nothing on the error output.
- `SastFinding` — `{ readonly rule: string; readonly path: string; readonly line: number; readonly endLine: number }`, from `start.line` and `end.line`. `rule`: the part of `check_id` after its last dot. A result with `is_ignored: true` is a finding like another.
- `readSastReport` — `(stdout: string, stderr: string) => { readonly report: SastReport } | { readonly problem: Problem }`, pure. `SAST_REPORT_INVALID` when the text is not a JSON object, when `results`, `errors`, `skipped_rules` or `paths.scanned` is missing or not a list, when an entry of `errors` has no text `message` or an entry of `paths.scanned` is not a text, or when a result has no text `check_id`, no text `path`, or no whole `start.line` and `end.line`.
- `SAST_DEPTH_WARNING` — constant of `src/check/sast.ts`, a `RegExp` anchored at both ends, without the flag `m`. It matches this text and no other, where `\n` is a line break and `<id>` is the only variable part, `(?:[^\s:]*\.)?([a-z][a-z0-9-]*)`, whose group is the rule id. The part before the id comes from the path of the rules file and may hold an empty part: measured, `/a b/.claude/w+t/rules.yaml` gives `ab..claude.wt.<id>`. The text: `SemgrepWarning:\n rule <id>: the interfile search stopped at depth 3 with calls beyond it, so a longer chain of calls from a source to a sink is not followed; --interfile-depth raises the depth, --interfile-depth=-1 removes the limit`. It is the `message` of an entry of `errors`; the rest of that entry is `"code": 2, "level": "warn", "type": "SemgrepWarning"`. A normal run of the tree gives it once for each of the four data-flow rules, and the canaries give none.
- `sastScanProblems` — `(requested: readonly string[], report: SastReport, ruleIds: readonly string[]) => Problem[]`, pure. `SAST_SCAN_INCOMPLETE` for each requested file not scanned, each scanned file not requested, each skipped rule, each finding whose rule is not in `ruleIds` or whose path is not in `requested`, and each warning that is not `SAST_DEPTH_WARNING` for one of `ruleIds`. So a rule that hits its time limit (`Timeout when running <id> on <path>`), a file read in part (`Syntax error at line`) and a file left out of the cross-file graph are refusals. The message holds the first line of the warning that is not `SemgrepWarning:`, cut at 200 characters.
- `sastCanaryProblems` — `(set: SastRuleSet, findings: readonly SastFinding[]) => Problem[]`, pure: one `SAST_CANARY_MISSED` per rule and per file of its `found` with no finding of that rule in that file.
- `SAST_TIME_LIMIT_MS` — constant 300,000 of `src/check/sast.ts`: one limit for the whole command, from the digest to the end of the second scan. A normal run takes about 20 seconds on the Mac.
- `runSast` — `(input: SastInput) => Promise<SastOutcome>`, io, in `src/loop/sast.ts`. `SastInput` is `{ root: string; trackedFile: string | undefined; platform: string; arch: string; pathVariable: string; manifestText: string; rulesFile: string; rules: SastRuleSet; timeLimitMs: number }`. `SastOutcome` is `{ problems: readonly Problem[]; files: number; accepted: number }`, with `accepted` 0 in S-1. In S-1 each finding of the tree is a problem `SAST_FINDING` with its path, its line and the rule id. A refusal other than `SAST_FINDING` stands without any finding: a partial scan never shows a result.
- `opengrep binary` — the first executable file named `opengrep` in the absolute folders of `pathVariable`; a relative or empty entry is skipped. Its real path is hashed, then that real path is run. `SAST_BINARY_MISSING` when there is none, `SAST_BINARY_MISMATCH` when its SHA-256 is not the pin; neither starts a process. The kernel never downloads it.
- `opengrep process` — started without a shell, in its own process group, in the folder it scans, with only `PATH=/usr/bin:/bin`, `LANG=C.UTF-8` and, set to a new temporary folder that is not the scanned one, `HOME` and `TMPDIR`. A code other than 0 is `SAST_RUN_FAILED`. At the time limit the group is killed and the only problem is `SAST_TIMEOUT`, whatever was found before.
- `scan folders` — two new folders of mode 0700 under the system's temporary folder, removed at the end whatever the result: one with the canary files, one with a copy of each target under its repository path. Each also holds an empty file `.semgrepignore`, which replaces Opengrep's own list of skipped folders (`test/` among them), and nothing else. So the scan does not depend on git, on an ignore file of the repository or on `node_modules`. The text of a finding is read from the copy.
- `canary scan` — the folder of the canaries is scanned before the tree, with the same binary, options and rules file. The scan must pass `sastScanProblems` and `sastCanaryProblems`; otherwise the tree is not scanned.
- `tracked files list` — without `--tracked`: `git ls-files --deduplicate -z` in `root`. With `--tracked <file>`: the NUL-separated paths of that file; when git can list the files too, the two lists must be equal, so a hand run cannot shorten the scan. `SAST_LIST_FAILED` when neither list can be read, when they differ, when a target is not a regular file on disk (a link, a file reached through a linked folder, or a deleted file), when a path is absolute or has a part `..`, when there is no target, or, since 2027-01-01, when a target holds a NUL byte or, where git can list the files, has a value of the attribute `working-tree-encoding`.
- `fx check sast` — usage `fx check sast [--tracked <file>] [--json]`. Text: `<path>:<line> <CODE> <message>` per problem, on one line through `oneLine` (without the path and line when there is none), then `<n> problems in <m> files, <k> accepted`. JSON: `{ "problems": [...], "files": <m>, "accepted": <k> }`. Exit code 0, 1 on any problem, 2 on wrong usage or outside a project.
- `{tracked}` — word of a `request_checks` command in a stack profile. `fx request check` replaces it with the path, quoted as one shell word, of a file it writes just before the sandbox of that command starts: the output of `git ls-files --deduplicate -z` in the request's worktree. The file lies in a new folder of its own, made for this one command after the checks before it have ended and given to it through the option `readable` of `runSandboxed`, so no earlier check can shorten the list. The folder is removed after the command. Before it writes the list, the kernel runs `git diff --quiet HEAD` in the worktree: when a check before it changed a tracked file, the check is failed and its command is not run. When git fails, the check is failed and its command is not run. A command without the word runs as today.
- `sast rules` — file `packages/kernel/sast/rules.yaml`, languages `javascript` and `typescript`, five ids. `shell-from-value`: text built from a value (a template with a value, text joined with a value or with `join`), or a value read from `process.env`, `process.argv`, a file, or a folder name, reaches `exec`, `execSync`, or `spawn`, `spawnSync`, `execFile` or `execFileSync` with a shell. Each call is found under every import form of `node:child_process` and `child_process`: named, renamed, `* as` and default. `code-from-value`: such a value reaches `eval`, `Function`, a `vm` run function, or the program text given to an interpreter (`node -e`, `sh -c`). `shell-through-helper`: the name of a shell, given as text in one file, reaches the program argument of `spawn`, `spawnSync`, `execFile` or `execFileSync` in a function of another file, up to 3 calls. `secret-to-fast-hash`: a value named as a secret is hashed with MD5, SHA-1 or SHA-2 in one chain `createHash(...).update(...)`. `promisified-exec`: any `promisify` of `exec`, a renamed import included, without data flow; `promisify(execFile)` is not reported. The first four use data flow with `taint_interfile`. A finding covers the argument that holds the value, so `shell-through-helper` reports in the file of the helper.
- `sast canaries` — the five canaries of `SAST_RULE_SET` in S-2, one per id. The one of `shell-from-value` has one file per import form (named, renamed, `* as`, default), all four in `found`. The one of `shell-through-helper` has two files, the helper and its caller, with only the helper in `found`: the helper alone, or a scan without `--enable-interfile`, reports nothing, so this canary proves the cross-file analysis. Each text is joined from parts when `text()` is called, so no tracked file holds a sample that a rule reports.
- `sast-baseline.yaml` — file `.factory/security/sast-baseline.yaml`: `format: 1` and `accept`, a list of `{ rule: <id of SAST_RULE_SET>, path: <repository path>, text: <the lines of the finding from `line` to `endLine`, each without the white space at its ends, joined by one space>, count: <whole number from 1>, reason: <at least 10 characters once trimmed> }`; no other key, and one entry per rule, path and text. A missing file accepts nothing.
- `applySastBaseline` — `(input: { readonly findings: readonly (SastFinding & { readonly text: string })[]; readonly baselineText: string | undefined; readonly ruleIds: readonly string[] }) => { readonly problems: readonly Problem[]; readonly accepted: number }`, pure, in `src/check/sast-baseline.ts`. Findings are grouped by rule, path and text; each source that reaches the same line is one finding, so a new unsafe caller of an accepted helper changes the number. `SAST_FINDING` for each finding of a group with no entry. `SAST_BASELINE_COUNT` when the number found is not `count`, with both numbers. `SAST_BASELINE_STALE` for an entry that matches nothing. `SAST_BASELINE_INVALID` for a malformed file; it accepts nothing then. Problems of an entry name the baseline file. No override and no inline comment changes the result.
- `fetchEnv` — `(url: string, token: string | null) => Record<string, string>`, pure, in `src/check/box-ci.ts`. Always `GIT_TERMINAL_PROMPT=0`, and through `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_<n>` and `GIT_CONFIG_VALUE_<n>`: `http.followRedirects=false`, `http.<url>.followRedirects=false` and an empty `credential.helper`. With a token, also `http.<url>.extraHeader` with the value `Authorization: Basic <base64 of x-access-token:<token>>`. `git config --get-urlmatch http.extraHeader` with this environment gives the header for `<url>` and nothing for another repository or host.
- `boxGit` — `(args: readonly string[], cwd: string, env?: Readonly<Record<string, string>>) => Promise<{ code: number; stdout: string }>`: `env` is added to the environment of that one call. Without it, nothing changes.
- `fetch of fx box ci` — `git fetch --no-tags --prune --no-auto-maintenance origin`, the only call that gets `fetchEnv`. The token is given only when `git remote get-url origin` is an address that `boxRepo` reads as the repository of the run; `<url>` is that address as git prints it. Any other origin is fetched with `fetchEnv(url, null)`. A failure is `BOX_CI_FETCH` with exit code 2 and the message `git fetch origin failed; a private repository needs a token with "Contents: Read-only"`. No argument, file of the clone, record, status or message holds the token or its base64 form.
- `KernelCheckId` — `"secrets" | "supply-chain" | "audit" | "gitleaks"`, in `src/check/box-checks.ts`: the closed list.
- `kernel_checks` — optional key of `box/checks.yaml`, a list of 1 to 4 maps with exactly `id` (a `KernelCheckId`) and `timeout_min` (a whole number from 1 to 60). An id is used once, `checks` included. A fault is `BOX_CHECKS_INVALID`. The limit covers each process the check starts.
- `parseBoxChecks` — the result of a valid file gains `kernelChecks: readonly { readonly id: KernelCheckId; readonly timeoutMin: number }[]`, in file order, empty when the key is absent. The rest is unchanged.
- `TreeFile` — `{ readonly path: string; readonly mode: string; readonly text: string }`, in `src/check/box-kernel.ts`: one entry of the commit's tree. The text of a link is its target.
- `KERNEL_TREE_LIMIT` — constant 268,435,456 of `src/check/box-kernel.ts`: the most bytes of text `readTree` reads for one commit. The repository holds 35 MiB today.
- `readTree` — `(sha: string, clone: string, timeoutMs: number) => Promise<{ readonly files: readonly TreeFile[] } | { readonly problems: readonly Problem[]; readonly timedOut: boolean }>`, io, in `src/loop/box-kernel.ts`: `git ls-tree -r -z` and one `git cat-file --batch`, whose answer is cut by the byte sizes it gives, before any decoding. Submodule entries have an empty text. `BOX_KERNEL_GIT` when git fails, an object is missing or cut, or the objects hold more than `KERNEL_TREE_LIMIT` bytes.
- `KernelCheckPorts` — `{ audit(folder: string, timeoutMs: number): Promise<{ report: string | undefined; timedOut: boolean }>; gitleaks(args: readonly string[], cwd: string, timeoutMs: number): Promise<{ code: number; log: string; timedOut: boolean }> }`. `BoxCiPorts` gains the optional field `kernel?: KernelCheckPorts`; a declared kernel check without it ends the run with `BOX_CI_ERROR` and exit code 2, before anything is posted. `audit` gives a `report` only when pnpm ended by itself with code 0 or 1. `log` is the error output of gitleaks. At the time limit the whole process group is stopped.
- `runKernelCheck` — `(check, input: { sha: string; main: string; clone: string; folder: string; today: string }, ports: KernelCheckPorts) => Promise<KernelCheckResult>`, io, in `src/loop/box-kernel.ts`. `KernelCheckResult` is `{ readonly problems: readonly Problem[]; readonly timedOut: boolean }`. `folder` is `<workParent>/<sha>.kernel`. No call opens a file of a checked-out tree or gets the token. A check that throws is a problem `BOX_KERNEL_ERROR`, never a pass.
- `kernel check secrets` — `findSecrets` on every `TreeFile` of the commit, with `secretRules` built from an empty environment, `.factory/security/secret-scan-allow.yaml` of `main` and `today`.
- `kernel check supply-chain` — `supplyChainOf` on the tree of the commit. A manifest, workflow, workspace or hook path that is a link or a submodule is `SUPPLY_FILE_INVALID`.
- `supplyChainOf` — `(paths: readonly string[], textOf: (path: string) => Promise<string | undefined>) => Promise<{ readonly problems: readonly Problem[]; readonly files: number }>`, in `src/loop/supply-chain.ts`: the checks of `fx check supply-chain`. `checkSupplyChain(root)` calls it with the files on disk; its result is unchanged.
- `kernel check audit` — `folder/audit` is made with mode 0700 and holds one file, `pnpm-lock.yaml` of the commit. `auditProblems` judges the report with `.factory/security/audit-allow.yaml` of `main` and `today`. A commit with no lockfile is `AUDIT_UNREADABLE`, and nothing is run. A registry that does not answer is `AUDIT_UNREADABLE` too.
- `auditSandbox` — `(input: { pnpm: string; work: string; home: string; socket: string }, platform: string) => InstallSandbox`, pure, in `src/check/box-install.ts`: the arguments and environment of `installSandbox`, without a store, with the command `pnpm audit --json --audit-level low --config.manage-package-manager-versions=false --registry=https://registry.npmjs.org/`. The same fields are refused, the secrets folder is hidden, and Linux is required. The arguments of `installSandbox` do not change.
- `gitleaksArgs` — `(input: { clone: string; main: string; sha: string; config: string }) => string[]`, pure, in `src/check/box-kernel.ts`: `git`, `--log-opts=-m <main>..<sha>`, `--redact`, `--no-banner`, `--no-color`, `--ignore-gitleaks-allow`, `--config`, `<config>`, `<clone>/.git`.
- `kernel check gitleaks` — `/usr/local/bin/gitleaks`, never looked up in `PATH`, started in the empty folder `folder/gitleaks` with `PATH=/usr/bin:/bin`, `LC_ALL=C`, `HOME` set to that folder, `GIT_CONFIG_GLOBAL=/dev/null` and `GIT_CONFIG_NOSYSTEM=1`. `<config>` is `folder/gitleaks.toml`, the text of `.gitleaks.toml` of `main`; when `main` has none, the check is `GITLEAKS_FAILED` and nothing is run.
- `kernel check message` — each problem of a kernel check has the message `<id> <path>:<line> <message>`, or `<id> <message>` without a path, on one line through `oneLine`, because `fx box ci` prints the code and the message only.
- `gitleaksProblems` — `(result: { readonly code: number; readonly log: string }) => Problem[]`, pure. No problem only when the code is 0, no line of the log has the level `ERR` or `FTL`, and one line says `<n> commits scanned`, where `<n>` may be 0: gitleaks does not count a commit with no text change. `GITLEAKS_FOUND` when a line says `leaks found: <n>`; anything else is `GITLEAKS_FAILED`. No message holds text of the log other than the number.
- `kernelCheckStatus` — `(check, result: KernelCheckResult) => BoxStatus`, pure, context `factory-box/<id>`: `success` and `passed`; `failure` and `failed: <code of the first problem> (<n> problems)`; `failure` and `timed out after <n> min`.
- `kernel checks of runBoxCi` — each kernel check is posted `pending` with the others, and `error` with the others when a rule refuses the commit. They run in file order after the refusal rules and the cleaning of the work folder, before the install, all of them even when one fails; then the install and the checks run as today. When the install fails, the declared checks are posted `error` as today and the kernel checks keep their own state. `today` is the date of `ports.now()`. Their states count in `factory-box/gate` and are in the record line. Their problems are in the output of the command. `<sha>.kernel` is removed before and after a run like the other folders of the commit.

## Data changes
- `packages/kernel/package.json`: the fields `fx.opengrepVersion` and `fx.opengrepSha256`.
- New file `.factory/security/sast-baseline.yaml`, written by hand and reviewed like code.
- `box/checks.yaml`: the optional key `kernel_checks`. The version stays 1, and a file without the key is read as today.
- Stack profile: the word `{tracked}` in a `request_checks` command.
- The record lines of `fx box ci` hold the kernel checks in `checks`, with the same fields. No line already written changes.
- Four new commit status contexts: `factory-box/secrets`, `factory-box/supply-chain`, `factory-box/audit` and `factory-box/gitleaks`.

## Stories
### S-1 — Run the pinned Opengrep offline with `fx check sast` and refuse a missing or incomplete scan
Component: kernel
Depends on: none
Interfaces: fx.opengrepVersion, fx.opengrepSha256, sastPin, sastTargets, SastRuleSet, SAST_RULE_SET, sastRuleProblems, sastArgs, SastReport, SastFinding, readSastReport, SAST_DEPTH_WARNING, sastScanProblems, sastCanaryProblems, SAST_TIME_LIMIT_MS, runSast, opengrep binary, opengrep process, scan folders, canary scan, tracked files list, fx check sast, {tracked}
Predicted files:
- packages/kernel/package.json
- packages/kernel/src/check/sast.ts
- packages/kernel/src/check/sast-rules.ts
- packages/kernel/src/loop/sast.ts
- packages/kernel/src/loop/request-check.ts
- packages/kernel/src/cli/commands/check.ts

### S-2 — Ship our rules with one canary each and accept today's findings only through a reviewed baseline
Component: kernel
Depends on: S-1
Interfaces: sast rules, sast canaries, SAST_RULE_SET, sast-baseline.yaml, applySastBaseline, runSast, fx check sast
Predicted files:
- packages/kernel/sast/rules.yaml
- packages/kernel/src/check/sast-rules.ts
- packages/kernel/src/check/sast-baseline.ts
- packages/kernel/src/loop/sast.ts

### S-3 — Run the secret, supply-chain, audit and gitleaks checks of `fx box ci` outside the sandbox, on git objects only
Component: kernel
Depends on: S-4
Interfaces: KernelCheckId, kernel_checks, parseBoxChecks, TreeFile, KERNEL_TREE_LIMIT, readTree, KernelCheckPorts, runKernelCheck, kernel check secrets, kernel check supply-chain, supplyChainOf, kernel check audit, auditSandbox, gitleaksArgs, kernel check gitleaks, kernel check message, gitleaksProblems, kernelCheckStatus, kernel checks of runBoxCi
Predicted files:
- packages/kernel/src/check/box-checks.ts
- packages/kernel/src/check/box-kernel.ts
- packages/kernel/src/check/box-install.ts
- packages/kernel/src/loop/box-kernel.ts
- packages/kernel/src/loop/supply-chain.ts
- packages/kernel/src/loop/box-ci.ts
- packages/kernel/src/cli/commands/box.ts

### S-4 — Let `fx box ci` fetch a private repository with the token only its runner can read
Component: kernel
Depends on: none
Interfaces: fetchEnv, boxGit, fetch of fx box ci
Predicted files:
- packages/kernel/src/check/box-ci.ts
- packages/kernel/src/loop/box-ci.ts

## Decisions
- D-1 — The verdicts are pure functions on texts (the manifest, the report, the baseline, the log, the tree); the loop modules only find, read and run (cites: CODE-004)
- D-2 — Opengrep with our own rules is the local layer, as the user decided; it is weaker than CodeQL, which stays while the repository is public (cites: ADR-0068, ADR-0022)
- D-3 — One digest per platform beside the pin of Claude Code, and only for a platform with a measured run; another platform has its own refusal, so nothing says that it works (cites: ADR-0068, ADR-0071)
- D-4 — Every reason not to trust a scan is a problem with its own code and exit code 1, and it stands without findings, so a partial result never looks like a result (cites: CODE-002)
- D-5 — One allowed warning, matched whole; any other is a refusal. The list `paths.scanned` alone proves nothing, as the request measured (cites: ADR-0068, CODE-002)
- D-6 — The canaries go through the same options and the same judge as the tree. This proves at each run that the rules load and match with the real binary, which the tests cannot do where no binary is installed (cites: ADR-0022, TST-004)
- D-7 — S-1 ships an empty rule set that is refused, instead of a sample rule: the command cannot pass between the two stories (cites: ADR-0068, CODE-002)
- D-8 — `fx request check` gives the list of tracked files through `{tracked}`: git cannot read the repository inside the command sandbox, and opening the repository to the project's commands is rejected. Where git answers, the two lists are compared (cites: ADR-0068, CODE-004)
- D-9 — The baseline holds the text of the finding and an exact number, not a line number: moving a line changes nothing, and a second copy or a new caller is refused (cites: ADR-0068, CODE-002)
- D-10 — The baseline has no expiry date: an entry that matches nothing is already a refusal, and the entries are accepted code, not advisories waiting for a fix (cites: ADR-0068)
- D-11 — The four kernel checks run in the process of `main`'s kernel and read git objects only (cites: P-1, ADR-0071)
- D-12 — `kernel_checks` is its own key with a closed list of ids and no command, so that `box/checks.yaml` cannot start another program outside the sandbox (cites: P-1, ADR-0071)
- D-13 — The key is optional: a repository without it keeps its behaviour, and the hand commit turns the checks on in a reviewed file (cites: ADR-0071)
- D-14 — The kernel checks run after the refusal rules, so that the lockfile given to pnpm has passed `lockfileProblems`, and before the install, so that they judge a commit whose install fails (cites: P-1, ADR-0068)
- D-15 — The audit reuses the install sandbox and its registry proxy instead of a second way to the network (cites: ADR-0071, ADR-0068)
- D-16 — The allow files and the gitleaks configuration come from `main`: a commit cannot accept its own finding (cites: P-1, ADR-0068)
- D-17 — The supply-chain checks get their texts from the caller, so the hosted job and the box cannot drift apart (cites: CODE-004, ADR-0068)
- D-18 — gitleaks passes only with a clean log that counts commits, because it ends with code 0 when its own git call fails (cites: ADR-0068, CODE-002)
- D-19 — The fetch gets the token through its environment, for one exact address, with redirects and prompts off; a credential helper is rejected, since it needs a program or a file that holds the token (cites: ADR-0068, ADR-0071)
- D-20 — The fetch starts no automatic maintenance: git can leave that process running after the fetch, with the token in its environment (cites: ADR-0068, ADR-0071)
- D-21 — The runner's token gets one more right instead of a second token: the runner holds the code anyway, and a second one is a second rotation (cites: ADR-0068, ADR-0071)
- D-22 — The tests use a fake `opengrep`, `gitleaks` and `pnpm` given as inputs or ports. The real binaries are proved by the canaries of the command and by the measured runs of the build session, never by a skipped test (cites: TST-003, TST-004)
- D-23 — The scan reads a copy of the listed files in an empty folder, not the repository. Measured: started in the repository, Opengrep builds its cross-file graph from every file it finds there. With `--no-git-ignore`, or where git cannot be read, as in the command sandbox, that includes `node_modules` and the scan does not end. The copy gives the same findings in the same time (cites: ADR-0068, CODE-002)

## Risks
- **Opengrep never scans a file with an upper-case extension or named `*.min.js`**, and gives no warning (measured). `sastTargets` keeps such a file, so it is always a refusal until it is renamed. The repository has none today.
- **The number in a baseline entry counts callers.** A new unsafe caller of an accepted helper needs a new review of the entry, and a removed one too. This is wanted.
- **Opengrep does not report every syntax error.** Measured: of six files with invalid code, five gave no warning and one did (`export const x = {{{ ;`). Type check and lint refuse such a file, so the scan does not claim to.
- **The options and the report were measured on macOS arm64 and Linux arm64** (the box, under the command sandbox too), with the pinned binary, no network and the corrected rules: 69 findings on 19 lines of the 880 files at `04050fe5` and 72 on 22 lines of the 916 files at `a9b5a8ea`, the same sets on both, only depth warnings and an empty error output. Linux x64 is not measured, so it is not pinned. A run that differs in anything else is a refusal, never a pass.
- **A request check in the box needs the binary outside the home folder**, which the sandbox hides. The profile line makes `fx request check` need Opengrep: `box/install.sh` puts it in `/usr/local/bin`. Until the box has that recipe, `fx check sast` fails there.
- **`check sast` as a declared check of the box breaks a test.** `box-checks-file.test.ts` asserts that `checks` holds the commands of the hosted job `suite`. Adding `sast` there needs that test changed by the test author, or the same step in `ci.yml`. The key `kernel_checks` does not touch it.
- **Between S-1 and the hand commit of the baseline, `fx check sast` refuses.** This is expected. The profile line is committed last.
- **`pnpm audit` behind the registry proxy, "Contents: Read-only" for `git fetch`, and Opengrep under the command sandbox are not proved.** The request lists them for the build. Each one fails closed.
- **The token is now in the environment of a child process.** REQ-048 kept it out of every child. Only processes of the user `ci` can read it there, during the fetch and before any code of the commit runs.
- **Regular expressions run in the kernel's process.** `timeout_min` stops the processes of a kernel check, not a slow scan of a text, nor the slow hash that `findSecrets` computes for each finding (23 ms measured). The patterns have bounds, and the time limit of the unit ends the run: its statuses then stay `pending`, which is not a pass.
- **S-3 changes seven files, the most a story may predict.** The parts are small; the io of the audit goes in `src/loop/box-kernel.ts` with the exported proxy, so `src/loop/box-install.ts` does not change.
