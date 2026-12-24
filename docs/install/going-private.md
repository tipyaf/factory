# Make the repository private

This page is for the user. The switch is a change of a repository setting: no agent and no session does it (REQ-062).

## What stops on the day of the switch

- **CodeQL.** Code scanning is not available on a private repository of a personal account. `fx check sast` (Opengrep with our own rules, [fx-commands.md](../kernel/fx-commands.md)) takes its place for the defects the rules describe, not for the others.
- **Secret scanning and push protection.** The secret checks of the box and the git hooks stay. Commit messages and pull request comments then have no scan.
- **The rules on `main` and on the tags** on the Free plan: the rulesets "Protect main" and "Protect tags" are no longer enforced. `factory-tools/merge.mjs` on the Mac is then the gate.
- **Free hosted CI.** Once private, hosted CI runs on `main` only (step 3). One run bills about 12 minutes, because each job is rounded up (mean of the last 10 green runs on 2026-12-24: 9.3 minutes for the suite, 1.4 for the secret scan). Estimate: at 50 runs a week, about 2,500 minutes or 15 USD a month, **more than** the 2,000 minutes (12 USD) included in Free; about twice that at the pace of W3. Compare with the first bill. With no payment method, jobs are blocked once the included amount is used: add one, or run the suite on `main` once a day.

## What guards `main` today

The ruleset "Protect main" (Settings, Rules, Rulesets; read on 2026-12-24) asks for a pull request, refuses deletion and force push, and requires two hosted checks: `Secret scan (gitleaks)` and `Lint, typecheck, test`. Its only bypass is your admin role. `factory-tools/merge.mjs` requires the same two checks and, for code, CodeQL, no open alert and the macOS proof.

## Checklist

The order matters: after each step, `main` still has a guard that works. Each step starts with who does it: **you**, a **pull request** (a session writes it, you decide the merge), or a **session on your Mac** (a local script that is not in this repository).

0. **You.** The files that exist only on this Mac have a recent backup, made by your own means: check the date of the last one. No repository is asked for. From step 6 on, the script on this Mac is the only gate of `main`, and work that is not pushed exists only here.
1. **You.** The box has the recipe of REQ-062, and its token has "Commit statuses: Read and write" and "Contents: Read-only" ([factory-box.md](factory-box.md), "CI in the box"). `factory-box/gate` was posted on at least three pull requests.
2. **You, or a session you ask.** `fx check sast` is green on the code of `main`: `factory-box/sast` on a branch commit that holds it, and `node packages/kernel/src/cli/main.ts check sast` on the Mac.
3. **Pull request.** Hosted CI on `main` only: in `.github/workflows/ci.yml`, the jobs `secrets` and `suite` get `if: github.event_name != 'pull_request' || !github.event.repository.private`. While the repository is public nothing changes, so this pull request has its two required checks; from the switch on, both jobs are skipped on pull requests. Do not remove the `pull_request` trigger instead: that pull request would get neither required check. You merge it by the exception below.
4. **Session on your Mac.** `factory-tools/merge.mjs` is changed, after step 3. On every pull request it requires `factory-box/gate` (started with `box/host/box-ci.sh <sha>`; the box refuses a head behind `main`), and for code the macOS proof. While the repository is public it also keeps the two hosted checks, CodeQL and no open alert. Once private it requires none of those, and a hosted job shown as skipped is not a refusal. It reads the visibility itself, so nothing changes in it on the day. Proof: its `--selftest`, and a dry run that answers `READY` on a real pull request. The merge scripts also move into this repository, with their tests, before the switch (ruling R-A2-6 of [03-waves.md](../bootstrap/03-waves.md#w3--core)): the orchestrator owns that pull request, which is not merged yet. Once it is merged, the change of this step is made in `scripts/merge.ts`, by a pull request.
5. **You,** once step 4 has answered `READY`. In the ruleset "Protect main", under "Require status checks to pass", add `factory-box/gate` (source: any) and remove `Secret scan (gitleaks)` and `Lint, typecheck, test`. A skipped job counts as passed, so after the switch these two would guard nothing if the rules applied again (GitHub Pro). The script still requires them while the repository is public.
6. **You.** Make the switch in the repository settings. From here GitHub refuses nothing: merge with the script, or by the exception below.
7. **You, or a session you ask.** One test commit gets `factory-box/gate`; a pull request with a planted finding is refused, and its two hosted jobs show as skipped; the next push to `main` runs hosted CI and passes; the Dependabot settings are still on.
8. **Pull request.** `SECURITY.md` no longer points to private vulnerability reporting, which is for public repositories.

What was public stays copied elsewhere. Forks stay public and are detached, clones and archives remain, and a secret that was ever public is still leaked. Stars and watchers are erased. The one-line install, which downloads from public releases, cannot work.

## The exception: what the box does not pass

- **A change under `.github/`** never gets a green `factory-box/gate`: the box answers "needs the user", and `fx request pr` does not open it (a session pushes the branch and opens the pull request with `gh`). You read the diff, run zizmor on it by hand, and merge it in GitHub's page yourself, with the admin bypass if the ruleset waits for the gate. While the repository is public, its hosted checks and CodeQL must be green. Once private, your reading and zizmor are its only checks, so keep such a pull request to `.github/`.
- **A branch the box does not check** (`dependabot/`, `automation/`): the change is taken over on a `fix/` branch, which is checked like any other ([factory-box.md](factory-box.md), "Dependabot").

## Where each check then runs

| Check | Box, each pushed commit | Mac, before a merge | Hosted, on `main` only |
|---|---|---|---|
| Lint, types, unit and integration tests, mutation dry run, canaries of the gates | yes | yes (`fx request check`) | yes |
| macOS sandbox tests | no | yes | no |
| `fx check sast` | yes | yes | no |
| `check secrets`, `check supply-chain`, `check audit`, gitleaks | yes | gitleaks and secrets, in the git hooks | yes |
| `scripts/secret-guard-canaries.sh` (the gitleaks rules and the git hooks) | no | by hand, when `.gitleaks.toml` or `.githooks/` changes | yes |
| zizmor | no: the box refuses a commit that changes `.github/` | by hand, when `.github/` changes | yes |
| CodeQL | no | no | stops |

## What is not guarded against

- Defects the rules do not describe (path traversal, injection, SSRF, unchecked input, long flows): the independent security review of each pull request.
- Code written to escape the rules on purpose: the same review.
- **A pull request that changes `check sast` judges itself.** Unlike the four kernel checks, which the box runs with the code of `main`, `fx check sast` is run from the commit: its code, its rules, its canaries, the pin and the baseline. `factory-box/sast` is then green with no sign of it.
- **An accepted line stays accepted when the value behind it changes.** The baseline knows the rule, the file and the text of a finding, not where its values come from: `execSync(command)`, accepted while `command` is a constant, stays accepted once a line above puts a parameter in it.
- What covers these two is the review. A pull request that touches `packages/kernel/src/check/sast*`, `packages/kernel/src/loop/sast.ts`, `packages/kernel/sast/` or `.factory/security/sast-baseline.yaml` gets a security review, which also checks that the reasons of the accepted lines near the change still hold.
- A change to `box/checks.yaml` or `box/versions.env`: neither acts before the merge (the box reads `checks.yaml` from `main`, and you run the recipe), and a person reviews it.
- A secret in a commit message or a pull request comment: fewer people can read it, and the leak procedure applies.
- A push to `main` that skips every check: the Free plan has no rule of GitHub against it.
- A new advisory published after a merge: Dependabot alerts.
