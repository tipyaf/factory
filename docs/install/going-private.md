# Make the repository private

This page is for the user. The switch is a change of a repository setting: no agent and no session does it (REQ-062).

## What stops on the day of the switch

- **CodeQL.** Code scanning is not available on a private repository of a personal account. `fx check sast` (Opengrep with our own rules, [fx-commands.md](../kernel/fx-commands.md)) takes its place for the defects the rules describe, not for the others.
- **Secret scanning and push protection.** The secret checks of the box and the git hooks stay. Commit messages and pull request comments then have no secret scan (`fx check emails` reads commit messages for e-mail addresses only).
- **The rules on `main` and on the tags** on the Free plan: the rulesets "Protect main" and "Protect tags" are no longer enforced. `scripts/merge.ts`, run on the Mac, is then the gate.
- **Free hosted CI.** Once private, hosted CI runs on `main` only (step 3). One run bills about 12 minutes, because each job is rounded up (mean of the last 10 green runs on 2026-12-24: 9.3 minutes for the checks, then one job, and 1.4 for the secret scan). The checks now run as five jobs and their required check, each rounded up, so a run bills more: measure it again before the switch. Estimate: at 50 runs a week, about 2,500 minutes or 15 USD a month, **more than** the 2,000 minutes (12 USD) included in Free; about twice that at the pace of W3. Compare with the first bill. With no payment method, jobs are blocked once the included amount is used: add one, or run the suite on `main` once a day.

## What guards `main` today

The ruleset "Protect main" (Settings, Rules, Rulesets; read on 2026-12-24) asks for a pull request, restricts updates (only the bypass may update `main`), refuses deletion and force push, and requires two hosted checks: `Secret scan (gitleaks)` and `Lint, typecheck, test`. Its only bypass is your admin role. So every merge into `main` goes through that bypass, which passes over every rule of the ruleset: what holds a merge until the checks are green is `scripts/merge.ts`, run on the Mac, which requires a review of the head, the same two checks and, for code, CodeQL, no open alert, `fx check sast` with 0 problems and the macOS proof.

## Checklist

The order matters: after each step, `main` still has a guard that works. Each step starts with who does it: **you**, a **pull request** (a session writes it; who merges it is in [ADR-0016](../decisions/ADR-0016-pr-and-full-suite-per-request.md), amendment of 2026-12-30), or a **session on your Mac** (work that needs this Mac).

0. **You.** The files that exist only on this Mac have a recent backup, made by your own means: check the date of the last one. No repository is asked for. From step 6 on, the script on this Mac is the only gate of `main`, and work that is not pushed exists only here.
1. **You.** The box has the recipe of REQ-062, and its token has "Commit statuses: Read and write" and "Contents: Read-only" ([factory-box.md](factory-box.md), "CI in the box"). `factory-box/gate` was posted on at least three pull requests.
2. **You, or a session you ask.** `fx check sast` is green on the code of `main`: `factory-box/sast` on a branch commit that holds it, and `node packages/kernel/src/cli/main.ts check sast` on the Mac.
3. **Pull request.** Hosted CI on `main` only: in `.github/workflows/ci.yml`, the jobs `secrets`, `lint`, `unit` and `integration` get `if: github.event_name != 'pull_request' || !github.event.repository.private`, and `suite`, which needs the last three and fails on a skipped one, gets `if: always() && (github.event_name != 'pull_request' || !github.event.repository.private)`; the test `packages/kernel/test/integration/toolchain/ci-required.test.ts`, which asks for `always()` alone, changes with it, and so does `packages/kernel/test/integration/toolchain/ci-scope.test.ts`, which asks that the job `secrets` have no `if`. While the repository is public nothing changes, so this pull request has its two required checks; from the switch on, these jobs are skipped on pull requests. Do not remove the `pull_request` trigger instead: that pull request would get neither required check. You merge it by the exception below.
4. **Session on your Mac.** `scripts/merge.ts` is changed by a pull request, after step 3. On every pull request it requires `factory-box/gate` (started with `box/host/box-ci.sh <sha>`; the box refuses a head behind `main`), and for code the macOS proof and, as today, `fx check sast` with 0 problems. While the repository is public it also keeps the two hosted checks, CodeQL and no open alert. Once private it requires none of those, and a hosted job shown as skipped is not a refusal. It reads the visibility itself, so nothing changes in it on the day. Proof: its tests, and a dry run that answers `READY` on a real pull request. The merge scripts are in this repository, with their tests (ruling R-A2-6 of [03-waves.md](../bootstrap/03-waves.md#w3--core)). `scripts/merge.ts` refuses its own code unless it is a clean commit of `main` that holds the scripts and the kernel `main` has now. So once that pull request is merged, first update the read clone (`git -C "$FACTORY_READ_CLONE" pull --ff-only`), or the script refuses every pull request; then run it from there, never from the checkout of the pull request it judges.
5. **You,** once step 4 has answered `READY`. In the ruleset "Protect main", under "Require status checks to pass", add `factory-box/gate` (source: any, since a personal token cannot be pinned), turn on "Require branches to be up to date before merging", and remove `Secret scan (gitleaks)` and `Lint, typecheck, test`. A skipped job counts as passed, so after the switch these two would guard nothing if the rules applied again (GitHub Pro). The script still requires them while the repository is public.
6. **You.** Make the switch in the repository settings. From here GitHub refuses nothing: merge with the script, or by the exception below.
7. **You, or a session you ask.** One test commit gets `factory-box/gate`; a pull request with a planted finding is refused, and its hosted jobs show as skipped; the next push to `main` runs hosted CI and passes; the Dependabot settings are still on.
8. **Pull request.** `SECURITY.md` no longer points to private vulnerability reporting, which is for public repositories.

What was public stays copied elsewhere. Forks stay public and are detached, clones and archives remain, and a secret that was ever public is still leaked. Stars and watchers are erased. The one-line install, which downloads from public releases, cannot work.

## The exception: what the box does not pass

The box refuses these commits before it runs any check: `factory-box/gate` is `failure`, its description ends in `needs the user`, whatever the reason for the change. The description names the first case met only.

| The box refuses a commit that | Description starts with |
|---|---|
| changes a file under `.github/` | `workflow files changed` |
| changes the `scripts` of a `package.json`, in any folder, or changes a `package.json` that is not a JSON object | `check scripts changed` |
| changes npm or pnpm configuration: any key of a `package.json` other than `dependencies`, `devDependencies`, `optionalDependencies` and `peerDependencies` (`pnpm.overrides`, `engines`, `packageManager`, `version`); a `package.json` added or removed; `.npmrc`, `pnpm-workspace.yaml`, `package.yaml`, `package.json5`, `.pnpmfile.*`, a file under a `patches/` folder or a patch file that `main` names; or any `.gitattributes` | `install config changed` |
| has a `pnpm-lock.yaml` that is not a plain file of at most 4 MiB or not one plain YAML document (an anchor, alias, tag, merge key, duplicate key or `---`), or that holds a `file:`, a `link:` that is not a plain relative path or climbs with `..` (except between two packages of the workspace), or a resolution other than one registry integrity (a git or tarball dependency) | `lockfile leaves the registry` |
| holds a link that leaves the tree, or a link named `node_modules` | `a link leaves the tree` |

The first three rows compare the commit with `main`; the last two read the whole commit.

A change of the SAST rules alone is not a case of the table: the box runs the commit's own `check sast`. A new pin of Opengrep is one (third row). `scripts/merge.ts` can refuse both ([below](#how-to-merge-a-case-of-the-table)).

Two other cases get no green gate:

- **A branch the box does not check** gets no status at all. It checks `fx/`, `claude/`, `fix/`, `docs/`, `ci/`, `chore/` and `box/` (`box/checks.yaml`, read from `main`), not `dependabot/` or `automation/`. Take the change over on a `fix/` branch ([factory-box.md](factory-box.md), "Dependabot"): it is then checked like any other, unless it is a case of the table (an override in `package.json` is one).
- **A change that needs a new exception** in `.gitleaks.toml`, `.factory/security/secret-scan-allow.yaml` or `.factory/security/audit-allow.yaml`: the box reads these from `main`. Merge the exception first, in its own pull request.

### How to merge a case of the table

From step 4 on, `scripts/merge.ts` refuses such a pull request, since it has no green gate. There is one way to merge it, at any step:

1. **A session that did not write the change** does a security review of the diff at the head commit of the branch, with `main` merged in. Run none of its code on the Mac before this review: a changed script or install setting would run there.
2. **On the Mac**, run these in a checkout of that commit. Each must pass.

   ```bash
   pnpm install --frozen-lockfile
   node scripts/gate-canaries.ts
   pnpm lint
   pnpm typecheck
   pnpm unused
   node packages/kernel/src/cli/main.ts check accepted --base origin/main
   pnpm test                     # toolchain pins, unit and all integration tests, the macOS sandbox tests included
   pnpm mutation --dry-run
   node packages/kernel/src/cli/main.ts check sast
   node packages/kernel/src/cli/main.ts check secrets
   node packages/kernel/src/cli/main.ts check emails --commits HEAD --without origin/main
   node packages/kernel/src/cli/main.ts check supply-chain
   node packages/kernel/src/cli/main.ts check audit
   gitleaks git --log-opts="-m origin/main..HEAD" --redact -c .gitleaks.toml .
   ```

   Read the output of gitleaks: it exits 0 when its own `git` call fails, so there must be no `ERR` line. If `.github/` changed, also run `zizmor --offline .`; if `.gitleaks.toml` or `.githooks/` changed, `scripts/secret-guard-canaries.sh`.
3. **Record it** in a comment on the pull request: the head commit, the result of the review and of the commands.
4. **You** merge it in GitHub's page with the admin bypass. While the repository is public, its hosted checks and CodeQL must be green too.

`fx request pr` does not open a pull request that changes `.github/` (a session pushes the branch and opens it with `gh`). Once private, these steps are the only checks of such a pull request before the merge (hosted CI runs after it, on `main`), so keep it to the change that needs them.

**The SAST rules and the pin of Opengrep.** A change of the SAST rules or of the pin of Opengrep that changes what is found carries its change of `.factory/security/sast-baseline.yaml`, so that the commit's own `check sast` (preflight, box, the exception procedure) is green. `scripts/merge.ts` scans with the rules and the pin of `main` and refuses it (`SAST_BASELINE_INVALID`, `SAST_BASELINE_STALE`, `SAST_BASELINE_COUNT` or `SAST_FINDING`). This is on purpose: no pull request passes the gate by changing its judge. A person then decides: a security review, every other condition of `scripts/merge.ts` met, that refusal the only one left, and the person's explicit yes before a merge outside the script. A change of the rules that changes nothing that is found passes as usual. For a new pin that decision does not apply: the pin is in a `package.json`, so the box refuses the commit (`install config changed`) before any check, and that refusal stays. A new pin goes by the exception procedure of `docs/install/going-private.md`, where the user merges. The baseline is the pull request's own, so an entry added there is seen by the review only.

## Where each check then runs

| Check | Box, each pushed commit | Mac, before a merge | Hosted, on `main` only |
|---|---|---|---|
| Lint, types, unit and integration tests, mutation dry run, canaries of the gates | yes | yes (`fx request check`) | yes |
| macOS sandbox tests | no | yes | no |
| `fx check sast` | yes | yes | no |
| `fx check emails` (the new commits, [secret-guard.md](../kernel/secret-guard.md#e-mail-addresses-fx-check-emails)) | yes, inside `factory-box/secrets` | yes, in the git hooks | stops: the CI step runs on pull requests only |
| `check secrets`, `check supply-chain`, `check audit`, gitleaks | yes | gitleaks and secrets, in the git hooks | yes |
| `scripts/secret-guard-canaries.sh` (the gitleaks rules and the git hooks) | no | by hand, when `.gitleaks.toml` or `.githooks/` changes | yes |
| zizmor | no: the box refuses a commit that changes `.github/` | by hand, when `.github/` changes | yes |
| CodeQL | no | no | stops |

## What is not guarded against

- Defects the rules do not describe (path traversal, injection, SSRF, unchecked input, long flows): the independent security review of each pull request.
- Code written to escape the rules on purpose: the same review.
- **A pull request that changes `check sast` judges itself.** Unlike the four kernel checks, which the box runs with the code of `main`, `fx check sast` is run from the commit: its code, its rules, its canaries, the pin and the baseline. `factory-box/sast` is then green with no sign of it. `scripts/merge.ts` scans again on the Mac, with the code, the rules, the canaries and the pin of `main`: only the baseline is then the pull request's.
- **An accepted line stays accepted when the value behind it changes.** The baseline knows the rule, the file and the text of a finding, not where its values come from: `execSync(command)`, accepted while `command` is a constant, stays accepted once a line above puts a parameter in it.
- What covers these two is the review. A pull request that touches `packages/kernel/src/check/sast*`, `packages/kernel/src/loop/sast.ts`, `packages/kernel/sast/` or `.factory/security/sast-baseline.yaml` gets a security review, which also checks that the reasons of the accepted lines near the change still hold.
- A change to `box/checks.yaml` or `box/versions.env`: neither acts before the merge (the box reads `checks.yaml` from `main`, and you run the recipe), and a person reviews it.
- A secret in a commit message or a pull request comment: fewer people can read it, and the leak procedure applies.
- A push to `main` that skips every check: the Free plan has no rule of GitHub against it.
- A new advisory published after a merge: Dependabot alerts.
