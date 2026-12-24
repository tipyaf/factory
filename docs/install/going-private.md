# Make the repository private

This page is for the user. The switch is a change of a repository setting: no agent and no session does it (REQ-062).

## What stops on the day of the switch

- **CodeQL.** Code scanning is not available on a private repository of a personal account. `fx check sast` (Opengrep with our own rules, [fx-commands.md](../kernel/fx-commands.md)) takes its place for the defects the rules describe, not for the others.
- **Secret scanning and push protection.** The secret checks of the box and the git hooks stay. Commit messages and pull request comments then have no scan.
- **The rules on `main`** on the Free plan. `factory-tools/merge.mjs` on the Mac is then the gate.
- **Free hosted CI.** Once private, hosted CI runs on `main` only. Estimate: about 50 runs a week of 6 minutes, about 8 USD a month, inside the 12 USD included in Free. Compare with the first bill. With no payment method, jobs are blocked once the included amount is used.

## Checklist

The order matters.

1. The box has the recipe of REQ-062, and its token has "Commit statuses: Read and write" and "Contents: Read-only" ([factory-box.md](factory-box.md), "CI in the box"). `factory-box/gate` was posted on at least three pull requests.
2. `fx check sast` is green on `main`, in the box and on the Mac.
3. The local merge script requires `factory-box/gate` and the macOS proof, and no longer the CodeQL and hosted checks. Until it is changed it refuses every merge, which is the safe side.
4. The hosted workflows run on `main` only (a change under `.github/`).
5. You make the switch in the repository settings.
6. After it: one test commit gets `factory-box/gate`; a pull request with a planted finding is refused; the Dependabot settings are still on; `SECURITY.md` no longer points to private vulnerability reporting, which is for public repositories.
7. What was public stays copied elsewhere. Forks stay public and are detached, clones and archives remain, and a secret that was ever public is still leaked. Stars and watchers are erased. The one-line install, which downloads from public releases, cannot work.

## Where each check then runs

| Check | Box, each pushed commit | Mac, before a merge | Hosted, on `main` only |
|---|---|---|---|
| Lint, types, unit and integration tests, mutation dry run, canaries of the gates | yes | yes (`fx request check`) | yes |
| macOS sandbox tests | no | yes | no |
| `fx check sast` | yes | yes | no |
| `check secrets`, `check supply-chain`, `check audit`, gitleaks | yes | gitleaks and secrets, in the git hooks | yes |
| zizmor | no: the box refuses a commit that changes `.github/` | by hand, when `.github/` changes | yes |
| CodeQL | no | no | stops |

## What is not guarded against

- Defects the rules do not describe (path traversal, injection, SSRF, unchecked input, long flows): the independent security review of each pull request.
- Code written to escape the rules on purpose: the same review.
- A change to the rules, the pin, the baseline or `box/checks.yaml` in a pull request: human review.
- A secret in a commit message or a pull request comment: fewer people can read it, and the leak procedure applies.
- A push to `main` that skips every check: the Free plan has no rule of GitHub against it.
- A new advisory published after a merge: Dependabot alerts.
