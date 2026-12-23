---
format: 1
id: REQ-062
type: improvement
title: Going private, local code analysis and box checks that work on a private repository
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
The user wants this repository private, and asked to prepare first (P-35). The user makes the switch. Facts below were read at `04050fe5` on 2026-12-23.

What stops or changes on the day of the switch:
- **CodeQL stops.** Code scanning becomes unavailable on a private repository without a paid product, which a personal account cannot buy. The user decided that the replacement must be free, and chose Opengrep with our own rules.
- **Secret scanning and push protection stop too.** They are free for public repositories only. Commit messages and pull request comments then have no scan at all.
- **The CI of the box stops.** Its runner clones and fetches the repository over https with no credential (`box/install.sh`, the runner clone and the unit's script; `boxGit` in `packages/kernel/src/loop/box-ci.ts`). On a private repository each run ends with `BOX_CI_FETCH`.
- **The rules on `main` stop on the Free plan.** They need GitHub Pro on a private repository.
- **Hosted CI is paid.** About 30 USD a month for Linux at today's rhythm, with 12 USD included in Free and 18 in Pro. With no payment method, jobs are blocked once the included amount is used.
- **The box does not run every check of hosted CI.** `check secrets`, `check supply-chain`, `check audit` and gitleaks run in the hosted job only. They need git or the network, which the sandbox of a box check does not have.

Exposed: the owner, whose code would change with no analysis and with fewer checks than today, and with no message saying so.

## Scope
- `fx check sast` runs Opengrep 2.2.0 with our rules on every tracked JavaScript and TypeScript file, tests included, offline. A missing or different binary, a platform with no measured run, a scan that is incomplete or too long, or a report that cannot be read is a refusal, never a pass.
- Our rules: `shell-from-value`, `code-from-value`, `shell-through-helper`, `secret-to-fast-hash`, and the hole of `promisify(exec)` closed. One canary per rule. A finding is accepted only through a reviewed baseline file.
- `fx box ci` runs the secret scan, the supply-chain check and the dependency audit on the commit, outside the sandbox of the other checks, without running any code of the commit.
- `fx box ci` reads a private repository with the token that only its runner can read.

## Out of scope
- The switch itself, a change of a repository setting, a paid plan or tool.
- Rules for HTTP, files and SQL. They are written when lots 3.1 and 3.2 bring that code, and judged on a new set of defects that no rule author has seen.
- `eslint-plugin-sonarjs` (its licence does not fit our use), the public Opengrep rules (no real finding in the trial), a public branch with vulnerable samples.
- Turning CodeQL off while the repository is public.
- A scan of commit messages and pull request comments.
- Dependabot: it stays free on a private repository and is kept as it is.

## Stories
- S-1 — Run the pinned Opengrep offline with `fx check sast` and refuse a missing or incomplete scan
- S-2 — Ship our rules with one canary each and accept today's findings only through a reviewed baseline
- S-3 — Run the secret, supply-chain, audit and gitleaks checks of `fx box ci` outside the sandbox, on git objects only
- S-4 — Let `fx box ci` fetch a private repository with the token only its runner can read

## Notes
**Design step skipped**: this request changes no screen.

**Stories in mind** (the planner writes the list, with these four and this numbering, which the text below uses; all of component `kernel`):
- S-1: `fx check sast` runs the pinned Opengrep and refuses an incomplete scan. Depends on none.
- S-2: our rules, one canary each, and a reviewed baseline. Depends on S-1.
- S-3: the box runs the secret, supply-chain, audit and gitleaks checks outside the sandbox. Depends on S-4 (same file, no other reason).
- S-4: the box checks a private repository. Depends on none.

**User decisions**, 2026-12-23, closed: going private is prepared first and the user makes the switch; the replacement of CodeQL must be free on a private repository; Opengrep with our own rules, as one layer beside the typed lint and the independent security review; CodeQL stays while the repository is public; the macOS tests run locally before a merge and no longer on hosted runners (P-27).

**What Opengrep is worth, plainly.** With our four rules it finds 3 of the 4 cases CodeQL found here. On 12 new defects written before any run it finds 2, and 7 of the 12 are seen by no tool tested. CodeQL was not run on those 12 (licence). This is a weaker layer than CodeQL, not an equal.

**Items this request cites**: SEC-009, SEC-097, SEC-110, SEC-111, SEC-114, SEC-116, SEC-117. SEC-116 and SEC-117 are review items. SEC-117 names CodeQL and secret scanning, so its row and section 6 of ADR-0068 get an amendment by hand in this pull request.

**Measured on 2026-12-23**, on this Mac, network denied, with the binary of the trial (its SHA-256 equals the one of the release). These facts shape S-1:
- 872 files under `packages/` and `scripts/`, 19 findings (6 in source, 1 in `scripts/`, 12 in tests), 19 seconds, about 1.3 GB.
- Without extra options the scan skips `test/` folders and files above 1 MB, and ends with code 0.
- When files are named one by one, `paths.scanned` lists them all, even those whose cross-file rules did not run. Only a warning says so ("absent from the interfile graph"). So that list alone proves nothing.
- A file read in part gives a warning and code 0, but not every syntax error does: of six files with invalid code, five gave no warning. A rule that hits its time limit gives a warning and code 0. Findings give code 0 without `--error`.
- Started in the repository, Opengrep builds its cross-file graph from every file it finds there. With `--no-git-ignore`, or where git cannot be read (as in the sandbox of `fx request check`), `node_modules` is included and the scan does not end: stopped after more than 2 minutes, and after 50 seconds for 8 files. A copy of the tracked files alone, in an empty folder, gives the same 19 findings in 21 seconds, with the 8 files of the root included.
- An empty `.semgrepignore` in the scanned folder replaces Opengrep's own list of skipped folders. With `--quiet`, a normal run writes nothing on the error output.
- An inline comment `nosemgrep` hides a finding. With `--disable-nosem` it is reported with `is_ignored: true`.
- The rule id in the report starts with the path of the rule file, so it differs between computers. Only its last part is ours.
- By default Opengrep reports one finding per sink: a second file that sends a value to an accepted helper changes nothing. With `--interfile-dedup-by=source-sink` each source counts: 69 findings on the same 19 lines, the same in three runs.
- With `node:child_process`, the trial rules missed `import * as`, the default import and a renamed `exec`, with no warning. The corrected rules find these forms.
- A finding starts on the line of the argument, not of the call, and can cover several lines.
- On this repository each of the four rules warns that its search stopped at depth 3. This is the one warning a normal run gives.
- `promisify(exec)` hides the shell from `shell-from-value`: confirmed. A plain rule on `promisify` of `exec`, with no data flow, finds the five forms tried (renamed imports included) and does not report `promisify(execFile)`. This repository has none today.
- Measured in the box (Linux arm64), offline and under the command sandbox, with the corrected rules: the same findings as on the Mac, 69 on 19 lines at `04050fe5` and 72 on 22 lines at `a9b5a8ea`, error output empty, about 1.3 GB, 22 to 53 seconds. The sandbox hides the home folder, so the binary must lie outside it.

**Decisions for the stories**
- *The binary.* The kernel never downloads it. The version and one SHA-256 per platform sit in `packages/kernel/package.json`, beside the pin of Claude Code. The command finds `opengrep` in `PATH`, compares its digest with the pin, then runs it. A platform is pinned only once a run on it was measured and recorded; any other one is refused with its own code, and nothing says that it works. Today those are macOS arm64 and Linux arm64 (the box). Linux x64 is not measured, so hosted CI runs no `check sast`. The digests published by the release `v2.2.0` are `d7883ca87e3f6370cf3c86719ac478c688bbc91a6a959b52ed513b4e55f26618` (macOS arm64), `135a399a546e555f386dec49fd66ccd4a569245d0e304b0109974c98d97470ca` (Linux arm64) and `c5c4eaa125fb86348107e90faedee4fb8dfcd69b02eede3d035a7dd798e73a74` (Linux x64).
- *A complete scan.* The command takes the list of files from `git ls-files`, copies these files into an empty folder of its own and scans that folder. It refuses when the scanned files are not exactly that list, when a rule was skipped, and on any error or warning other than the depth warning above (a list of what is allowed, not of what is forbidden). The canary of the rule across files has two files, so it also proves the cross-file analysis. Before the tree, it scans the canaries with the same binary, the same options and the same rule files, and refuses when one is not found. One time limit covers the whole command, canaries included; reaching it is a refusal, whatever was found before.
- *The baseline*, `.factory/security/sast-baseline.yaml`: rule, path, the text of the finding, how many findings have that text in that file, and a reason. A new finding fails, and so does a second copy of an accepted line or a new unsafe caller of an accepted helper: the number must be exactly the one found. An entry that matches nothing fails too, so the list can only shrink or be reviewed. No inline comment and no `fx gate override` accepts a finding.
- *The rules ship with the kernel*, with the canaries. The text of a canary is assembled when the test or the command runs, so no file of the repository holds a vulnerable sample.
- *S-3 reads git objects, not the checked-out folder.* The runner's clone holds the commit: the manifests, workflows and texts are read with `git ls-tree` and `git cat-file`, by the kernel of `main`. No file of the tested folder is opened, no command of the commit runs. A closed list of kernel checks is declared in `box/checks.yaml`.
- *The audit runs in an empty folder made by the kernel*, which holds one file: the lockfile of the commit. Measured on pnpm 10.32.1 with a control project: this file alone gives the same advisories as the whole project. The other files of a commit are not neutral: a `.pnpmfile.cjs` runs its code during `pnpm audit`, an `.npmrc` sends the request to another registry, `auditConfig` (in `package.json` or `pnpm-workspace.yaml`) hides an advisory, `packageManager` downloads and starts another pnpm. The exceptions come from `.factory/security/audit-allow.yaml` of `main`. The registry is given on the command line. The audit needs `registry.npmjs.org` only: it runs in the install sandbox that exists, behind its registry proxy. When the registry does not answer, pnpm gives a JSON error, which is a refusal.
- *gitleaks*, already pinned in the box (8.30.1), scans the commits that `main` does not have (`main..sha`, merges included), with the configuration of `main` written in a file outside the clone. Measured: an inline comment `gitleaks:allow` hides a finding unless `--ignore-gitleaks-allow` is given; a `.gitleaksignore` in the scanned folder or in the current folder hides one too, and `--gitleaks-ignore-path` does not prevent it; a `.gitattributes` in the scanned folder hides the text of a file. So the scan names the git folder of the clone, not its checked-out files, and starts from an empty folder. A line `ERR` in its log is a refusal, because it ends with code 0 when its own `git` call fails.
- *S-4 uses the token the runner already has*, with one more right, "Contents: Read-only". git receives it through its environment, for the address of this repository only, never in an argument, a remote URL, a file of the clone or a log. Only the fetch receives it, not the other git commands. git follows a redirect by default, and measured here it then asks the other host (curl 8.7.1 did not send it the token): redirects are switched off for this call, so a redirect is a failed fetch and no other host is asked. A second token would mean a second rotation for no smaller exposure: the runner holds the code anyway.

**Committed by hand, outside the stories** (a story writes only under `packages/kernel`, so no story delivers these; the build session does), reviewed in the pull request of the build: the switch checklist `docs/install/going-private.md`; `box/versions.env` and `box/install.sh` (Opengrep in the box, checked by digest as gitleaks is; the authenticated clone and fetch; new recipe version), `box/checks.yaml` (`sast` and the kernel checks), `.factory/profiles/node-ts.yaml` (`fx check sast` as a request check), `.factory/security/sast-baseline.yaml`, `docs/install/factory-box.md` (the new right of the token), `docs/kernel/fx-commands.md`. Under `.github/`, after the user's yes only: one step in the job `secrets` of `ci.yml` while the repository is public.

**Where each check runs once the repository is private**

| Check | Box, each pushed commit | Mac, before a merge | Hosted, on `main` only |
|---|---|---|---|
| Lint, types, unit and integration tests, mutation dry run, canaries of the gates | yes (today) | yes (`fx request check`) | yes |
| macOS sandbox tests | no | yes (P-27) | no |
| `check sast` | yes (S-1) | yes | no |
| `check secrets`, `check supply-chain`, `check audit`, gitleaks | yes (S-3) | gitleaks and secrets, in the git hooks | yes |
| zizmor | no: the box refuses a commit that changes `.github/` | by hand, when `.github/` changes | yes |
| CodeQL | no | no | stops |

Hosted CI on `main` only is about 50 merges a week of 6 minutes, so about 8 USD a month, inside the 12 included. This is an estimate, to compare with the first bill.

**Switch checklist, for the user** (written as `docs/install/going-private.md` by hand in the build). The order matters:
1. The box has the recipe of this request, and its token has "Commit statuses: Read and write" and "Contents: Read-only". `factory-box/gate` was posted on at least three pull requests.
2. `fx check sast` is green on `main`, in the box and on the Mac.
3. The local merge script requires `factory-box/gate` and the macOS proof, and no longer the CodeQL and hosted checks. Until it is changed it refuses every merge, which is the safe side.
4. The hosted workflows run on `main` only (a change under `.github/`).
5. The user makes the switch in the repository settings.
6. After it: one test commit gets `factory-box/gate`; a pull request with a planted finding is refused; the Dependabot settings are still on; `SECURITY.md` no longer points to private vulnerability reporting, which is for public repositories.
7. What was public stays copied elsewhere: forks stay public and are detached, clones and archives remain. A secret that was ever public is still leaked. Stars and watchers are erased. The one-line install, which downloads from public releases, cannot work.

**Threat model.** Guarded against, as mistakes by a person or an agent:
- shell or program text built from a value, a shell started through a helper or `promisify`, a secret hashed with a fast hash, in a tracked JavaScript or TypeScript file, in the flows our rules can follow;
- a scan that did not happen or was partial and looks green: missing, older or replaced binary, skipped folder, large file, file read in part, rule that did not load or ran out of time, inline ignore comment, ignore file in the repository, time limit, platform never measured, second copy of an accepted line, new unsafe caller of an accepted helper;
- a commit in the box that carries a known secret, a version range, an unpinned action, or a dependency with a high advisory, once hosted CI no longer runs on it;
- a commit that tries to use a kernel check of the box to run its code or read the token: the checks read git objects, the audit sees the lockfile of the commit and nothing else of it, and the token folder stays hidden from every sandbox;
- a commit that brings its own gitleaks configuration, ignore file or inline comment to hide a secret: none of them is read;
- the token in an argument, a URL, a log, a record or a status, or sent to another host after a redirect.

Not guarded against; the layer that covers each one is named:
- the defects our rules do not describe (path traversal, SQL injection, SSRF, link following, unchecked input, flows deeper than 3 calls): the independent security review of each pull request, and new rules with lots 3.1 and 3.2;
- a file with a syntax error that Opengrep reads without a warning: type check and lint refuse it;
- code written to escape the rules on purpose: the same review. Pattern rules are not a wall;
- a change to the rules, the pin, the baseline or `box/checks.yaml` in the same pull request: human review. The box reads `box/checks.yaml` and runs its kernel checks from `main`, but `check sast` runs as the commit's own code, like lint;
- a binary replaced between the check of its digest and its start: none. Someone who can do that already controls the account;
- a flaw in Opengrep that a scanned file triggers: the scan runs in the command sandbox, with no network, in `fx request check` and in the box. A run by hand has no sandbox;
- a compromised Opengrep release: the digest protects from a later change, not from a bad 2.2.0. Its signature was checked with cosign in the trial, for macOS only;
- a secret in a commit message or a pull request comment after the switch: none. Fewer people can read it, and the leak procedure applies;
- a push to `main` that skips every check: on the Free plan, no rule of GitHub. Today's rules do not stop it either for the owner's account, which may always bypass them, and every session pushes with that account. Agent runs cannot read its token (SEC-089);
- a forged `factory-box/gate` status: anyone who can write statuses with the owner's account. Same limit as today;
- a theft of the runner's token: it reads the code and writes statuses of this one repository, for 90 days at most;
- a secret in a binary file or in a file name: gitleaks reads the text of the changes only. `check secrets` reads the tracked files whole; nothing covers a binary file removed before the last commit;
- what the audit tells the npm registry: the names and versions of our dependencies, and the names of our package folders (`packages/core` and the like), measured on the lockfile of this repository. No code, no repository name and no package name of ours is in it. This is accepted: hosted CI sends the same today;
- a new advisory published after the merge: Dependabot alerts.

**To be checked in the build** (not verified today): Opengrep in the box beside the other checks (enough memory); `pnpm audit` through the registry proxy of the install sandbox; that "Contents: Read-only" is enough for `git fetch` (the official page read does not say it in words); how `dev` and the sessions in the box fetch a private repository.

**Questions for the user**, answered on 2026-12-23: 1 yes for the Mac and the box, no for hosted CI; 2 A; 3 A. As asked:
1. *Downloads.* Opengrep 2.2.0 from its official GitHub release: 176 MB on the Mac, 166 MB in the box, 162 MB for each hosted run while the repository is public. Recommended: yes for the Mac and the box, no for hosted CI, where CodeQL still runs.
2. *Protection of `main` once private.* A: stay on Free, and the local merge script is the only gate (recommended now). B: GitHub Pro, which keeps the rules and gives 18 USD of Actions in place of 12; its price is shown in the account's billing settings and was not found on the official pages read. B adds little while every push uses the owner's account, which bypasses the rules. It becomes worth it with the machine account (SEC-096).
3. *Hosted CI once private.* A: on `main` only, after the merge (recommended, about 8 USD a month, inside the included amount). B: on every pull request too, about 30 USD a month. C: none.

**Order in the wave.** This lot blocks no other lot, and is cut first if W3 runs out of time. S-4 is the only story the switch cannot do without: with no fetch, the box checks nothing. If W3 runs short, S-4, S-1 and S-2 are built before S-3. S-1 comes before S-2. S-3 and S-4 change the same file (`packages/kernel/src/loop/box-ci.ts`), so they are built one after the other, S-4 first.

**Prior art** (read 2026-12-23):
- Opengrep: release and digests (https://github.com/opengrep/opengrep/releases/tag/v2.2.0); cross-file rules need both `--enable-interfile` and `taint_interfile` (https://github.com/opengrep/opengrep/blob/main/docs/interfile/05-cli-and-tools.md); an ignore file could read outside the repository before 2.2.0 (https://github.com/opengrep/opengrep/security/advisories/GHSA-6m8v-5hp8-q8qm).
- Ignore files and comments of Semgrep, from which Opengrep comes (https://docs.semgrep.dev/ignoring-files-folders-code); `--baseline-commit` compares with a commit, which hides an old finding without a review, so it is not used (https://docs.semgrep.dev/cli-reference).
- GitHub: what a change of visibility does (https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility); plans (https://docs.github.com/en/get-started/learning-about-github/githubs-plans, https://github.com/pricing); prices per minute (https://docs.github.com/en/billing/reference/actions-runner-pricing) and blocking without a payment method (https://docs.github.com/en/billing/concepts/product-billing/github-actions); secret scanning (https://docs.github.com/en/code-security/secret-scanning/introduction/about-secret-scanning); private vulnerability reporting (https://docs.github.com/en/code-security/security-advisories/working-with-repository-security-advisories/configuring-private-vulnerability-reporting-for-a-repository); CodeQL CLI terms (https://github.com/github/codeql-cli-binaries/blob/main/LICENSE.md).

**Tool.** Opengrep 2.2.0, LGPL-2.1. Need: a free code analysis across files that runs offline. Exit: the rules are plain Semgrep YAML and run on Semgrep CE without the cross-file part; the pinned binary keeps working if the project stops.
