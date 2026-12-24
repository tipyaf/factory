---
format: 1
id: REQ-065
type: feature
title: No e-mail address leaks through a commit or the text of a change
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
UN-35, decided by the user on 2026-12-23. The leak guard finds passwords, keys and tokens ([secret-guard.md](../../../docs/kernel/secret-guard.md)); nothing looks for e-mail addresses. A fresh clone fell back to the global git configuration, and a private address went into the commits of a request. One of them is on `main`. Row F-4 of `docs/bootstrap/reviews/W2-debt.md` describes the identity half: `fx` commits with the identity of the clone and nothing checks it, so the fault is seen only when GitHub refuses the push, after the records cite the commits.

Exposed: the user, whose private address is published by a push, and stays in the history.

Done before the user makes the repository private.

## Scope
- **Identity.** A commit that `main` does not have is refused when the address of its author or committer is not an accepted address, or cannot be read. The message gives the command that corrects the configuration of the clone.
- **Content.** An e-mail address outside the accepted list is refused in an added line, a commit message and the name of an author or committer.
- **Where.** The git hooks (pre-commit and pre-push), CI on the pull request, the box inside its `secrets` check, and `fx` before it commits.
- **New only.** The lines that a change adds and the commits that `main` does not have. A branch that holds an old commit of `main` is not refused for it.
- **Never written.** No refused address is written in a rule, a test, a fixture, a record, a pull request or a log. A refusal names the commit, the file and the line, and shows `***@***`.

### The accepted addresses
One rule for identities and for content. The list is made of constants in one module, with no file of exceptions: in the box, the kernel of `main` runs, so a change of the list comes from `main`.

| Accepted | Why |
|---|---|
| the domain `users.noreply.github.com` | the no-reply address of an account or of a bot |
| `noreply@github.com` | committer of a merge made on GitHub |
| `noreply@anthropic.com` | the co-author line of each agent commit (684 commit messages on 2026-12-24) |
| `support@github.com` | the sign-off line that Dependabot writes in its commit messages |
| `git@github.com` | the user part of a repository address |
| the domains `example.com`, `example.org`, `example.net` and their subdomains; the endings `.example`, `.test`, `.invalid`, `.localhost`; the domain `localhost` | reserved names that reach no mailbox, used by test identities |
| a domain that ends with `.service` | the name of a systemd unit |

A text is an address when it matches `[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}`, except when its domain starts with two numbers and dots (`\d+\.\d+\.`), which is a package version. Measured on `601d1248` (2,333 tracked files): 48 texts on reserved domains and 29 others in 10 files, none of them a person. They are package versions, user parts of URLs and one unit name. The user parts before `registry.npmjs.org` and `api.anthropic.com` stay refused: the lines that hold them today are never judged again, a change that adds such a line is refused.

### Built by hand
In the same pull request, after the stories:

- `.githooks/pre-commit` runs `fx check emails --staged`; `.githooks/pre-push` runs `fx check emails --commits <local sha> --without-remote <remote>`, with `--without origin/main` when that name exists. A hook that cannot run the check refuses.
- `.github/workflows/ci.yml`: on a pull request, `fx check emails --commits <head sha of the pull request> --without origin/main`, the sha passed through `env`. Not the test merge commit of GitHub.
- `scripts/secret-guard-canaries.sh`: a refused identity, a refused staged address, a refused push of a commit made with `--no-verify`, and an output without the address. The addresses are built when the script runs.
- `.factory/project.yaml`: `project.commit_addresses: no-reply`.
- `docs/kernel/secret-guard.md`, `docs/kernel/fx-commands.md`, `docs/kernel/configuration.md`, the table of `docs/install/going-private.md`, and row F-4 of `docs/bootstrap/reviews/W2-debt.md` marked fixed.

## Out of scope
- The history already on `main` (FIX-12).
- A merge commit made on GitHub: its author is the web address of the account. That is a setting of the user (Settings, Emails, "Keep my email addresses private" and "Block command line pushes that expose my email"). The second one covers the address of an account on a push; it reads no content, so it is a second layer and not this control.
- Tag messages, branch names, file names, pull request titles and comments.
- An address written another way: letters outside ASCII, `%40`, "a at b dot com", an encoded or compressed text.
- A clone without the hooks, before its push: CI and the box see the commit afterwards.
- CI on pull requests stops once the repository is private: the box remains, and `factory-box/secrets` is not a required status today.
- A pull request that changes the rule itself: hosted CI runs the code of the branch; the box runs the code of `main`.
- An identity set for one story worktree only: `fx` reads the identity of the main checkout. The hooks and CI read the commit itself.

## Stories
- S-1 — `fx check emails` refuses a private address in an identity, a message or an added line
- S-2 — The box scans the new commits, and `fx` refuses to commit with a refused identity

## Notes
**Fails closed.** A git command that fails, an unknown revision, an object that is missing or too large: the answer is a refusal, never a pass.

**A false positive** is settled by a change of the constants through a pull request to `main`. Until it is merged, the box refuses the commit that holds the text.

**No new status and no new box check:** the scan joins the `secrets` check, so `checks.yaml`, the install recipe and the time limit of the box unit do not change, and the box needs no reinstall.

**Why two stories and not three.** S-2 holds two subjects, the box and the identity of `fx`. Each is a small use of S-1. A third story would add one build and one set of specs gates, about 4 USD: a forecast of about 18 USD under a cap of 20, with no room for one retry. It is split only by an amendment, if the gates find S-2 too large.

**Forecast** (from `runs.jsonl`: a story of REQ-062 or REQ-064 cost 3 to 6 USD; the specs gates of REQ-064 cost 4.04 USD for two stories): specs gates 4, S-1 5, S-2 5, about **14 USD**. Cap of the request: **20 USD**.

**Items this request cites**: SEC-008 (the pre-commit hook), SEC-009 (the scan in CI).

**Order.** The paid part starts after the merge of the pull request of REQ-064.
