---
format: 1
id: REQ-059
type: improvement
title: Database as a copy of the state files, with the new package packages/core
wave: W3
components: [core]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Lot 3.1 of the [W3 plan](../../../docs/bootstrap/03-waves.md#w3--core). The API and event stream of lot 3.2 read a database; today every record is a line of a JSON Lines file under `.factory/state`, spread over several checkouts. Ruling R-A1-1 ([ADR-0062](../../../docs/decisions/ADR-0062-state-records-committed-with-landing.md), amendment of 2026-12-23): the files stay the truth for all of W3, and the database is a copy rebuilt from them. A copy that misses records and does not say so would be worse than no copy.

Read on `main` at `a291e497`: 6,954 records in seven files, 25.3 MB, no duplicate line, every line an object with a text `at`, longest line 83,215 bytes.

## Scope
- A new package `packages/core`. It depends on the kernel; the kernel never imports it, and lint refuses that import.
- One data-access module, the only file that imports `node:sqlite`, which lint enforces. It exposes named operations only, never a database handle or a way to pass SQL.
- A safe open: the data folder is inside the home folder and outside every git working tree, no part of the path is a symbolic link, the folder is `0700`, the database, `-wal` and `-shm` are `0600`, the settings of SEC-021 are set at every open, SQLite older than 3.51.3 is refused.
- A migration command and the first schema. Migrations are numbered and forward only; no other command changes the schema, and every other command refuses a schema version it does not expect. The company id is on the root tables; every other row reaches it through a required reference (A1 finding F10). It is one fixed value, set by the migration or the importer.
- An importer that reads a declared list of checkouts in full each time: the record files of each checkout, and the same files at its `origin/<main branch>`, so a checkout behind main loses nothing. Every record belongs to one project, computed from `.factory/project.yaml` at the checkout's `origin/<main branch>` and never typed in the list. Key of a record: its project, its kind and the SHA-256 of its line; several checkouts of one project share it. For each record: where it was seen and whether it is on main, that is, whether the `origin/<main branch>` of at least one declared checkout of its project holds it. A file in `.factory/state` whose kind the importer does not know refuses the import and names the file; a kind that has no file yet is accepted. No network and no fetch.
- An epoch that changes only when records held by the copy are no longer in any source, or when the database is made again. A plain import adds records and keeps the epoch.
- A status command that computes, from the sources as they are now, whether the copy is current, stale or failed, and prints for each checkout the main commit it read. Nothing is declared; the documentation says that, with no fetch, this commit can be behind GitHub.
- The rehearsal of the switch: an export of the copy, one file per record kind, and a command that fails unless the set of exported lines equals the set of lines of the sources.

## Out of scope
- Any write of a state record to the database by the kernel, and the switch of authority ([W4](../../../docs/bootstrap/03-waves.md#w4--ui)).
- The API and the event stream (lot 3.2); the live state of a run (lot 3.3, story 5).
- Postgres, backups, the audit chain, the secret loader.
- Incremental reading, watching files, a background service.
- Reading checklists, specs, `plan.yaml`, `.fx/scheduler/lease.json` or raw engine output.
- SEC-022 (full-disk encryption): the user's confirmation, asked by the orchestrator. No story.

## Stories
- S-1 — Set up packages/core and open its database safely through one data-access module
- S-2 — Create the first schema with a forward-only migration command
- S-3 — Import the declared checkouts with project keys, on-main marks, secret scan and epoch
- S-4 — Refuse unsafe or unknown sources and report whether the copy is current, stale or failed
- S-5 — Rehearse the switch by exporting the copy and comparing it with the sources

## Notes
**Design step skipped**: this request changes no screen.

**Stories in mind** (the planner writes the list; five at most): (1) the package and the safe way to open the database; (2) the migration command and the first schema; (3) the importer of the declared checkouts, which may be split in two (reading and keys on one side, refusals and status on the other); (4) the rehearsal of the switch.

Items this request cites: SEC-011, SEC-020, SEC-021, SEC-023, SEC-024, SEC-035, SEC-061

- SEC-011: only the part "before insert". Every line is scanned with the kernel's scan of lot 3.0 before it is stored.
- SEC-020 and SEC-021: S-1. Two writing processes are part of the tests.
- SEC-023: S-1 (the module and the lint rule), then every story.
- SEC-024: S-2, its SQLite part only (versioned, forward only, never at another command, a dropped table or column needs a reviewed marker). The Postgres roles wait for W5.
- SEC-035: the core logs no SQL, and no problem message holds the content of a record.
- SEC-061: the checkout list and the command arguments refuse unknown keys. Records, see D1. A lint rule keeps `JSON.parse` in the boundary module.

**Order**: the build starts after REQ-057 (lot 3.0) is merged, because S-3 calls its scan (`findSecrets`, `secretRules` of `packages/kernel/src/check/secrets.ts`) and its allow file (`.factory/security/secret-scan-allow.yaml`). REQ-057 builds both. Compared on 2026-12-23 with its code (integration tip `b1328354`): the signatures of `secretRules` and `findSecrets`, the path of the allow file, `allowText` `undefined` when the file is absent and the rule that a known value is never allowed are the ones the stories use, and its scan found nothing in the 7,369 record lines of that tip. REQ-056 (merged as `0d5983cc`) changed the form of `red`, `review_red` and `ruling` records: the importer stores each line as it is and reads only its envelope, so both forms pass. One criterion of S-3 gives it one record of each form.

**Probe** (2026-12-23, Mac, Node 26.14.0, no paid run)
- In the kernel's command sandbox (`commandProfile`, `story/sandbox.ts:247`), two processes wrote 500 transactions each to one WAL database in a temporary folder: both exit 0, 1,000 rows, `integrity_check` ok. No host test is needed for this. Controls under the same profile: a `listen` gave `EPERM`, and a database outside the writable folder could not be opened. The engine's own sandbox and Linux were not tried; CI runs the tests on Linux.
- Bundled SQLite 3.54.1. `node:sqlite` is a release candidate, stability 1.2 ([Node documentation](https://nodejs.org/docs/latest-v26.x/api/sqlite.html)).
- Defaults measured: `foreign_keys` 1, `trusted_schema` 1, `journal_mode` delete, `secure_delete` 0, `busy_timeout` 0, `synchronous` 2 (FULL, unchanged by WAL), `cell_size_check` 0, `mmap_size` 0. A second writer with no timeout fails at once with `database is locked`.
- With umask 022 the database, `-wal` and `-shm` are `0644`; a database already `0600` gives side files `0600`. So the file is created `0600` before the first write.
- Opening a symbolic link follows it (`location()` gives the target): the path check comes before the open.
- A JavaScript number is stored as REAL, a bigint as INTEGER.

**What a second package needs** (read on `main`)
- The workspace (`packages/*`), lint, typecheck, unit and integration tests, and both CI workflows pick it up without a change. Worktrees link each package's `node_modules`, and a workspace package is linked to the worktree's own copy (`loop/start.ts`).
- By hand, before S-1, in the specs pull request (as commit `48aa294d` did for `packages/spike`): `packages/core/package.json` (with `@factory/kernel: workspace:*` and a `typecheck` script), `tsconfig.json`, one source file (`tsc` fails on an empty include), the importer entry of `pnpm-lock.yaml`, and the component `core` in `.factory/project.yaml` (without it `fx spec check` answers `COMPONENT_UNKNOWN`). No download.
- A developer run writes `packages/core/src/**` and the predicted files outside `src/` and `test/`, but the plan checker refuses a predicted file outside `packages/core`: the two lines of `eslint.config.js` are made by hand with the rest of the skeleton (see the architecture). `fx request pr` refuses nothing particular to a second package.
- The kernel's `package.json` has no `exports` field and `packages/kernel/src/index.ts` exports one name. How the core imports the scan is a choice of the architecture step; the story that calls it predicts the kernel files it changes (a story writes its predicted files outside its component, `story/green.ts:57`).
- Proposed lists of the component: `business_logic: ["src/rules/**"]`, `io: ["src/db/**", "src/import/**", "src/cli/**"]`.
- To check at the architecture step: in the flat lint configuration a second `no-restricted-imports` block replaces the first for the same files, so the host-file restriction must be kept; a dynamic `import()` and `process.getBuiltinModule` escape that rule and need their own refusal.

**Dependency**: none. No decision record names a query library ([ADR-0068](../../../docs/decisions/ADR-0068-security-baseline.md) says "the chosen library" without choosing). The schema is small, `node:sqlite` needs no install, and the single module is the exit path if its API changes.

**Prior art**
- A state derived from a log can be discarded and rebuilt ([Event Sourcing](https://martinfowler.com/eaaDev/EventSourcing.html)): the reason for a full rescan and a disposable copy.
- A database file an agent could have written is suspect; `trusted_schema=OFF`, `cell_size_check`, no memory mapping ([SQLite security](https://www.sqlite.org/security.html)). Ways to corrupt: two names for one file, deleting `-wal`, using a connection after `fork` ([How to corrupt](https://www.sqlite.org/howtocorrupt.html)).
- WAL: all processes on one host; a WAL-reset bug is fixed in 3.51.3 ([WAL](https://www.sqlite.org/wal.html)). A deferred transaction can fail when it upgrades to a write ([transactions](https://www.sqlite.org/lang_transaction.html)).
- Link following ([CWE-59](https://cwe.mitre.org/data/definitions/59.html)).
- A linked worktree has its own `$GIT_DIR` apart from the common one ([git worktree](https://git-scm.com/docs/git-worktree)). Repository configuration can make git run commands ([git security](https://git-scm.com/docs/git#_security)).

**Threat model**
Protected: the truth of what the copy says it holds; the confidentiality of the database from agent runs; a secret from entering the database; records an agent writes in its own worktree from entering the copy.
Not protected: a process of the same user outside a sandbox, which can change the database, the list of checkouts or the record files; a forged but well-formed record in a declared checkout, which the copy takes as the files do today (the sandbox of agent runs is the layer that stops an agent there, SEC-089); an attacker who changes a path between its check and its use; an unencrypted disk (SEC-022). The copy is never an authority: no gate reads it.

| Threat | Answer, each needs a criterion |
|---|---|
| A forged or malformed record in a declared checkout | Malformed (not an object, envelope fields missing or of the wrong type, over 1 MiB): the whole import is refused and names file and line. Forged and well formed: stated limit; the copy keeps where it was seen and whether it is on main |
| A record kind the copy does not know, silently missing | The import is refused and names the file |
| Records of two projects mixed under one request id | The project, computed from the main branch, is part of each record and of its key |
| A story's worktree given as a checkout | Refused: git directory differs from the common git directory, computed, whatever its name |
| A symbolic link (checkout, `.factory`, state folder, record file, data folder, database) | Refused before reading or opening. A database with more than one hard link too |
| A line that holds a secret | The import is refused; the message names file, line and detector, never the value nor its fingerprint. Accepted false positives use the allow file of lot 3.0 |
| A database path readable by agents | Refused outside the home folder or inside a git working tree, and with wider modes (A1 finding F16) |
| A stale copy that looks fresh | The copy stores, per source, size and SHA-256 of each file and the main commit read; the status command compares them with the sources now. A failed import leaves the previous copy and records the failure, and the status says failed |
| An empty or missing source | An error, never a pass: no declared checkout, a checkout that is not there, or one with no record |
| A line half written by a running `fx` | A malformed line: refused as above; the next import takes it |
| Two imports at once | One transaction per import, `BEGIN IMMEDIATE`, with a wait time |
| Git running commands from a checkout's configuration | Git reads only, with hooks and file-system monitor switched off on the command line; only checkouts the operator listed |

**Decisions** (confirmed by the orchestrator, 2026-12-23)
- D1. Records are checked on their envelope only (the fields that become columns, per kind). Other keys stay in the stored line and are never interpreted. A closed schema per record would make the copy refuse each new field of the kernel. This reads SEC-061's "unknown keys refused" as not applying inside a state record.
- D2. A malformed line or a secret refuses the whole import, not the one record: a copy is complete or says it failed.
- D3. The files at `origin/<main branch>` of each checkout are sources too.
- D4. The data folder must be inside the home folder; tests set `HOME`.
- D5. The five hand-made files of the new package go in the specs pull request.
- R1. Request ids repeat from one project to the next and the list can hold checkouts of two projects, so the project is part of every record and of its key. It is computed, never typed. The name of the main branch is read as the kernel reads it (`repositories[0].main_branch`, `main` when absent, `packages/kernel/src/story/config.ts:59`). The company id is one fixed value. Stated limit: two repositories that declare the same project id count as one project.
- R2. A file of an unknown kind in `.factory/state` refuses the import: otherwise a new record kind of the kernel would be missing from the copy without a word. A kind that has no file yet is fine. The kinds today: amendments, corrections, gates, overrides, questions, runs, steps. `.factory/state/raw/` is a folder, not a record file.
- R3. "On main" means held by the `origin/<main branch>` of at least one declared checkout of the project. There is no fetch.
