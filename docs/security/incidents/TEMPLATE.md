# Incident <YYYY-MM-DD>: <short title>

Copy this file to `<YYYY-MM-DD>-<slug>.md`. **Never write the value of the secret**, not even a part of it. The procedure is in [secrets-runbook.md](../secrets-runbook.md).

- **What**: <name of the secret or of its variable, or the pattern the scan gave; never the value, nor its fingerprint>
- **Where**: <file, commit, pull request, log, prompt>
- **Found by**: <scan, person, provider>, on <date and time, UTC>
- **Exposure window**: from <time, UTC> to <time of the revocation, UTC>; public: <yes or no>

## Actions

| Time (UTC) | Action | By |
|---|---|---|
| | Revoked or rotated at the source | |
| | Provider logs read: <use found or not> | |
| | Removed from <place> | |

## Cause

<What let the secret get there, and which layer should have stopped it.>

## Regression added

<Pattern, test or checklist item, with its link.>
