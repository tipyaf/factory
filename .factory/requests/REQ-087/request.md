---
format: 1
id: REQ-087
type: feature
title: Secrets have one safe place, and every sensitive action leaves a trail
wave: W4
components: [kernel, core]
rules: [CODE-001, CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
The next lots let a person sign in to the factory (lot 4.6). A sign-in brings the first real secrets, and actions that somebody must be able to check later. Today the factory has neither a safe place for a secret nor a trail:
- No program reads a secret file. [The runbook](../../../docs/security/secrets-runbook.md) says that the loader comes with the first lot that brings a secret.
- `fx check secrets` looks for the values of seven variables of the shell (`packages/kernel/src/check/secrets.ts`, `SECRET_VARIABLES`). A secret kept in a file would pass unseen into a prompt, a record or a pull request, unless it has a known form.
- The database holds a copy of the state files and nothing else. Who did a sensitive action, and when, is written nowhere.
- `docs/core/core-commands.md` says that the database "can be deleted and made again". This becomes false on the day a table exists that no file holds: the trail, then the accounts and the sessions.

The user decided on 2026-12-30 to start all work that depends on nothing else. The sign-in waits for this request, and not for the backup (REQ-088).

## Scope
- One loader reads the two secret files outside every repository, refuses anything wrong at the start, and never shows a value.
- The sandbox of the agents and of the commands never opens the folder of the secrets, nor the one of the database.
- Every scan for secrets also looks for the exact values that the loader knows.
- An append-only table keeps the sensitive actions; each row holds the hash of the row before it, and a command checks the chain.
- The rotation of a secret is recorded with its name and version.
- Each table is declared as a copy of the files or as data that exists only in the database; an import and a rebuild never touch the second kind.

## Out of scope
- The backup, its restore, the anchor of the chain outside the database, and the daily run with its pruning: REQ-088.
- The secrets of the sign-in, and its events: lot 4.6. The reminder that a secret is due for rotation: the inbox of W4. The push anchor: lot 4.18. Postgres: W5.
- The events of the kernel that its state files already hold (a secret found in a prompt or a record, a gate override): they are not written a second time in the table.
- Moving the secrets of the shell (`GH_TOKEN`, the engine login) into the file.

## Stories
- S-1 — One loader for the secret files
- S-2 — Scans look for the values that the loader knows
- S-3 — The core looks for the known values too
- S-4 — A trail that nothing can change unseen
- S-5 — A start, a found secret and a rotation are in the trail
- S-6 — An import or a rebuild never touches what only the database holds
- S-7 — The sandbox never opens the two folders of the factory

## Notes
**Items this request cites**: SEC-001 (S-2, S-3), SEC-003 (S-1), SEC-004 (S-1, S-2), SEC-005 (S-1), SEC-006 (S-1), SEC-007 (S-1), SEC-011 (S-1, S-2, S-3), SEC-015, the event only (S-5), SEC-023 (S-4, S-5, S-6), SEC-024 (S-4), SEC-061 (S-1, S-5), SEC-089, the two folders of the factory only (S-7), SEC-131 (S-4, S-5), SEC-132, without the anchor (S-4), SEC-134, in part (S-4). SEC-091: this request brings no secret, so it needs no exception. SEC-096 (the GitHub App) is another lot.

How the last four are kept (review items, SEC-150, beside the criteria named):
- SEC-023: every query of S-4, S-5 and S-6 is a fixed text or a member named `sql`, in `db/database.ts`, as `packages/core/lint.config.js` checks; the expression of the 13 months holds no value of a caller.
- SEC-024: the table and its triggers are one more migration, forward only, applied by `core migrate` (S-4, AC-4) and reviewed; it drops nothing.
- SEC-061: the secret files are read against the schema and an unknown name is refused (S-1, AC-1); `core secret rotated` takes a name of a closed list (S-5, AC-4).
- SEC-134, in part: the database refuses the deletion of a row younger than 13 months (S-4, AC-2); the removal of the old rows is REQ-088 S-4, and the other durations are not of this request.

**Probe**: probe.md

**The loader fits each answer to question 1 of W4** (where the sign-in runs). "Unknown variable" is judged on the whole schema; "missing" only for the names that the caller asks for. So the same code runs on a machine that signs people in and on one that does not.
- A, the sign-in on the Mac: its secrets are in the file of the Mac, and SEC-091 needs a dated exception. **The user chose this one on 2026-12-30**; the specs of lot 4.6 write the exception, not this request. The loader does not change.
- B, a Linux computer: the same file there, nothing else changes.
- C, a small virtual machine without agents: only that machine holds the values; the others ask for none of them.

**The schema is empty when this request lands.** REQ-088 adds the three variables of the backup, lot 4.6a those of the sign-in. The tests give the loader their own schema.

**Threat model.**
- T-1: a secret enters git, a prompt, a record, a log. The file is refused inside a git working tree; a value is a `Secret` that prints its name; the scans know the exact values (S-1, S-2, S-3).
- T-2: an agent reads a secret. The values never enter `process.env`; a name that starts with `FX_` is refused, since `agentEnv` passes such names. The sandbox hides the home folder and opens a few folders in it again: it never opens `~/.config/factory` nor `~/.local/share/factory` (S-7), and a file with a variable outside the home, or in a folder that is opened, is refused (S-1). Residual: this covers the agents that the kernel starts and the commands of the loop. **A Claude Code session that the person starts, and the tests that `scripts/preflight.ts` runs on the Mac, have the rights of the person and can read the file** (draft report of checkpoint A3, point P0-1). The specs of lot 4.6 answer that point with the person before the first real secret.
- T-3: another user of the computer reads or replaces the file. Modes, owner, links and kind are read on the open file, not on its path (S-1).
- T-4: a refusal shows the value. Messages hold the name of the variable, the rule and the line, never the text of a line (S-1).
- T-5: a guard that is off without a word. A secret file that exists and is refused stops the scans; one that is absent means no value to look for (S-2, S-3). A variable that this version does not know stops no scan: its value and each version of a list are looked for, from 16 characters on, and the scan says that it looks for no more (S-2). `core serve`, which loads `factory` for its own use, does not start with it (S-5).
- T-6: somebody changes the trail. Triggers refuse a change and an early deletion, and the chain shows a change made around them (S-4). **Not guarded here**: a program that runs as the same user can drop the triggers and compute the whole chain again. Only an anchor outside the database shows it: REQ-088, then lot 4.18.
- T-7: a secret enters the trail itself. Actions, outcomes, actors, targets and details have closed forms and hold no free text (S-4, S-5).
- T-8: an import or a rebuild erases accounts or the trail (S-6).

**Departures from ADR-0068**, written in it as a dated amendment with this request: the loader is a folder of the kernel, not a small package of its own (the core already imports the kernel, and a new package changes the lockfile, which an agent cannot do); the command is `core audit verify`, not `fx audit verify` (the kernel cannot import the core, `packages/core/lint.config.js`); a refused path of the database cannot be written in that database, so it stays on the error output.

**Prior art.** SQLite: `INSERT OR REPLACE` deletes a row without the delete trigger unless `recursive_triggers` is on ([ON CONFLICT](https://www.sqlite.org/lang_conflict.html)); the probe shows that the insert trigger closes it. Secrets outside the repository, never logged, rotated: [OWASP, Secrets Management](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html). What a log must not hold: [OWASP, Logging](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html).

**Order.** S-1, S-4 and S-7 share no file and can be built side by side; S-5 needs S-3 and S-4. REQ-084 (state folders) changes `packages/core/src/import/sources.ts`, which S-3 changes too; REQ-086 S-1 changes `vitest.integration.config.ts`, as S-2 does; REQ-083 and REQ-086 change the kernel files that read secrets or build an environment, and REQ-086 S-1 and S-2 change `story/sandbox.ts`, as S-7 does. All three are W3 and are merged before any W4 build. REQ-089 S-4 (lot 4.2a, W4) lands after S-1 and S-7 (REQ-089, "Order"): it changes `engine/sandbox-paths.ts`, as S-1 does, and it opens a folder of the home, so the two folders of the factory are closed first. Lots 4.4, 4.6 and 4.18 also add a migration: S-4 takes the next number at its build.

**By hand before the build** (no agent can write it, and the green step refuses the stories without it): in `.factory/project.yaml`, for the kernel, `src/config/schema.ts`, `src/config/secret.ts`, `src/config/parse.ts` and `src/config/known.ts` in `business_logic`, and `src/config/load.ts` in `io`.

**By hand in the pull request**: the rows of the runbook; `docs/kernel/secret-guard.md`; `FACTORY_ENV_FILE` with an empty file in `scripts/gate-canaries.ts` and `scripts/secret-guard-canaries.sh`, which start `fx` with the real home folder.

**Forecast.** Seven stories and the gates: about 19 USD (the median story of `runs.jsonl` cost 2.22 USD). Caps: 5 a story, 40 a request. The plan keeps 6 USD a story: its row for this lot, 42 of build and 2 of gates, is above the cap of a request.

**Second reading**: one red team (Opus, 2026-12-30) on this request and REQ-088 together. Its findings are applied here. A second reader (Opus, the same day) read the corrections of its 2 blockers and 12 majors; one point of theirs concerned this request (a unit criterion missing in S-3, S-5 and S-6) and is applied; nobody read it again. The two points of checkpoint A3 on the folders (S-7, and the folders of the tools in S-1) came after, and no second reader has read them.
