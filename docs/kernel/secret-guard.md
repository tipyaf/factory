# Secret guard

The repository is public. No SSH key, password, token or other secret may reach it, from a person or from a factory agent. This page describes the interim guard, in place before lot 3.0. It applies ADR-0068 section 1.4 and covers checklist items SEC-002 (ignore rules), SEC-008 (pre-commit hook, with gitleaks in place of `fx check secrets`), SEC-009 (independent scanner in CI) and SEC-010 (one-off history scan).

## Layers

| Layer | Where | What it stops | Can be skipped? |
|---|---|---|---|
| Ignore rules | `.gitignore` | `.env` files (except `.env.example`), private keys (`*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`...), keystores, `credentials*.json`, `secrets.{json,yaml,yml,toml,env}`, `.npmrc` | Yes, with `git add -f` |
| Pre-commit hook | `.githooks/pre-commit` | A secret in the staged changes | Yes, with `git commit --no-verify` or plumbing (`commit-tree`) |
| Pre-push hook | `.githooks/pre-push` | A secret in any commit about to be pushed, including commits made with `--no-verify` or `commit-tree` and secrets added by a merge commit itself (conflict resolution, `commit-tree` merge): it scans with `git log -m` | Yes, with `git push --no-verify` |
| CI job `secrets` | `.github/workflows/ci.yml` | A secret anywhere in the history of the PR merge commit or of `main` | No: the build fails |
| GitHub push protection | Repository settings | Known provider token formats, refused at push time | Only by an explicit bypass on GitHub |

All three scans use [gitleaks](https://github.com/gitleaks/gitleaks) with `.gitleaks.toml`: the default rules plus four rules of our own. Password-like keys (`password`, `passwd`, `passphrase`, `pwd`) are caught as a quoted literal anywhere, as an unquoted `KEY=value` (env files, `export`, a command prefix such as `PGPASSWORD=... psql`, a query string), and as an unquoted `key: value` in every file except source code (text files, templates, `*.example`, YAML heredocs in shell scripts; in source code `password: value` is a field, a type annotation or a named argument, and only quoted literals count); a fourth rule catches `user:password@` in URLs. Values may contain `$` and `#`. Only pure references (`$VAR`, `${VAR}`, `${VAR:?message}`, `$(command)`), `<placeholders>`, `{{ templates }}`, masks and the config loader's secret file paths (`~/.config/factory/<name>.env`) pass. Output is redacted: a finding shows the rule, file and commit, never the value.

`scripts/secret-guard-canaries.sh` proves every rule (secrets it must find, look-alikes it must pass) and every hook in a throwaway repository: pre-commit, pre-push after `--no-verify`, `commit-tree` commits and merges, a linked worktree, and the refusals without gitleaks. Its fake values are generated at run time. CI runs it in the `secrets` job; run it locally after changing `.gitleaks.toml` or `.githooks/`.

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

ADR-0068 section 1.7 is the procedure. In short, a secret that reached a commit, a push, a PR or a CI log is compromised, even if it was there for a minute:

1. **Rotate first**: revoke the secret at its provider and issue a new one. This is the only step that makes the leak harmless.
2. Read the provider's logs for any use since the leak.
3. Then remove it: amend the unpushed commit, or edit the PR body or log. Rewrite pushed history only when the secret cannot be revoked; removal never replaces rotation.
4. Record the incident and add a regression (a rule in `.gitleaks.toml`, a test or a checklist item).

## Next: lot 3.0

`fx check secrets` (SEC-001) extends this guard. It adds exact-match canaries of every secret value the config loader knows, and it scans what gitleaks never sees: state records before the landing commit, PR titles and bodies before `fx request pr` posts them, and agent prompts before the engine call (SEC-011 to SEC-013). The pre-commit hook then runs it next to gitleaks, and CI runs it on the tree.
