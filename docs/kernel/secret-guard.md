# Secret guard

The repository is public. No SSH key, password, token or other secret may reach it, from a person or from a factory agent. This page describes the guard. It applies ADR-0068 section 1.4 and covers checklist items SEC-001 (`fx check secrets`), SEC-002 (ignore rules), SEC-008 (pre-commit hook), SEC-009 (two scanners in CI), SEC-010 (one-off history scan) and SEC-011 to SEC-013 (records, prompts, pull requests).

No private e-mail address may go into a commit either: see [E-mail addresses](#e-mail-addresses-fx-check-emails).

## Layers

| Layer | Where | What it stops | Can be skipped? |
|---|---|---|---|
| Ignore rules | `.gitignore` | `.env` files (except `.env.example`), private keys (`*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`...), keystores, `credentials*.json`, `secrets.{json,yaml,yml,toml,env}`, `.npmrc` | Yes, with `git add -f` |
| Pre-commit hook | `.githooks/pre-commit` | A secret in the staged changes | Yes, with `git commit --no-verify` or plumbing (`commit-tree`) |
| Pre-push hook | `.githooks/pre-push` | A secret in any commit about to be pushed, including commits made with `--no-verify` or `commit-tree` and secrets added by a merge commit itself (conflict resolution, `commit-tree` merge): it scans with `git log -m` | Yes, with `git push --no-verify` |
| CI job `secrets` | `.github/workflows/ci.yml` | A secret anywhere in the history of the PR merge commit or of `main` | No: the build fails |
| GitHub push protection | Repository settings | Known provider token formats, refused at push time | Only by an explicit bypass on GitHub |

The two hooks and the CI job use [gitleaks](https://github.com/gitleaks/gitleaks) with `.gitleaks.toml`: the default rules plus four rules of our own. Password-like keys (`password`, `passwd`, `passphrase`, `pwd`) are caught as a quoted literal anywhere, as an unquoted `KEY=value` (env files, `export`, a command prefix such as `PGPASSWORD=... psql`, a query string), and as an unquoted `key: value` in every file except source code (text files, templates, `*.example`, YAML heredocs in shell scripts; in source code `password: value` is a field, a type annotation or a named argument, and only quoted literals count); a fourth rule catches `user:password@` in URLs. Values may contain `$` and `#`. Only pure references (`$VAR`, `${VAR}`, `${VAR:?message}`, `$(command)`), `<placeholders>`, `{{ templates }}`, masks and the config loader's secret file paths (`~/.config/factory/<name>.env`) pass. Output is redacted: a finding shows the rule, file and commit, never the value.

`scripts/secret-guard-canaries.sh` proves every rule (secrets it must find, look-alikes it must pass) and every hook in a throwaway repository: pre-commit, pre-push after `--no-verify`, `commit-tree` commits and merges, a linked worktree, the refusals without gitleaks or without the kernel, and the value of a known variable that only `fx check secrets` finds. For e-mail addresses it proves a refused identity, a refused staged address, a refused push of a commit made with `--no-verify`, and an output without the address. Its fake values are generated at run time. CI runs it in the `secrets` job; run it locally after changing `.gitleaks.toml` or `.githooks/`.

The hooks fail closed: if gitleaks is not installed, if git cannot list the commits to push, or if gitleaks logs an error, the commit or push is refused. (gitleaks 8.30.1 exits 0 and reports no leaks when its own `git log` call fails; the hooks and the CI step check its log for `ERR` lines.)

The fx loop commits with `--no-verify` (`packages/kernel/src/loop/worktree.ts`, `packages/kernel/src/loop/fix.ts`) and writes landing and amend commits with `git commit-tree`, so the pre-commit hook does not see them. `fx request pr` pushes without `--no-verify`, so the pre-push hook scans every commit of the story branch before it leaves the machine, and CI scans it again.

## Install

```bash
brew install gitleaks
pnpm install
```

`pnpm install` runs the `prepare` script, which sets `git config core.hooksPath .githooks`. The setting lives in the repository's shared git config, so the main checkout and every linked worktree use the hooks of their own working tree. On other systems, install a gitleaks release and check its checksum; CI pins version 8.30.1 by SHA-256.

Check by hand:

```bash
gitleaks git --redact -c .gitleaks.toml .
```

## False positives

Prefer an obviously fake value in tests (`sk-ant-key`, `ghp_fake`, `token-REQ-010-fixture`): such values have low entropy and pass. If a fixture must look real, add an allowlist entry to `.gitleaks.toml` that names the exact path and the exact value, with the reason. Never allowlist a whole directory or a whole rule.

## After a leak

ADR-0068 section 1.7 is the procedure, and [secrets-runbook.md](../security/secrets-runbook.md) gives it step by step. In short, a secret that reached a commit, a push, a PR or a CI log is compromised, even if it was there for a minute:

1. **Rotate first**: revoke the secret at its provider and issue a new one. This is the only step that makes the leak harmless.
2. Read the provider's logs for any use since the leak.
3. Then remove it: amend the unpushed commit, or edit the PR body or log. Rewrite pushed history only when the secret cannot be revoked; removal never replaces rotation.
4. Record the incident and add a regression (a rule in `.gitleaks.toml`, a test or a checklist item).

## The kernel's scan: `fx check secrets`

Lot 3.0 (REQ-057) adds a second scanner, next to gitleaks. It knows a short list of token formats, and the exact value of the secret variables set in its environment (`GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN`, `GITHUB_ENTERPRISE_TOKEN`, `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`). It also reads what gitleaks never sees.

| Where it runs | What it scans | On a finding |
|---|---|---|
| Pre-commit hook, after gitleaks | The staged changes | The commit is refused |
| Rule `SEC-001` of the stack profile | The whole text of the files a story changed, patterns only (the sandbox removes the variables) | The developer's run is refused |
| `fx story land` and every commit of state records | The new record lines and the story's diff | No merge, no commit |
| `fx spec amend` | The amended files and the new record lines | The branch does not move |
| `fx request pr` | The title, the body, and the added lines of each commit to push | No push, no pull request |
| Each agent run | The prompt and the playbook | The secret is masked, and an `alert` line `secret_in_prompt` is written in `steps.jsonl` |
| Each hash of a spec text or a prompt in a record of `.factory/state` | The text, before the hash is made | The secret is masked first, so that the record does not help to guess it |
| CI job `secrets` | The tracked files | The build fails |

The hook needs the Node version of `.nvmrc` and `pnpm install`; without them it refuses the commit.

A false positive of a pattern goes in `.factory/security/secret-scan-allow.yaml`; the value of a known variable is never accepted, and `fx gate override` changes nothing. What to do on each finding, and the leak procedure: [secrets-runbook.md](../security/secrets-runbook.md).

**What it does not see**: a known value whose variable is not set in the shell that runs `fx` (a `gh` login kept in the keychain, for example); an encoded, split or unknown-format secret; commit messages and pull request comments; a file name. The full threat model is in the Notes of [REQ-057](../../.factory/requests/REQ-057/request.md).

## E-mail addresses: `fx check emails`

REQ-065 adds a check that neither gitleaks nor `fx check secrets` makes. It refuses:

- **An identity**: a commit whose author or committer address is not accepted, or cannot be read. An empty address, a text with no `@`, a text with more than one `@` and a domain outside the list are all refused.
- **Content**: an address outside the list in an added line, in a commit message, or in the name of an author or committer.

It judges only what is new: the lines that a change adds and the commits that `main` does not have. A branch that holds an old commit of `main` is not refused for it. A line that one commit adds and a later one removes is still refused, since the history keeps it.

### The accepted addresses

The same list serves identities and content. It is made of constants in one module of the kernel, `packages/kernel/src/check/emails.ts`, with no file of exceptions. Case is ignored.

| Accepted | What it is |
|---|---|
| the domain `users.noreply.github.com` | the no-reply address of an account or of a bot |
| `noreply@github.com` | the committer of a merge made on GitHub |
| `noreply@anthropic.com` | the co-author line of agent commits |
| `support@github.com` | the sign-off line of Dependabot |
| `git@github.com` | the user part of a repository address |
| the domains `example.com`, `example.org`, `example.net` and their subdomains; the endings `.example`, `.test`, `.invalid`, `.localhost`; the domain `localhost` | reserved names that reach no mailbox |
| a domain that ends with `.service` | the name of a systemd unit |

In content, a text is an address when it matches `[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}`, except when its domain starts with two numbers and dots, which is a package version.

### Where it runs

| Where | What it judges |
|---|---|
| Pre-commit hook | `fx check emails --staged`: the identities that git would give a commit now, and the lines that the index adds (during a merge, only the lines that are new against `HEAD` and against each merged commit) |
| Pre-push hook | `fx check emails --commits <local sha> --without-remote <remote>`, with `--without origin/main` when that name exists |
| CI job, on a pull request | `fx check emails --commits <head sha of the pull request> --without origin/main`, not the test merge commit of GitHub |
| Box, inside the `secrets` check | The commits from `main` to the checked commit, read by the kernel of `main`; a problem fails `factory-box/secrets` |
| `fx`, before a command that can commit | The identities of git only, when `project.commit_addresses` is `no-reply` ([configuration.md](configuration.md), [fx-commands.md](fx-commands.md#commands-that-check-the-identity-of-git)) |

A hook that cannot run the check refuses. The `fx` loop commits with `--no-verify`, so for its commits `fx` checks the identity first and the pre-push hook sees the content.

### A refusal

No output, in text or with `--json`, holds a refused address: it shows `***@***`, and never quotes a line of a file.

| Code | What it names |
|---|---|
| `EMAIL_FOUND` | The commit (`staged` for the index), then the file and line, or the line of the commit message, or the author or committer name |
| `EMAIL_IDENTITY` | The commit or `staged`, `author` or `committer`, and the two commands that correct it. Before a command of `fx` there is no commit to name: `author` or `committer`, and the `git config` command only |
| `EMAIL_SCAN_FAILED` | What could not be read, and the exit code of git |

To correct an identity:

```bash
git config user.email "<id>+<name>@users.noreply.github.com"
git commit --amend --reset-author
```

The second command rewrites the last commit only.

The check fails closed: an unknown revision, a git command that fails, or an object that is missing or too large is a refusal.

A false positive is settled by a change of the constants, through a pull request to `main`. Until it is merged, the box refuses the commit that holds the text.

### What it does not see

- The history already on `main`.
- A merge commit made on GitHub: its author is the web address of the account. Two settings of the account cover it and a push (GitHub, Settings, Emails): "Keep my email addresses private" and "Block command line pushes that expose my email". The second one reads no content.
- Tag messages, branch names, file names, pull request titles and comments.
- The tagger of a tag object: a pushed annotated tag is judged by its commit only, and the `mergetag` header that the merge of a signed tag writes in the merge commit is not read.
- An address written another way: letters outside ASCII, `%40`, "a at b dot com", an encoded or compressed text.
- A clone without the hooks, before its push: CI and the box see the commit afterwards.
- An identity set for one story worktree only: `fx` reads the identity of the main checkout. The hooks and CI read the commit itself.
