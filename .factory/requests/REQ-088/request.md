---
format: 1
id: REQ-088
type: feature
title: An encrypted backup every day, and a restore that is tried
wave: W4
components: [kernel, core]
rules: [CODE-001, CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
From lot 4.5 on, the database holds things that no file holds: the trail of sensitive actions now (REQ-087), then the accounts, the sessions and the devices. If the disk dies, they are gone. Today nothing makes a backup, and the state files that are not pushed have no copy either.

Whoever can write the database can also compute the whole chain of the trail again. Only a copy of its last hash kept elsewhere shows it, and nothing keeps one.

A person who is not technical must be able to set the backup up once, forget it, and get their data back with the file and the key alone. They see it at the end of the lot: a file is lost on purpose, then restored in front of them (`docs/bootstrap/03-waves.md`).

## Scope
- One command sets the backup up: it makes the pair of keys, shows the private key once and has it typed back, and keeps only the public key.
- An encrypted backup of the whole database goes to another disk, or to a folder that another program copies elsewhere; 7 daily and 4 weekly ones are kept.
- Each backup carries the anchor of the trail; the check of the trail compares the anchors.
- One command restores a backup, another one tries a restore without changing anything.
- One command changes where the backups go, and keeps the key.
- The service makes the backup, checks the trail and removes what is too old, every day; a failure is an alert.

## Out of scope
- The state files and `checkouts.yaml`: the first go to git when a story lands, the second is a list of paths that the person writes again (the paths are in the backup, in the table `checkouts`).
- The secret file: secrets are made again, not restored.
- The push of the anchor to the phone: lot 4.18. A screen for the backup, and the reminder of the restore of each quarter: the inbox of W4. Postgres: W5.
- An alert while no backup was ever set up. Until lot 4.6a only the trail would be lost. The plan says that no real account is made before a backup is set up (`docs/bootstrap/03-waves.md`, lot 4.6).

## Stories
- S-1 — Make an encrypted backup
- S-2 — Set up the backup, and change its key or its place
- S-3 — Restore a backup, or try a restore
- S-4 — One command does what is due each day
- S-5 — The service does it every day, and a failure is told

## Notes
**Items this request cites**: SEC-032 (S-1, S-2, S-5), SEC-033 (S-3), SEC-132, the anchor (S-1, S-3, S-4), SEC-133, for a broken chain and a failed backup, as a cause and not yet as a notification (S-5), SEC-134, for the trail (S-4), SEC-015, the event of the rotation of the backup key (S-2), SEC-001, a pattern for the new private key (S-2), SEC-014, the row of the backup key (S-2), SEC-006 (S-1: three variables), SEC-003 (S-1), SEC-004 (S-2, S-3), SEC-007 (S-2), SEC-020 (S-3), SEC-021 (S-1, S-3), SEC-023 (S-1, S-3, S-4), SEC-061 (S-1, S-2, S-3), SEC-131 (S-1 to S-4); by hand before the build, for the package: SEC-097, SEC-099, SEC-110, SEC-111, SEC-113. SEC-091: the only value kept on the machine is a public key, so no exception is needed.

How the items that no line above explains are kept (review items, SEC-150, beside the criteria named):
- SEC-001: the private key of the backups has its pattern in `fx check secrets`, for the hybrid form too, which gitleaks does not find (S-2, AC-11).
- SEC-003: the three variables are in the schema of the one loader, and a refused file fails closed (S-1, AC-6).
- SEC-004: the private key is never in the environment, a file, an argument or a message (S-2, AC-1; S-3, AC-2).
- SEC-007: the secret file is written private, its modes kept (S-2, AC-3).
- SEC-014: the row of the backup key of ADR-0068, section 1.6, is copied to `docs/security/secrets-runbook.md`, with the command of the rotation (S-2).
- SEC-020: the restored database is a private file of the data folder, outside every repository.
- SEC-021: the image of a backup is opened by `db/database.ts`, in memory, with `foreign_keys = ON` and `trusted_schema = OFF`, since the file can be false (T-6); `journal_mode = WAL` is left out there, which a database in memory refuses (S-3, Notes). The restored file is opened with all the pragmas, and its event is added in one `BEGIN IMMEDIATE` transaction (S-1, S-3).
- SEC-023: every query is a fixed text or a member named `sql`, in `db/database.ts`, the image of a backup included.
- SEC-061: the variables are read by the loader; an anchor file is read against its closed form, with no other key (S-1, AC-8); a backup file is checked before it is used (S-3, AC-3).
- SEC-131: each story adds its actions, with their closed forms, to the list of the trail (S-1, AC-7; S-2, AC-7; S-3, AC-9; S-4, AC-10).
- SEC-097, SEC-099, SEC-110, SEC-111, SEC-113: `age-encryption` is pinned to one exact version, of the release age, adds no install script, is a review item as a new dependency, and `pnpm audit --audit-level high` stays green.

SEC-134, the other parts: no operational log is kept today (`core serve` writes to its error output, `core service` replaces its two files), so nothing is older than 30 days; sessions and records of the rate limit come with lot 4.6.

**Probe**: probe.md

**Choice of the tool: the npm package `age-encryption`, version 0.4.0.**
- Need covered: ADR-0068 section 2.4 names `age`; the package encrypts to a public key and decrypts with the private one, in the process, so no clear copy touches the disk and no program is to be installed on each machine.
- Security: it is written by the author of `age`; the format is public and versioned ([age-encryption.org/v1](https://c2sp.org/age)); the npm release has a provenance attestation and no install script. **Its page names no independent audit.**
- Maintenance: release of 2026-12-20; five dependencies, of the `noble` and `scure` families; licence BSD-3-Clause.
- Way out: the standard `age` program, 1.3.0 or later, opens the files without the factory ([README](https://github.com/FiloSottile/age)).
- Looked at and left: the `age` program (to install and find on each machine; it stays the way out); a format of our own over `node:crypto` (home-made cryptography); SQLCipher (refused by ADR-0068, 2.1).

**The keys resist a quantum computer.** `generateIdentity()` of the package gives a hybrid key ([README](https://github.com/FiloSottile/typage)); one file cannot be for a hybrid and an older key at once. So the factory accepts only recipients that start with `age1pq1`. The private key starts with `AGE-SECRET-KEY-PQ-1`.

**By hand before the build**: a person adds the package, pinned, to `packages/core/package.json` and to the lockfile (an agent has no network), with the release-age rule and the audit green; in `.factory/project.yaml`, for the `io` of the core, `src/backup/**`, and for the `io` of the kernel, `src/config/write.ts`. Without these lines the green step refuses the stories. **By hand before the lot closes**: a backup made by the factory is opened with the `age` program (not proved yet), and the person restores one from their own disk.

**Threat model.**
- T-1: the backup is read by whoever holds the disk or the synchronised folder. It is encrypted to a key whose private half is not on the machine (S-1).
- T-2: the private key leaks at its birth. It is shown on a terminal only, once, never written, never an argument, refused in an agent run (S-2). Residual: the scroll-back of the terminal; the command says to clear it.
- T-3: the person did not keep the key, and finds out on the day of the loss. The key is typed back before anything is written (S-2), and a restore is tried with it (S-3).
- T-4: the backup sits on the same disk. For the kind `disk` the device is compared at each backup: this proves another volume, not another physical disk, and the command says so. For `synced` the factory cannot check that a program copies the folder: it says so (S-1).
- T-5: a wrong clock or a full folder deletes good backups. Retention counts files, runs after the new file is whole, and touches only names of its own form (S-1), in a subfolder that belongs to one installation (S-2).
- T-6: a false backup is put in the place of a good one. `age` does not say who made a file. A trial compares it with the trail when the database is there; on a new machine only the chain inside it is checked, and the command says so (S-3).
- T-7: the trail is computed again as a whole. Its last hash differs from the anchors (S-1, S-4), and an unplugged disk does not clear the alert (S-5). A move made while the earlier folder is gone leaves no earlier anchor to compare: the command says that nothing proves the earlier trail (S-2). Residual: a program that can write the database can add a false `restored` or `audit_accepted` event, which hides what a true one would. Neither counts with a date in the future, nor an acceptance dated before the anchors that it follows (S-3, S-4), so each is an alert for a week (S-5). A restore can accept a break that nobody accepted before the disk was lost: a person types its id on a terminal, never an agent run, and the event is in the trail and is an alert (S-4, S-5). One that can also write the backup folder can change the clear anchors. The encrypted one, opened in a restore, and the push of lot 4.18 are out of its reach.
- T-8: a restore brings an old state back over a good one. It is refused while a database exists, or a server runs (S-3).
- T-9: the backup stops and nobody sees it. A set-up whose first backup failed, a late backup and a deleted recipient are alerts (S-5).

**Order.** After REQ-087. S-5 changes `packages/core/src/cli/service.ts` and `rules/service.ts`, as REQ-084 S-2 and REQ-085 S-6 do: both are W3 and are merged first.

**Forecast.** Five stories and the gates: about 14 USD (the median story of `runs.jsonl` cost 2.22 USD). Caps: 5 a story, 40 a request. The plan keeps 6 USD a story (30 of build, 2 of gates).

**Second reading**: one red team (Opus, 2026-12-30) on REQ-087 and this request together. Its findings are applied here. A second reader (Opus, the same day) read the corrections of its 2 blockers and 12 majors, and found 8 more points, which are applied too; nobody read these last ones again.

**Points for the user**, which hold back no story: where the backups go (another disk, or a synchronised folder), and which password manager keeps the private key.
