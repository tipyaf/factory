---
format: 1
request: REQ-057
---
## Modules
Four independent changes in the kernel. In each, pure functions decide and the existing commands and loop steps read, write and refuse.

- **Secret scan** (S-1). `src/check/secrets.ts` (business logic, new) holds the patterns, the list of secret variables, the allow file, the findings and the masking. Every caller gives it the environment, the text of the allow file and the day as values. The callers are thin:
  - `src/cli/commands/check.ts` (io): `fx check secrets`, on the tracked tree, the staged changes, given files or standard input.
  - `src/loop/state-commit.ts`, `src/loop/land.ts` and `src/loop/amend.ts` (io): the three places that commit state records. They scan before the commit; the landing also scans the story's diff.
  - `src/loop/request-pr.ts` (io): the title and the body, before the push.
  - `src/engine/claude-code-run.ts` (io): the prompt and the playbook of each agent run, masked before the engine starts.
- **Supply chain** (S-2). `src/check/supply-chain.ts`, `src/check/audit.ts` and `src/check/added-dependencies.ts` (business logic, new) judge the manifests, the workflows, the pnpm settings, the audit report and the two lockfiles. `src/loop/supply-chain.ts` (io, new) reads the files and runs `pnpm audit`. `src/cli/commands/check.ts` gets two actions; `src/loop/request-pr.ts` and `src/story/pr-body.ts` show the added dependencies.
- **Security items of a request and of its review** (S-3). `src/gate/security-items.ts` (business logic, new) decides from the texts of the request, the plan of the waves and the checklist. `src/gate/run.ts` reads them for the `specs` gate of a request target. The warnings go in the gate record, and `src/cli/commands/gate.ts` and `src/cli/commands/spec-check.ts` print them. `playbooks/reviewer.md` gets a `Security` section, so the reviewer checks the items a story cites.
- **Raw outputs** (S-4). `src/measure/record.ts` (business logic) decides which raw files are expired; `src/engine/claude-code-run.ts` (io) closes the folder and prunes it.

**Two scans of a story's diff.** A profile rule runs in the command sandbox, where git cannot read the repository and the secret variables are removed (`proofEnv`). So the rule `SEC-001` scans the whole text of the story's changed files with the patterns only, and gives the developer an early answer. The landing scans the diff in the kernel's own process, with the patterns and the known values.

**Files outside the component.** A plan lists only files under `packages/kernel`, and a developer run cannot write the others. A person commits these on the request's branch after the last landing and before `fx request check`:
- `.factory/profiles/node-ts.yaml`: the rule `{ id: SEC-001, check: "node packages/kernel/src/cli/main.ts check secrets --files {changed}" }`; and its text `.factory/rules/SEC-001.md`.
- `.githooks/pre-commit`: `node packages/kernel/src/cli/main.ts check secrets --staged` after gitleaks; `scripts/secret-guard-canaries.sh` follows, because its throwaway repository has no kernel.
- `pnpm-workspace.yaml`: `minimumReleaseAge: 4320` and `onlyBuiltDependencies: []`.
- `.factory/project.yaml`: `paths.security_checklist: docs/analyses/security-checklist-w3-w5.md`.
- `docs/security/secrets-runbook.md` and `docs/security/incidents/TEMPLATE.md` (SEC-014): the rotation table and the leak procedure of ADR-0068, sections 1.6 and 1.7. The request's Scope lists these hand commits; no story delivers them.
- `docs/kernel/secret-guard.md`, `docs/kernel/fx-commands.md` and `docs/bootstrap/02-spec-format.md`: the new commands, the two allow files, the line `Items this request cites` and the field `warnings`.

The steps under `.github/` are committed after the pull request is opened, as the request says.

## Interfaces
- `SECRET_PATTERNS` — constant of `src/check/secrets.ts`, a list of `{ id, regex }`, case-sensitive. `private-key`: a `BEGIN … PRIVATE KEY` header followed by at least 40 characters of key body (base64, white space, or the two characters `\n`), up to the footer when it is there; a header alone does not match. `github-token`: `ghp_`, `gho_`, `ghu_`, `ghs_` or `ghr_` and 36 to 255 letters or digits. `github-fine-grained-token`: `github_pat_` and 22 to 255 of `A-Za-z0-9_`. `anthropic-key`: `sk-ant-`, letters or digits, `-`, and at least 32 of `A-Za-z0-9_-`. `google-api-key`: `AIza` and 35 of `A-Za-z0-9_-`. `google-oauth-secret`: `GOCSPX-` and 28 of `A-Za-z0-9_-`. `aws-access-key`: `AKIA` or `ASIA` and 16 of `A-Z2-7`. `npm-token`: `npm_` and 36 letters or digits. `database-url`: a `postgres`, `postgresql`, `mysql`, `mariadb`, `mongodb`, `mongodb+srv`, `redis` or `rediss` URL with `user:password@`, where the user may be empty and the password has 3 characters or more and is not wholly a placeholder (`$NAME`, `${…}`, `<…>`, `{…}`).
- `SECRET_VARIABLES` — constant of `src/check/secrets.ts`: `GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN`, `GITHUB_ENTERPRISE_TOKEN`, `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`. The lot of the configuration loader adds its names here.
- `secret-scan-allow.yaml` — file `.factory/security/secret-scan-allow.yaml`: `format: 1` and `allow`, a list of `{ fingerprint: "sha256:<64 lower-case hex>", reason: <at least 10 characters once trimmed>, expires: <YYYY-MM-DD, a real day> }`; no other key. An entry holds through its `expires` day (UTC). A missing file allows nothing.
- `secretRules` — `(input: { readonly env: Readonly<Record<string, string | undefined>>; readonly allowText: string | undefined; readonly today: string }) => { readonly rules: SecretRules } | { readonly problems: readonly Problem[] }`, pure. `SecretRules` is `{ known: readonly { name: string; value: string }[]; allowed: ReadonlySet<string> }`. `known`: the variables of `SECRET_VARIABLES` whose value has at least 16 characters. `allowed`: the fingerprints of the entries that have not expired. A malformed allow file gives one `SECRET_ALLOW_INVALID` per fault, with the path of the file, and no rules.
- `SecretInput` — `{ readonly name: string; readonly file: boolean; readonly line: number; readonly text: string }`. `name`: a repository path when `file` is true, else a label such as `pull request body`. `line`: the number of the first line of `text`.
- `SecretFinding` — `{ readonly detector: string; readonly kind: "pattern" | "variable"; readonly fingerprint: string; readonly name: string; readonly file: boolean; readonly line: number }`. `detector`: the pattern id or the variable name. `fingerprint`: `fingerprintText` of the matched text. No field holds the matched text.
- `findSecrets` — `(inputs: readonly SecretInput[], rules: SecretRules) => SecretFinding[]`, pure, in input order then by position. A known value matches as it is and in its JSON-escaped form. Where a known value and a pattern match overlapping text, there is one finding, the variable's. A pattern match whose fingerprint is in `allowed` gives none; a known value always gives one, whatever `allowed` holds.
- `diffInputs` — `(diff: string) => SecretInput[]`, pure: the lines a unified diff adds, one input per run of consecutive added lines, with the new path and the line number in the new file. Removed and context lines give nothing. It reads each hunk by its line counts, so an added line that starts with `++ ` is content, not a header. Every diff that is scanned (`--staged`, the landing, the pull request) is made with `git diff --text --no-ext-diff --no-textconv --no-color`, so a file with a NUL byte or a `-diff` attribute is scanned too.
- `scannedDiff` — `(cwd: string, range: readonly string[]) => Promise<{ diff: string } | { problems: Problem[] }>`, io, exported by `src/loop/state-commit.ts`: the one place that makes a diff to scan. When git ends with a code other than 0 it gives `SECRET_SCAN_FAILED`, and every caller refuses what it was about to do; `fx check secrets --staged` then exits with code 2.
- `maskSecrets` — `(text: string, rules: SecretRules) => { readonly text: string; readonly findings: readonly SecretFinding[] }`, pure: every match that `findSecrets` reports is replaced by `[masked:<detector>]`; overlapping matches give one mask. With no finding, `text` is unchanged.
- `SECRET_FOUND` — problem of `secretProblems(findings: readonly SecretFinding[]) => Problem[]`, pure, one per finding, with the finding's line, and its `path` when `file` is true. Message: `<name> holds a secret: pattern <id>, sha256:<hex>` or `<name> holds a secret: the value of <VARIABLE>, sha256:<hex>`.
- `SECRET_ALLOW_INVALID` — problem with `path: .factory/security/secret-scan-allow.yaml`. `fx check secrets` reads it in the checkout it runs in; the landing, the amendment, the state commit, the pull request and the agent run read it in the main checkout, never in a story's worktree. The message names the entry and the key, never the value. Faults: not YAML, `format` other than 1, an unknown or missing key, a value out of its form. Every caller then refuses what it was about to do.
- `fx check secrets` — usage `fx check secrets [--staged | --stdin | --files [<path> ...]] [--json]`. No option: the tracked files of the checkout (`git ls-files`), as they are on disk; a link is scanned as the path it holds. `--staged`: the added lines of the index against `HEAD`. `--stdin`: one text, named `standard input`. `--files`: the whole text of each path, without git; a path that does not exist is skipped, and no path at all is exit code 0. Text: one line `<path>:<line> SECRET_FOUND <message>` per finding, then `<n> secrets in <m> inputs`. JSON: `{ "problems": [{ "path"?, "line", "code", "message", "detector"?, "fingerprint"? }], "inputs": <m> }`. Exit code 0, 1 on a finding or `SECRET_ALLOW_INVALID`, 2 on wrong usage, a git failure or a file that exists and cannot be read. No output holds a matched text.
- `stateSecrets` — `(root: string, tip: string, paths: readonly string[]) => Promise<Problem[]>`, io, exported by `src/loop/state-commit.ts`: the `SECRET_FOUND` problems of the lines of each path of the main checkout that the file at the revision `tip` lacks (all its lines when `tip` has no such file), with their line numbers; or the `SECRET_ALLOW_INVALID` ones. A path that does not exist gives nothing.
- `commitStateRecords` — signature unchanged. On a problem of `stateSecrets` it returns `{ problems }`, writes no commit and moves no branch.
- `fx story land secrets` — `fx story land`, after the `build` gate passes and before the merge: `stateSecrets` against the integration branch, and `findSecrets` on `diffInputs` of the story's diff with the kernel's own environment. On a problem: exit code 1 with the problems, no merge, no `landed` record, the worktree kept. Run again, it scans again: an override record changes nothing.
- `fx spec amend secrets` — `fx spec amend`, once its records are appended and before its commit: `stateSecrets` on the amended files and the state records. On a problem: `ok: false` with the problems, the branch not moved, `amendments.jsonl` and `steps.jsonl` put back as they were before the amendment appended its own records; the records of its paid gate runs stay.
- `fx request pr secrets` — `fx request pr` builds the title and the body before `git push` and scans both, named `pull request title` and `pull request body`. On a problem: exit code 1 with the problems, no push, no call to `gh`, no `pr_opened` record. Before the push it also scans, with `diffInputs`, the added lines of every commit it is about to push that the fetched main branch lacks (a merge against its first parent). This covers an acceptance-fix round, a secret added then removed inside a story branch, and the hand commits.
- `runAgentOnce` — signature unchanged. After its checks and before the engine starts, it masks `prompt` and `playbook` with `maskSecrets`; the engine gets the masked texts only, on a restart too. With `SECRET_ALLOW_INVALID` it returns `{ ok: false, problems }` and starts no engine.
- `secret_in_prompt` — line of `steps.jsonl` for each distinct finding of a run (one per text, detector and fingerprint), written before the engine starts: `{ at, level, target, step: "alert", alert: "secret_in_prompt", agent, run_step, detail }`. `detail`: `prompt: <detector> sha256:<hex>` or `playbook: <detector> sha256:<hex>`. No new step name.
- `versionProblems` — `(manifests: readonly { readonly path: string; readonly text: string }[]) => Problem[]`, pure, in `src/check/supply-chain.ts`. It reads `dependencies`, `devDependencies`, `optionalDependencies`, `peerDependencies` and `pnpm.overrides`. Accepted: an exact version `x.y.z` with an optional pre-release or build part, `npm:<name>@<exact version>` and `workspace:` specifiers. Anything else (`^`, `~`, `*`, a comparison, a tag, a git, file or URL source) is `SUPPLY_VERSION_RANGE`, whose message names the package, and the specifier only when it has at most 32 characters and none of `:`, `/` and `@`, since another one can hold a credential. No root `package.json`, or a text that is not a JSON object, is `SUPPLY_FILE_INVALID`.
- `usesProblems` — `(files: readonly { readonly path: string; readonly text: string }[]) => Problem[]`, pure: each `uses:` value of the YAML of a workflow or an action, whatever its writing style. Accepted: `<owner>/<repo>[/<path>]@<40 hex>` with a comment that holds a version (`v` and a digit) on its line, a local `./` path, and `docker://…@sha256:<64 hex>`. Anything else is `SUPPLY_USES_UNPINNED` with its line. A text that is not YAML is `SUPPLY_FILE_INVALID`.
- `installSettingProblems` — `(input: { readonly workspaceText: string | undefined; readonly manifestText: string | undefined }) => Problem[]`, pure: `SUPPLY_SETTING` on `pnpm-workspace.yaml` when `minimumReleaseAge` is absent, not a whole number or below 4320, and when `onlyBuiltDependencies` is absent, not a list of texts, or has an entry with `*` (an empty list is accepted). `SUPPLY_SETTING` too, on the file that holds it, for `overrides` in `pnpm-workspace.yaml`, `resolutions` of the root `package.json`, a `minimumReleaseAgeExclude` entry with `*`, `dangerouslyAllowAllBuilds`, `allowBuilds`, `onlyBuiltDependenciesFile`, `neverBuiltDependencies` or `auditConfig` in `pnpm-workspace.yaml` or in `pnpm` of the root `package.json`, and for `minimumReleaseAge` or `onlyBuiltDependencies` in the latter. `fx check supply-chain` also gives `SUPPLY_SETTING` for each tracked `.npmrc`, whose settings are not read.
- `fx check supply-chain` — usage `fx check supply-chain [--json]`: the three functions above on every tracked `package.json`, `.github/workflows/*.yml` and `*.yaml`, every tracked `action.yml` and `action.yaml`, and `pnpm-workspace.yaml`. Text: `<path>:<line> <CODE> <message>` per problem, then `<n> problems in <m> files`. JSON: `{ "problems": [...], "files": <m> }`. Exit code 0, 1 on a problem, 2 on wrong usage or a git failure. No network.
- `audit-allow.yaml` — file `.factory/security/audit-allow.yaml`: `format: 1` and `allow`, a list of `{ advisory: "GHSA-…", reason: <at least 10 characters once trimmed>, expires: <YYYY-MM-DD> }`; no other key. `expires` is at most 30 days after the day of the check; an entry holds through that day (UTC). A fault is `AUDIT_ALLOW_INVALID`; a missing file allows nothing.
- `auditProblems` — `(input: { readonly report: string | undefined; readonly allowText: string | undefined; readonly today: string }) => { readonly problems: readonly Problem[]; readonly excepted: readonly string[] }`, pure, in `src/check/audit.ts`. `report`: the standard output of `pnpm audit --json`. `AUDIT_ADVISORY` for each advisory whose severity is not `info`, `low` or `moderate` and whose `github_advisory_id` no live entry names; the message gives the id, the severity, the package and the title. `AUDIT_UNREADABLE` when the report is `undefined`, is not JSON, holds an `error`, or has no `advisories` map or no `metadata.vulnerabilities` map, or when the counts show a `high` or `critical` one and `advisories` holds none. `excepted`: the advisory ids an entry let through.
- `fx check audit` — usage `fx check audit [--json]`: runs `pnpm audit --json --audit-level low` in the project folder, with no `--ignore` option, and gives its standard output to `auditProblems`. pnpm missing, stopped after 120 seconds or ended with a code other than 0 and 1 is an `undefined` report. Text: one line per problem and per excepted advisory, then `<n> problems`. JSON: `{ "problems": [...], "excepted": [...] }`. Exit code 0, 1 on a problem, 2 on wrong usage.
- `addedDependencies` — `(base: string | undefined, head: string | undefined) => { readonly added: readonly { readonly name: string; readonly version: string; readonly isNew: boolean }[] } | { readonly problem: Problem }`, pure, in `src/check/added-dependencies.ts`: the keys `<name>@<version>` of `packages` in the lockfile text `head` that `base` lacks, new names first, then by name and version. `isNew`: `base` has no version of that name. An `undefined` `base` is an empty lockfile; an `undefined` `head` adds nothing. A text that is not a lockfile is `PR_LOCKFILE`.
- `PrBodyInput.dependencies` — optional field, the `added` list. When it is not empty, `prBody` adds the section `### Dependencies added to the lockfile` before `### Checks`, one line per entry: ``- `<name>` <version> (new)`` or ``- `<name>` <version> (new version)``. Absent or empty: the body is the same as today.
- `fx request pr dependencies` — `fx request pr` compares `pnpm-lock.yaml` at the merge base of the fetched main branch and the tip, and at the pushed tip, and gives the list to `prBody`. On `PR_LOCKFILE`: exit code 1, no push, no pull request.
- `readSecurityChecklistPath` — `(projectText: string) => string | undefined`, pure, in `src/spec/project.ts`: `paths.security_checklist`, trimmed; `undefined` when absent, empty or not a text.
- `Items this request cites` — line format in the `Notes` section of `request.md`: a line that, without its `*` characters and a leading `- `, starts with `Items this request cites:`. The items cited are the `SEC-<three digits>` ids of every such line; ids elsewhere in the file are not cited items. The written reason is a line that starts the same way with `No security item:`, followed by at least 10 characters once trimmed.
- `securityItems` — `(input: { readonly request: string; readonly requestText: string; readonly stories: number; readonly planText: string | undefined; readonly checklistPath: string | undefined; readonly checklistText: string | undefined }) => { readonly problems: readonly Problem[]; readonly warnings: readonly Problem[] }`, pure, in `src/gate/security-items.ts`. A request is checked when a lot of wave `W3`, `W4` or `W5` of the plan holds it or its front matter has one of these waves; any other gives two empty lists. It fails closed: `SECURITY_WAVE_UNKNOWN` when the front matter's `wave` is not `W0` to `W6`, `SECURITY_PLAN_MISSING` when there is no plan text and a checklist is named or the wave is W3 to W5; with no plan, no checklist and another wave, two empty lists. The known items are the ids in the first cell of the checklist's table rows; those from `SEC-150` up are process items.
- `SECURITY_ITEM_MISSING` — problem on `request.md`: the request cites no known item below `SEC-150` and has no written reason. The message shows the two lines to choose from.
- `SECURITY_ITEM_UNKNOWN` — problem on `request.md`, one per cited id that the checklist does not have, with the line that cites it, whether or not there is a written reason.
- `SECURITY_WAVE_UNKNOWN` — problem on `request.md`: the front matter's `wave` is not exactly `W0` to `W6`. It then stands alone.
- `SECURITY_PLAN_MISSING` — problem on `.factory/plan.yaml`: the file is absent or cannot be read, and a checklist is named or the wave is W3 to W5. It then stands alone.
- `SECURITY_CHECKLIST_MISSING` — problem on `.factory/project.yaml`: the request is checked and `paths.security_checklist` is absent, names a file that cannot be read, or names one with no item. It then stands alone.
- `SECURITY_PLAN_INVALID` — problem on `.factory/plan.yaml`: the file exists and `parsePlan` refuses it. It then stands alone.
- `REQUEST_STORIES_MANY` — warning on `request.md` for a request of a W3 to W5 lot with more than five story files; the message gives the number.
- `GateRecord.warnings` — optional field `warnings?: readonly RecordedProblem[]` of a line of `gates.jsonl`, present only when not empty. It never changes `result`.
- `fx gate specs` — on a request target, the problems of `securityItems` fail the gate next to the others; a story target is not checked. Each warning is one line `warning: <path>:<line> <CODE> <message>` on stderr, with `--json` too; the exit code ignores it. `fx spec amend` and `fx spec write` print the warnings of their gate records in the same way.
- `Security section of the reviewer playbook` — section `## Security` after `Never` in `playbooks/reviewer.md`. It says: read the `SEC-nnn` items the story cites in the checklist that `paths.security_checklist` of `.factory/project.yaml` names; check that the code does what each one asks; report a missing or partial one as a finding whose title starts with the item id, whose `criterion` is the full ID of the story's AC that covers the item, and whose proof fails while the item is missing, because the kernel makes a `fix` of that form only; an item that no AC covers is reported with `rule: SEC-nnn`. The header and the other sections do not change.
- `RAW_RETENTION_DAYS` — constant 30 of `src/measure/record.ts`.
- `expiredRawFiles` — `(names: readonly string[], at: string) => string[]`, pure, in `src/measure/record.ts`: the names of the form `<run id>.jsonl` whose run id holds a time more than 30 times 24 hours before `at`. Exactly 30 days is kept. Any other name is never returned.
- `raw output folder` — before the engine starts, an agent run makes `.factory/state/raw/` when it is missing, sets it to mode `0700` (an existing folder too, `.factory/state` unchanged) and deletes the files `expiredRawFiles` names. An entry that is not a regular file is kept. When the path or `.factory/state` is a link, or the path is not a folder: `{ ok: false }` with the problem `RAW_DIR_UNSAFE`, and no engine starts. A file already gone is no error.

## Data changes
- New files, written by hand and reviewed like code: `.factory/security/secret-scan-allow.yaml` and `.factory/security/audit-allow.yaml`. Both are optional.
- `.factory/project.yaml`: new optional key `paths.security_checklist`.
- `request.md`: the lines `Items this request cites:` and `No security item:` in `Notes` have a meaning for a request of a W3 to W5 lot. The format version stays 1.
- `steps.jsonl`: `alert` lines with `alert: "secret_in_prompt"` and no `metric`. `gates.jsonl`: the optional field `warnings`. No line already written changes.
- `.factory/state/raw/`: mode `0700`; run outputs older than 30 days are deleted. The `runs.jsonl` line of a deleted output stays, so its `raw_ref` can name a file that is gone.

## Stories
### S-1 — fx check secrets scans what leaves the machine
Component: kernel
Depends on: none
Interfaces: SECRET_PATTERNS, SECRET_VARIABLES, secret-scan-allow.yaml, secretRules, SecretInput, SecretFinding, findSecrets, diffInputs, scannedDiff, maskSecrets, SECRET_FOUND, SECRET_ALLOW_INVALID, fx check secrets, stateSecrets, commitStateRecords, fx story land secrets, fx spec amend secrets, fx request pr secrets, runAgentOnce, secret_in_prompt
Predicted files:
- packages/kernel/src/check/secrets.ts
- packages/kernel/src/cli/commands/check.ts
- packages/kernel/src/loop/state-commit.ts
- packages/kernel/src/loop/land.ts
- packages/kernel/src/loop/amend.ts
- packages/kernel/src/loop/request-pr.ts
- packages/kernel/src/engine/claude-code-run.ts

### S-2 — Supply-chain checks refuse what the baseline forbids
Component: kernel
Depends on: none
Interfaces: versionProblems, usesProblems, installSettingProblems, fx check supply-chain, audit-allow.yaml, auditProblems, fx check audit, addedDependencies, PrBodyInput.dependencies, fx request pr dependencies
Predicted files:
- packages/kernel/src/check/supply-chain.ts
- packages/kernel/src/check/audit.ts
- packages/kernel/src/check/added-dependencies.ts
- packages/kernel/src/loop/supply-chain.ts
- packages/kernel/src/cli/commands/check.ts
- packages/kernel/src/loop/request-pr.ts
- packages/kernel/src/story/pr-body.ts

### S-3 — A W3 to W5 request names a security item and the reviewer checks it
Component: kernel
Depends on: none
Interfaces: readSecurityChecklistPath, Items this request cites, securityItems, SECURITY_ITEM_MISSING, SECURITY_ITEM_UNKNOWN, SECURITY_CHECKLIST_MISSING, SECURITY_PLAN_INVALID, SECURITY_PLAN_MISSING, SECURITY_WAVE_UNKNOWN, REQUEST_STORIES_MANY, GateRecord.warnings, fx gate specs, Security section of the reviewer playbook
Predicted files:
- packages/kernel/src/gate/security-items.ts
- packages/kernel/src/gate/run.ts
- packages/kernel/src/spec/project.ts
- packages/kernel/src/state/records.ts
- packages/kernel/src/cli/commands/gate.ts
- packages/kernel/src/cli/commands/spec-check.ts
- packages/kernel/playbooks/reviewer.md

### S-4 — Raw engine outputs are private and pruned after 30 days
Component: kernel
Depends on: none
Interfaces: RAW_RETENTION_DAYS, expiredRawFiles, raw output folder
Predicted files:
- packages/kernel/src/measure/record.ts
- packages/kernel/src/engine/claude-code-run.ts

## Decisions
- D-1 — Every decision of the four stories is a pure function that gets the environment, the texts and the day as values; the commands and the loop only read, run and refuse (cites: CODE-004)
- D-2 — One module holds the patterns, the known values, the allow file and the masking, so the command, the records, the pull request and the prompts cannot disagree on what a secret is (cites: ADR-0068, CODE-004)
- D-3 — The profile rule scans whole changed files by name, because git cannot read the repository inside the command sandbox; a changed file is a superset of its diff (cites: ADR-0022, ADR-0068)
- D-4 — The landing scans the story's diff again in the kernel's process, because the sandbox removes the secret variables and a profile rule could never match a known value; passing them into the sandbox is rejected, since agent-written code runs there (cites: ADR-0068)
- D-5 — A finding is refused by running the scan again at each landing, never by reading a gate record, so an override of the `build` or `acceptance` gate cannot let one through and `fx gate override` needs no change (cites: ADR-0068, ADR-0052)
- D-6 — The allow file covers pattern matches only: an exact match of a known value is never a false positive (cites: ADR-0068)
- D-7 — A `private-key` match needs a key body and its fingerprint covers that body; with the header alone, one allow entry would accept every key (cites: ADR-0068)
- D-8 — A known value under 16 characters is ignored: it would match ordinary text, and every token of the fixed list is longer (cites: ADR-0068)
- D-9 — Only the record lines that the integration branch lacks are scanned: the others are already committed, refusing them would block every later landing, and the scan of the tree reports them (cites: ADR-0062, ADR-0068)
- D-10 — A record that holds a secret is refused and not masked, as the baseline decides; a prompt is masked and recorded (cites: ADR-0068, ADR-0027)
- D-11 — The landing scans before the merge, and the pull request text is built and scanned before the push, so a refusal leaves nothing half done (cites: ADR-0062, CODE-002)
- D-12 — `fx spec amend` scans too, although the request names no command: it is the third place that commits state records (cites: ADR-0062, ADR-0068)
- D-13 — Masking sits in `runAgentOnce`, the one place that starts the engine, so retries, restarts and every agent are covered (cites: ADR-0027, ADR-0057)
- D-14 — A secret in a prompt is an `alert` step with its own name, not a new step: the readers of steps already accept an `alert` without a metric (cites: ADR-0062)
- D-15 — A malformed allow file, an unreadable audit report, an unreadable lockfile and a missing checklist are problems, never an empty result (cites: ADR-0068, CODE-002)
- D-16 — The settings check also refuses the pnpm keys that undo the two required ones or that hide advisories: pnpm 10.32.1 merges `allowBuilds` into the build script list and drops the advisories named in `auditConfig` from its report (cites: ADR-0068)
- D-17 — `uses:` and the settings are read from the parsed YAML, not with a line pattern, so another writing style does not escape the check (cites: ADR-0068)
- D-18 — The audit is judged on its report, not on the exit code of pnpm, which is 1 both for an advisory and for a registry failure; an unknown severity counts as high (cites: ADR-0068, CODE-002)
- D-19 — An added dependency is shown and does not refuse: it is a review item. Every new `name@version` is listed and new names come first, so a bump that brings another package is visible (cites: ADR-0068, ADR-0031)
- D-20 — A request is checked when the plan of the waves or its front matter puts it in W3 to W5, so a request not yet in the plan is not let through; the check fails closed on an unknown wave and on a malformed plan, and on a missing one unless the project names no checklist and the wave is not W3 to W5, which keeps a project that does not use the check working (cites: ADR-0056, CODE-002)
- D-21 — Cited items are read from one named line, the one this request already uses: read from the whole file, an item named under `Out of scope` would pass the gate (cites: ADR-0054, ADR-0068)
- D-22 — Process items are the ids from `SEC-150` up, the range the checklist reserves for them, so a renamed heading does not turn them into ordinary items (cites: ADR-0068)
- D-23 — The plan and the checklist are not among the fingerprints of the gate record: each new lot changes the plan and would stale the specs gate of every request (cites: ADR-0001)
- D-24 — A warning is a field of the gate record next to `problems`, so `fx gate`, `fx spec amend` and `fx spec write` show the same one and the result does not change (cites: CODE-002, CODE-003)
- D-25 — The reviewer is told to name the AC in `criterion`: the kernel makes a `fix` only of a failing proof on an AC of the story, and a finding with a `rule` alone stays advisory (cites: ADR-0068, ADR-0064)
- D-26 — The age of a raw output comes from the run id in its name, not from the file's date, which a copy resets; a file the kernel did not name is never deleted (cites: ADR-0068, CODE-004)
- D-27 — The raw folder is closed and pruned before the engine starts, so a failure there costs no paid run (cites: ADR-0068, ADR-0066)
- D-28 — Unit tests prove the pure functions; integration tests prove each refusal before its write, push or engine start, and the folder mode. Each protection gets a test that tries to pass it, with fake secrets assembled at run time, so that no test file holds one (cites: TST-004, TST-005, CODE-004)
- D-29 — No ADR is proposed: the four stories apply the security baseline, and the known values come from a fixed list by the ruling the request cites (cites: ADR-0068)

## Risks
- **Files to commit by hand.** Until `paths.security_checklist` is in `.factory/project.yaml`, the specs gate of every W3 to W5 request is refused with `SECURITY_CHECKLIST_MISSING`. Until the profile has its rule, only the landing scans a story. The profile is read from the main checkout, so the rule takes effect after the merge. A change of `pnpm-workspace.yaml` or of `.github/` makes the box CI refuse the branch (`installConfigProblems`, `workflowProblems`): the user decides there.
- **Known values are often absent.** The scan sees a token only when its variable is set in the environment of the `fx` command. A `gh` login kept in the keychain is not covered; the patterns are what stops it.
- **A finding in a state record needs a person.** The secret is rotated first, then the uncommitted line is corrected by hand; the landing refuses until then. This is the one case where a local record is changed, and the runbook says so.
- **A finding in a prompt is quiet.** It is one line in `steps.jsonl`; neither `fx inbox` nor the run's output shows it. The inbox part of SEC-012 is not in this request.
- **Example URLs.** A database URL with an invented user and password in a document is a `database-url` finding. A placeholder such as `<password>` or `${PASSWORD}` avoids it. The patterns, tried on the files of this checkout, find nothing today.
- **File names with spaces.** The profile rule passes names through a shell line, so such a name is split and skipped there. The scan of the landing reads the diff and is not affected.
- **Long pull request body.** GitHub refuses a body above 65,536 characters. A request that adds about a thousand packages at once would fail with `PR_FAILED` after the push.
- **The audit endpoint.** pnpm 10.32.1 calls the legacy endpoint. If npm closes it, `fx check audit` fails until pnpm is upgraded; it never passes in silence.
- **`minimumReleaseAgeExclude`.** The check does not refuse this pnpm key, which exempts named packages from the delay; the review of the pull request sees it.
- **Request REQ-056.** It is in the W3 lot `3.0a` and has no line of cited items. Its specs gate would be refused if it ran again after this request. It also changes `land.ts`, `amend.ts`, `gate.ts` and `spec-check.ts`, more than the one shared file the request names, so the build starts after its merge.
- **Stories that share files.** S-1 and S-2 both change `check.ts` and `request-pr.ts`; S-1 and S-4 both change `claude-code-run.ts`. The breakdown gives them no dependency, so they must be built one after the other, as `scheduler.max_parallel: 1` does today.
- **Test time.** Counted over the files on disk, `records.ts` is reached by 224 test files, `project.ts` by 95, `record.ts` by 90, `run.ts` of the gate by 69 and `claude-code-run.ts` by 65. The green runs of S-3 and S-4 are slow for small changes.
- **Platform list.** A new integration test that lands a story, opens a pull request or runs an agent must be added to `scripts/macos-integration-tests.txt`, outside the component. Adding the tests to files already listed there (`land.test.ts`, `request-pr.test.ts`, `amend.test.ts`, `run-agent.test.ts`, `gate-request.test.ts`) avoids it.
