# Fork-PR workflow approval: options for the user (T-50)

**Note (2026-12-13T21:01:37Z): the repository is public again.** The repository was made private at 2026-12-13T14:06Z (`gh api repos/tipyaf/factory` reported `visibility: private`; `updated_at` 2026-12-13T14:06:00Z) and the fork-PR approval setting did not apply to a private repository (`GET repos/tipyaf/factory/actions/permissions/fork-pr-contributor-approval` returned 422 "Fork PR approval is not allowed for private repositories."); the user made it public again at 2026-12-13T21:01:37Z (`visibility: public`, `updated_at` 2026-12-13T21:01:37Z), so this analysis is relevant again. The §1 table records the settings as observed at 13:29Z on 2026-12-13, while the repository was still public — the figures are kept as observed, not rewritten.

- Date: 2026-12-13. **As of** `807069e` (`origin/main`, 2026-12-13 13:16 UTC); the repository settings in §1 were read live from the GitHub API (read-only) on 2026-12-13 — they are not pinned to that commit — and the GitHub docs pages were fetched the same day. All dates and times in this file are UTC.
- Sources: read-only `gh api` reads of `tipyaf/factory` (raw output in Appendix A); the three GitHub docs pages cited in §6; [.github/workflows/ci.yml](../../.github/workflows/ci.yml) (the repository's only workflow); [ADR-0031](../decisions/ADR-0031-repo-rights-machine-account.md) (machine-account rights).
- Method: **analysis only** — every `gh api` call was a GET; no repository setting was changed, no `fx` command was run. §5 recommends; the decision and any setting change are the user's.

The open question (task T-50): which GitHub Actions approval policy should apply to workflow runs triggered by pull requests opened from forks of `tipyaf/factory`. This file states the current setting, the options GitHub documents for a public repository, the risk of each, and one recommendation. The user decides.

## 1. Current state of the repository (read-only, 2026-12-13 13:29Z, while the repository was still public)

| Read | Command | Result |
|---|---|---|
| Fork-PR approval policy | `gh api repos/tipyaf/factory/actions/permissions/fork-pr-contributor-approval` | `{"approval_policy":"first_time_contributors"}` — approval required only from users who have never had a commit or pull request merged into the repository |
| Actions permissions | `gh api repos/tipyaf/factory/actions/permissions` | `{"enabled":true,"allowed_actions":"all","sha_pinning_required":false}` — Actions enabled; any action or reusable workflow may run; SHA pinning not required at the repository level |
| Repository | `gh api repos/tipyaf/factory` | `visibility: public`, license MIT, `allow_forking: true`, `forks_count: 0`, `default_branch: main`, created 2026-12-07T11:39:23Z |
| Branch protection | `gh api repos/tipyaf/factory/branches/main/protection` | 404 — "Branch not protected": `main` has no protection rules |

Notes on the reads:

- `first_time_contributors` is the value GitHub documents as the default: "By default, all first-time contributors require approval to run workflows" (§2, source 2). It matches the repository's current state; the reads do not show whether anyone chose it or it was never touched.
- The only workflow is [ci.yml](../../.github/workflows/ci.yml): it triggers on `pull_request` (every PR, fork PRs included) and on `push` to `main` (:7-10); it sets `permissions: contents: read` (:12-13); it runs on `ubuntu-latest`, a GitHub-hosted runner (:22); its three actions are pinned to full commit SHAs (:25, :29, :31); the job has a 20-minute timeout (:23). The repository has no `pull_request_target` workflow, so the documented always-run exception for that event (§2) does not apply to any workflow here.
- The only open PR (#77) is opened by `tipyaf`, the repository owner, from a same-repository branch — not a fork (`gh pr list --state open`, Appendix A).

## 2. What GitHub documents for a public repository

Setting: repository **Settings → Actions → General → "Approval for running fork pull request workflows from contributors"** (source 2). The page offers exactly three choices (names quoted from source 2; the machine-readable API values from source 3):

1. **"Require approval for first-time contributors who are new to GitHub"** — API value `first_time_contributors_new_to_github`. "Only users who are both new on GitHub and who have never had a commit or pull request merged into this repository will require approval to run workflows."
2. **"Require approval for first-time contributors"** — API value `first_time_contributors` ← the repository's current value. "Only users who have never had a commit or pull request merged into this repository will require approval to run workflows."
3. **"Require approval for all external contributors"** — API value `all_external_contributors`. "All users that are not a member or owner of this repository and not a member of the organization will require approval to run workflows."

Mechanics documented on the same pages:

- Both parties are checked: "Both the pull request author and the actor of the pull request event triggering the workflow will be checked to determine if approval is required. If approval is required, a user with write access to the repository must approve the pull request workflow to be run." (source 2)
- Approval procedure (source 1): on the PR, open **Files changed**, inspect the diff — "You should be especially alert to any proposed changes in the `.github/workflows/` directory that affect workflow files" — then click **Awaiting approval** and, in the Merge status panel, **Approve workflows to run**.
- "Workflow runs that have been awaiting approval for more than 30 days expire and are marked as failed." (source 1)
- `pull_request_target` exception: "Since the base branch is considered trusted, workflows triggered by these events will always run, regardless of approval settings." (source 2) Not applicable here: ci.yml is the only workflow and uses `pull_request` (§1).
- Secrets: "workflows from forks do not have access to sensitive data such as secrets" (source 2).
- "Modifying this setting overrides the configuration set at the organization or enterprise level." (source 2) — the repository-level value read in §1 is the effective policy for `tipyaf/factory`.

What is **not** offered for a public repository (so the user does not look for it): the checkbox set "Run workflows from fork pull requests / Send write tokens to workflows from pull requests / Send secrets to workflows from pull requests / Require approval for fork pull request workflows" belongs to the private-repository fork policy (source 2, "Enabling workflows for forks of private repositories"; its REST analogue `fork-pr-workflows-private-repos` is documented as the settings "for a private repository", source 3) — `tipyaf/factory` is public, so those toggles do not exist for it. There is also no documented "always run" or "never run fork workflows" option for a public repository: the closest to "never" is choice 3 plus never approving (§3).

## 3. The three options, option by option

| Option (source 2 names) | What it does | Risk if chosen | Friction | Suits |
|---|---|---|---|---|
| 1. Require approval for first-time contributors who are new to GitHub (`first_time_contributors_new_to_github`) | Approval only from users who are both new to GitHub and have never had a commit or PR merged here. The docs do not define the "new to GitHub" threshold. | Loosest of the three: any user with an existing GitHub account runs fork-PR workflows without approval. On `tipyaf/factory` today (§4: no external contribution ever merged) this means every external fork PR runs automatically. | None — workflows run without review. | High-volume community repositories that accept unreviewed compute use from account-holders as the norm. |
| 2. Require approval for first-time contributors (`first_time_contributors`) — current | Approval only from users who have never had a commit or PR merged here. | GitHub's own warning (source 2): "a user that has had any commit or pull request merged into the repository will not require approval. A malicious user could meet this requirement by getting a simple typo or other innocuous change accepted by a maintainer, either as part of a pull request they have authored or as part of another user's pull request." The exemption is earned by one merged change, however small. | One approval per PR from a never-merged author; zero for anyone ever merged. | Repositories with an established trusted-contributor base whose merges are vetted. |
| 3. Require approval for all external contributors (`all_external_contributors`) | Approval from every user who is not a member or owner of the repository and not a member of the organization — on every PR, even from repeat contributors who have had PRs merged. | No documented execution risk: nothing from a fork runs until a write-access maintainer has inspected the diff (source 1 procedure). Residual: an unapproved run simply waits, and after 30 days is "marked as failed" (source 1) — a stale approval queue shows red checks. | One approval click per external PR, including for trusted repeat contributors. | Repositories where external fork PRs are rare or unwelcome and every diff should be human-reviewed before any code executes. |

## 4. What is actually at stake on tipyaf/factory

- **Secrets are not the exposure.** Fork workflows get no secrets on a public repository (source 2), and ci.yml itself restricts its token to `contents: read` ([ci.yml:12-13](../../.github/workflows/ci.yml)). The runner is GitHub-hosted (`ubuntu-latest`, :22), so the docs' self-hosted-runner warning (source 2) does not apply: there is no standing infrastructure for fork code to reach.
- **What remains is execution and compute.** A fork PR can propose changes to the workflow files themselves — source 2 opens with exactly that scenario: "Anyone can fork a public repository, and then submit a pull request that proposes changes to the repository's GitHub Actions workflows" — and with `allowed_actions: all` and `sha_pinning_required: false` (§1) such a workflow could reference any third-party action. The approval gate is what puts a human in front of that diff before it runs (source 1: inspect `.github/workflows/` changes especially). The adjacent hardening levers — `allowed_actions: selected` and/or `sha_pinning_required: true` (source 3, repository permissions endpoint) — are a separate decision and are flagged here only.
- **Trust model: who is actually affected.** The policy gates only users outside the repository's membership and ownership. The factory's own PRs are opened by `tipyaf`, the owner, from same-repository branches (PR #77, §1) — under all three options the owner is never gated, so **the factory's automation is unaffected by whichever option is chosen**. External forks are the only untrusted path, and there are none yet: `forks_count: 0` (§1). Consequence: today every possible external fork-PR author is a first-time contributor, so the current option 2 already gates every external fork PR; options 2 and 3 differ only once the repository starts merging external contributions — at which point option 2's earned exemption (§3) is the gap.
- **Interaction with the merge path.** Approval gates *execution*, not merging: a PR can be merged whether or not its workflows run, and `gh pr merge --admin` — the path T-50 notes for docs PRs — additionally bypasses protection rules. `main` has no protection today (§1), so `--admin` is not needed now; but if required checks were ever added, an unapproved fork PR would have no checks to satisfy, and an `--admin` merge could land code that never ran CI. The approval policy is the only gate that keeps unreviewed fork code from executing at all. (The machine account itself never merges with admin rights: [ADR-0031:8](../decisions/ADR-0031-repo-rights-machine-account.md) — merge "through the repository's protection rules", "Never a direct push", "no admin rights" — so the `--admin` path is a human/orchestrator action.)

## 5. Recommendation (the user decides)

**Active — the repository is public again since 2026-12-13T21:01:37Z (a user decision), so this recommendation applies again and is the user's active option.** While the repository was private (2026-12-13T14:06Z→21:01:37Z) the fork-PR approval setting did not apply (note at the top of this file) and no decision was needed.

**Recommendation: option 3 — "Require approval for all external contributors" (`all_external_contributors`).** Grounds, all from §1–§4:

1. Zero practical friction today: `forks_count: 0`, no external contributor has ever had a change merged, and the factory's own PRs are owner-authored and never gated under any option.
2. It closes the gap GitHub documents for options 1–2 — the earned exemption ("a simple typo or other innocuous change", source 2) — which is the only documented way untrusted code starts running without review on a public repository.
3. The residual risk after approval is small: GitHub-hosted runner, read-only token, 20-minute timeout and concurrency cancellation in ci.yml (§1).

If the user prefers the status quo: option 2 (the current, GitHub-default value) is defensible while `forks_count` stays 0 and no external contribution is ever merged — it already gates every external fork PR today (§4). The revisit trigger is concrete: the first external PR the repository merges, or the first fork appearing.

No change was made by this analysis. The decision — and the setting change itself, in the UI (source 2 procedure) or via the REST API (`PUT` on `.../actions/permissions/fork-pr-contributor-approval`, source 3) — is the user's.

## 6. Sources

1. [Approving workflow runs from forks](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-workflow-runs/approving-workflow-runs-from-public-forks) — fetched 2026-12-13.
2. [Managing GitHub Actions settings for a repository](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository) — section "Controlling changes from forks to workflows in public repositories"; fetched 2026-12-13.
3. [REST API endpoints for GitHub Actions permissions](https://docs.github.com/en/rest/actions/permissions) — endpoints `fork-pr-contributor-approval` (repository and organization) and repository `actions/permissions`; fetched 2026-12-13.

## Appendix A — raw reads (2026-12-13, all read-only)

```text
$ gh api repos/tipyaf/factory/actions/permissions
{"enabled":true,"allowed_actions":"all","sha_pinning_required":false}

$ gh api repos/tipyaf/factory/actions/permissions/fork-pr-contributor-approval
{"approval_policy":"first_time_contributors"}

$ gh api repos/tipyaf/factory --jq '{visibility: .visibility, private: .private, fork: .fork, default_branch: .default_branch, permissions: .permissions, allow_forking: .allow_forking, archived: .archived, open_issues: .open_issues_count}'
{"allow_forking":true,"archived":false,"default_branch":"main","fork":false,"open_issues":2,"permissions":{"admin":true,"maintain":true,"pull":true,"push":true,"triage":true},"private":false,"visibility":"public"}

$ gh api repos/tipyaf/factory --jq '{forks_count, stargazers_count, subscribers_count, open_issues_count, created_at}'
{"created_at":"2026-12-07T11:39:23Z","forks_count":0,"open_issues_count":1,"stargazers_count":0,"subscribers_count":0}

$ gh api repos/tipyaf/factory --jq '.license'
{"key":"mit","name":"MIT License","spdx_id":"MIT"}

$ gh api repos/tipyaf/factory/branches/main/protection
{"message":"Branch not protected","documentation_url":"https://docs.github.com/rest/branches/branch-protection#get-branch-protection","status":"404"}

$ gh pr list --repo tipyaf/factory --state open --json number,author,headRefName,title
[{"author":{"login":"tipyaf"},"headRefName":"local/req-024-specs","number":77,"title":"docs(specs): REQ-024, lot 2.4's tests debt — ..."}]
```