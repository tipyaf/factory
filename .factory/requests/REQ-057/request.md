---
format: 1
id: REQ-057
type: improvement
title: Security foundations, secret scan, supply-chain checks, SEC items in W3 specs
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Lot 3.0 of [ADR-0068](../../../docs/decisions/ADR-0068-security-baseline.md), before any database code, cut to what `main` lacks (facts read at `ac2d9d54`). Item ids are those of the [security checklist](../../../docs/analyses/security-checklist-w3-w5.md).

Exposed today: the owner of the factory, whose GitHub and engine tokens can reach a commit, a public pull request or the model provider with nothing to stop them, and everyone who installs or builds this public repository, who can receive a compromised dependency or action. From W3 on, the database adds credentials to that list.

**Already in place, not rebuilt**
- SEC-002: `.gitignore` lines 10-31 ignore the `.env` files. No Dockerfile exists.
- SEC-009, part: the CI job `secrets` runs gitleaks, pinned by checksum, over the full history (`.github/workflows/ci.yml` lines 29-69). SEC-010: that scan covers the history (`docs/kernel/secret-guard.md` line 3).
- SEC-008, part: `.githooks/pre-commit` and `pre-push` run gitleaks; `pnpm install` sets `core.hooksPath` (`package.json`, `prepare`).
- SEC-110, part: every install is `--frozen-lockfile`. SEC-112: `.github/dependabot.yml`. SEC-114, part: every `uses:` is pinned by commit SHA. SEC-118: `SECURITY.md`.
- SEC-117: set on the repository (rules on `main`, secret scanning with push protection, Dependabot security updates, CodeQL default setup, private vulnerability reporting), read through the GitHub API on 2026-12-23.

**Missing**
- SEC-001, SEC-011, SEC-012, SEC-013: nothing reads the state records, the pull request text or the prompts. gitleaks sees none of the last two.
- SEC-097: `pnpm-workspace.yaml` has no build script list. SEC-113: no `minimumReleaseAge`. SEC-111: no dependency audit. SEC-099: a new dependency is not flagged.
- SEC-110 and SEC-114, rest: nothing refuses a version range or an unpinned `uses:`; no workflow linter. `scripts/check-toolchain-pins.ts` covers `typescript` and the engine only.
- SEC-135: `.factory/state/raw/` is created with the default mode and never pruned (`packages/kernel/src/engine/claude-code-run.ts`).
- SEC-014: no `docs/security/`. SEC-151: the reviewer playbook has no security section.
- SEC-150: nothing refuses a W3 to W5 request that cites no security item.

## Scope
- `fx check secrets` scans a given input (the staged changes, a story's diff, the tracked tree, a text) with high-confidence patterns and exact matches of known secret values. A finding names the pattern or the variable, never the value; its `scrypt` fingerprint, for the allow file, is shown by `--json` only and goes in no record. Accepted false positives live in `.factory/security/secret-scan-allow.yaml` with a reason and an expiry date. No `fx gate override` accepts a finding.
- The kernel runs that scan on the state records before it commits them, on the pull request title and body before `fx request pr` posts them, and on the prompt and playbook before an agent run. A secret in a prompt is masked and recorded as a security finding.
- Supply chain: a check that refuses a version range, an unpinned `uses:`, or a `pnpm-workspace.yaml` without a `minimumReleaseAge` of at least 4320 minutes and an explicit build script list; a dependency audit that fails on a high or critical advisory, with exceptions of at most 30 days; a flag for every dependency the lockfile diff adds, shown in the pull request body.
- The specs gate refuses a request of a W3 to W5 lot that cites no item of the project's checklist outside the process items (section 9, SEC-150 to SEC-152) and gives no written reason, or cites an item the checklist does not have; it warns above five stories. The security section of the reviewer playbook makes the reviewer check the items a story cites.
- The raw output folder in mode `0700`, pruned after 30 days.

## Out of scope
- The configuration loader, the `Secret` type, `.env.example` and the default secret files (SEC-003 to SEC-007): they move to the first lot that brings a secret (orchestrator ruling R-A1-4).
- Any database code.
- Changing a repository setting.
- The other SEC items of the checklist, SEC-089 (done by REQ-026) included.
- A new secret scanner: gitleaks stays the second, independent one.
- The inbox entry and the audit event of SEC-012, and the database part of SEC-011: they come with the W3 lots that build them. Here a secret in a prompt is masked and recorded as an alert step.

## Stories
- S-1 — fx check secrets scans what leaves the machine
- S-2 — Supply-chain checks refuse what the baseline forbids
- S-3 — A W3 to W5 request names a security item and the reviewer checks it
- S-4 — Raw engine outputs are private and pruned after 30 days

## Notes
**Design step skipped**: this request changes no screen.

**Four stories, no more**: (1) `fx check secrets` scans what leaves the machine; (2) supply-chain checks refuse what the baseline forbids; (3) a W3 to W5 request names a security item and the reviewer checks it; (4) raw engine outputs are private and pruned after 30 days. What does not fit goes in a note, not in a fifth story.

**Committed by hand, outside the stories.** A story may only write under `packages/kernel`, and these results belong to this request. They are committed by hand on the request's build branch after the last landing and before `fx request check`, and reviewed in its pull request. `.factory/profiles/node-ts.yaml` and `.factory/rules/SEC-001.md`: the profile rule `SEC-001`, so the build gate scans a story's diff (SEC-001). `.githooks/pre-commit` and `scripts/secret-guard-canaries.sh`: the scan next to gitleaks (SEC-008). `pnpm-workspace.yaml`: `minimumReleaseAge: 4320` and the build script list (SEC-113, SEC-097). `.factory/project.yaml`: the path of the security checklist. `docs/security/secrets-runbook.md` and `docs/security/incidents/TEMPLATE.md` (SEC-014). `docs/kernel/secret-guard.md`, `docs/kernel/fx-commands.md` and `docs/bootstrap/02-spec-format.md`: the new commands, files and fields.

**Changes under `.github/`.** `fx request pr` and the box CI refuse a branch that changes `.github/` (`packages/kernel/src/check/box-ci.ts`, `workflowProblems`). No story predicts such a file. The stories deliver commands with tests; the workflow steps are committed by hand on the pull request branch after it is opened:
1. job `secrets`: `fx check secrets` over the tree (SEC-009);
2. job `suite`: the supply-chain check and the dependency audit (SEC-110, SEC-111, SEC-114);
3. a workflow linter, pinned by version and checksum as gitleaks is (SEC-114).

**Known values.** Without the loader, the exact-match values are those of a fixed list of environment variables that hold a secret on this machine today (GitHub and engine tokens or keys). The lot that brings the loader adds its secrets to the same list.

**Which request a lot holds** comes from `.factory/plan.yaml`; which ids exist comes from the checklist file the project names. A request is checked when the plan or its front matter puts it in W3 to W5. The check fails closed: a `wave` that is not W0 to W6 is refused, and so is a missing plan file when the project names a checklist or the request is of W3 to W5. SEC-150 to SEC-152 are process items: citing only them does not pass the gate. A request that touches no other security area says why, in one written line of its Notes.

**Files shared with REQ-056** (being built), under `packages/kernel/src`: `loop/land.ts`, `loop/amend.ts`, `cli/commands/gate.ts`, `cli/commands/spec-check.ts`. The build of this request starts after REQ-056 is merged.

**Items this request cites**: SEC-001, SEC-008, SEC-009, SEC-011, SEC-012, SEC-013, SEC-014, SEC-097, SEC-099, SEC-110, SEC-111, SEC-113, SEC-114, SEC-135, SEC-150, SEC-151. SEC-150 is a review item of this specs review.

**Threat model.** These layers guard against mistakes, by a person or an agent:
- a secret of a known format, or the value of a known local variable, in the staged changes, a tracked file, a state record, a pull request title or body, or a prompt;
- a version range, an unpinned action, a high or critical advisory, a release younger than three days when the lockfile is resolved, a dependency added without being shown;
- a W3 to W5 request that names no security item and gives no reason.

They do not guard against these; the layer that covers each one is named:
- an encoded (beyond what gitleaks decodes), split or unknown-format secret: no layer, the leak procedure applies;
- what an agent reads during its run and sends to the model: the OS sandbox (SEC-089);
- a commit made with `--no-verify`, or a push made without `fx`: the CI scan and GitHub push protection;
- commit messages and pull request comments: GitHub secret scanning, after they are posted;
- a change to the allow files or to the checks themselves: human review of the pull request and the rules on `main`;
- a frozen install: `minimumReleaseAge` acts only when the lockfile is resolved, never under `--frozen-lockfile` (https://github.com/pnpm/pnpm/issues/10438);
- a malicious release older than three days with no advisory: review of the flagged dependency only;
- a written reason that is false: the specs review;
- an item that `request.md` cites and no story cites: the reviewer does not see it; the specs review and human review of the pull request;
- settings in an `.npmrc` outside the repository: none;
- a build started with `fx story start` while the request's own specs gate fails: the scheduler requires that gate, the command does not;
- a lockfile entry changed under the same name and version, or a dependency added by a pull request that `fx request pr` did not open (Dependabot, by hand): human review;
- a secret in a file name: not scanned, and printed as a path;
- guessing a weak password from the fingerprint of an entry in the allow file: slow, not impossible; an entry is for a fake value only, and the runbook says to rotate a real one.

**Corrected after the review of the pull request** (#204, 2026-12-23), by hand, test first, then in the specs by one amendment: the fingerprint, the patterns of private keys and database URLs, the install settings, the pnpm hook files and the other manifests. A second review the same day gave the allow-lists of settings, the hook in a folder and the quoted default. Three corrections are in files that no story predicts: `src/story/green.ts` (each file name is quoted in the command of a profile rule), `src/loop/request-check.ts` (a changed file name outside ASCII reaches the rules as it is) and `src/spec/read.ts` (an alias without its anchor is `YAML_INVALID`).

**Prior art** (searched 2026-12-23):
- Scanning a text before it leaves: gitleaks reads standard input (https://github.com/gitleaks/gitleaks); ggshield scans prompts of coding tools (https://docs.gitguardian.com/ggshield-docs/integrations/ai-coding-tools/secret-scanning-for-ai-coding-tools); LiteLLM masks secrets in prompts (https://docs.litellm.ai/docs/proxy/guardrails/secret_detection). GitHub scans pull request text only after it is posted (https://docs.github.com/en/code-security/concepts/secret-security/about-secret-scanning).
- Known limits: push protection covers a subset of patterns (https://docs.github.com/en/code-security/reference/secret-security/secret-scanning-scope); splitting or spacing a value defeats pattern detection (https://arxiv.org/pdf/2605.10614, read as a search summary only).
- Release age and build scripts: `minimumReleaseAge` in minutes since pnpm 10.16 and `onlyBuiltDependencies` (https://pnpm.io/10.x/settings); pnpm 11 renames the second to `allowBuilds`.
- Audit: pnpm 10.32.1 calls the legacy npm endpoints, reported failing (https://github.com/pnpm/pnpm/issues/11265). So the check fails closed on a registry error and passes no `--ignore` option.
- Workflow linter: zizmor finds unpinned `uses:`, wide permissions, kept credentials and `pull_request_target`, which actionlint does not (https://docs.zizmor.sh/audits/).

**Tools.** No new tool scans for secrets: in-house patterns, gitleaks 8.30.1 as the second opinion. gitleaks receives security patches only; its successor Betterleaks is the exit plan. One new tool, in CI only:
- zizmor, as a pinned binary with a SHA-256 committed in the workflow (upstream publishes no checksum file). Need: SEC-114. Maintenance: active, MIT. Exit: remove one CI step.
