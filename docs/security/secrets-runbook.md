# Secrets runbook

What to do with a secret in normal times (rotation) and after a leak. It applies [ADR-0068](../decisions/ADR-0068-security-baseline.md), sections 1.6 and 1.7 (checklist item SEC-014). The scans that look for a leak are in [secret-guard.md](../kernel/secret-guard.md).

**The rule**: a secret found where it must not be is compromised, whatever the time it stayed there. Rotate first, clean after. Never write the value of a secret in this folder, in an incident file, in a chat or in a pull request.

## Secrets that exist today

Read this list again when a lot brings a secret. No `.env` file exists yet: the configuration loader (SEC-003) comes with the first lot that brings a secret, and that lot adds its rows here.

| Secret | Where it is | Cadence | How to rotate |
|---|---|---|---|
| GitHub login of `gh` (`GH_TOKEN` or `GITHUB_TOKEN` when set in a shell) | The keychain of the Mac, or the shell | yearly, and on suspicion | GitHub, Settings, Applications (or Developer settings for a personal token): revoke it, then `gh auth login` |
| Engine login (Claude Code) | The engine's own configuration folder | on suspicion | Sign out of every session in the account settings, then sign in again |
| `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`), if used | The shell or the server | before its one-year expiry, and on suspicion | Make a new token, replace the old one, revoke the old one |
| `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN`, if used | The shell | yearly, and on suspicion | Make a new key in the Claude Console, replace the old one, delete the old one |

Planned secrets (authentication, OAuth clients, Postgres roles, GitHub App key, push keys, backup key): their cadence and procedure are the table of ADR-0068, section 1.6. The lot that brings one copies its row here.

## After a leak

Do the steps in this order.

1. **Revoke or rotate at the source**, in minutes, not hours, with the table above. Then restart what uses the secret.
2. **Look for a use** of the secret since the leak, in the logs of the provider (GitHub: Settings, Security log; Claude Console: usage).
3. **Remove it where it leaked**: edit the pull request text, delete the log or the file. Rewrite git history only when the secret cannot be revoked. Removal never replaces step 1.
4. **Record the incident**: copy [incidents/TEMPLATE.md](incidents/TEMPLATE.md) to `docs/security/incidents/<YYYY-MM-DD>-<slug>.md`. No value in it.
5. **Add a regression**: a pattern of the scanner, a test, or a checklist item.

## When `fx` reports `SECRET_FOUND`

The message gives the pattern or the variable. It never gives the value, nor a fingerprint of it.

| Where | What to do |
|---|---|
| Staged changes, a story's diff, a tracked file | It is real: rotate if it left the machine or was read by an agent, then remove it. It is a fake test value: assemble it at run time, or make it obviously fake. |
| A state record (`.factory/state/*.jsonl`) | Rotate first. Then correct by hand the line that is **not committed yet**. This is the only case where a local record is changed. The landing refuses until it is done. Say it in the incident file. |
| A pull request title or body | Nothing was posted or pushed. Correct the spec or the file the text comes from. |
| A commit about to be pushed, value removed by a later commit | The value is still in the history. Rotate, then rebuild the branch without that commit. |
| A prompt (`alert` line `secret_in_prompt` in `steps.jsonl`) | The engine got a masked text. The file it came from still holds the secret: find it, rotate, remove it. Nothing else shows this alert: neither `fx inbox` nor the output of the run. |

`SECRET_SCAN_FAILED` means git could not give the diff. Nothing was scanned, so the command refuses. Repair the repository and run it again.

## Accepting a false positive

`.factory/security/secret-scan-allow.yaml` accepts a match of a pattern, never the value of a known variable:

```yaml
format: 1
allow:
  - fingerprint: "scrypt:<64 lower-case hexadecimal digits>"
    reason: Example URL of the vendor documentation
    expires: 2027-03-31
```

- `fx check secrets --json` gives the `fingerprint` of each finding. Nothing else shows it: no message, no state record.
- An entry with an old `sha256:` fingerprint is refused, and the scan with it. Remove the entry, run the command above and write the new fingerprint.
- An entry needs a reason of at least 10 characters and an expiry date. It holds through that day (UTC).
- **Never allow a real secret, even an old or short one: rotate it.** The fingerprint is public with the repository. It is a slow hash (scrypt), yet a short or common password can still be guessed from it.
- `fx gate override` does not accept a finding.
- The file is reviewed like code.
