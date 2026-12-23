---
format: 1
request: REQ-059
---
## Modules
A new package, `packages/core`, reads the state files of the declared checkouts and keeps a copy of them in one SQLite database. It has its own command entry, `node packages/core/src/cli/main.ts`, because `fx` belongs to the kernel and the kernel never imports the core. Every command starts, does its work and ends: no service.

- **Decisions** (`src/rules/**`, pure, mutated). `boundary.ts` turns text into values: command arguments, checkout list, `project.yaml`, record lines. `data-path.ts` judges the data folder and the database files. `migrations.ts` judges the list of migrations and the schema version. `copy.ts` merges the lines of all sources into records and says what an import adds and removes. `sources.ts` judges the checkouts and their state folders. `status.ts` says current, stale or failed. `compare.ts` compares two sets of lines.
- **Database** (`src/db/**`, io). `database.ts` is the data-access module: the only importer of `node:sqlite`, and it returns an object of named operations. `migrations.ts` holds the SQL text of the migrations and runs nothing. `data-folder.ts` reads the facts about a path with `lstat`, and creates the private folder and file.
- **Import** (`src/import/**`, io). `git.ts` runs read-only git. `sources.ts` reads the list, the files and the same files at `origin/<main branch>`. `importer.ts` runs one import, `status.ts` one status, `rehearsal.ts` the export and the comparison.
- **Commands** (`src/cli/main.ts`, io): the table of commands, the umask, the output and the exit codes.
- **Lint** (`lint.config.js`): the rules of the package and the refusal of a core import in the kernel, as a list of ESLint blocks that the root `eslint.config.js` spreads last.

Path of an import: open the database, note the last successful import, read every source, parse and scan every line, merge, then one short write transaction. Nothing is written before every line of every source has passed.

From the kernel, by file path (`@factory/kernel/src/<file>.ts`): `Problem` and `problem` of the spec readers, `EXIT`, `readLoopConfig` for the main branch, and the scan of lot 3.0 (`src/check/secrets.ts`). No kernel file changes.

**By hand, in the specs pull request, before S-1.** The plan checker refuses a predicted file outside `packages/core` (`PLAN_FILE_OUTSIDE_COMPONENT`), and a story may not predict a file its plan does not list. So S-1 cannot write the root `eslint.config.js`, against what the request's Notes expect. A person adds to the five files of D5:
- `packages/core/lint.config.js` holding `export default [];`, which S-1 fills;
- two lines in the root `eslint.config.js`: `import core from "./packages/core/lint.config.js";`, and `...core,` as the last entry of `tseslint.config(...)`;
- `"yaml": "2.9.1"` in the dependencies of `packages/core/package.json` and in its entry of `pnpm-lock.yaml`. The version is the kernel's, already in the lockfile, so nothing is downloaded.

## Interfaces
- `core lint blocks` — default export of `packages/core/lint.config.js`, an array of ESLint blocks. Static imports are refused with `@typescript-eslint/no-restricted-imports`, a rule id apart from the `no-restricted-imports` of the host files, which stays in force. The other refusals use `no-restricted-syntax`, in blocks that leave out `packages/*/test/integration/host/**`.
- `lint: node:sqlite` — an error in every `.ts` file of `packages/` and `scripts/` except `packages/core/src/db/database.ts` and `packages/core/test/**`, for a static import. Under `packages/`, with the same two exceptions, also for `import("node:sqlite")` and `getBuiltinModule`. In `packages/core/src/**`, also for an `import()` whose argument is not a text and for an import of `node:module`.
- `lint: kernel never imports core` — an error in `packages/kernel/**` for a static or dynamic import of `@factory/core`, of a path below it, or of a relative path into `packages/core`; the dynamic form is not looked for in the kernel's host test folder.
- `lint: parsing` — in `packages/core/src/**` except `src/rules/boundary.ts`, an error for `JSON.parse`, called or referenced, and for an import of `yaml`.
- `lint: built SQL` — in `src/db/database.ts`, an error when an argument of `prepare` or `exec` is a template with an expression, a concatenation, a call or a plain variable. A fixed text and the `sql` field of a migration pass.
- `DataPathFacts` — `{ folder: string; home: string; links: readonly string[]; gitAbove: string | null; entries: readonly { name: "folder" | "database" | "wal" | "shm"; path: string; kind: "folder" | "file" | "other"; mode: number; links: number }[] }`. `folder` and `home` as given. `links`: the parts of the path, from `/` down to the database, that are symbolic links. `gitAbove`: the nearest folder, the data folder included, that holds an entry named `.git`. An entry that does not exist is absent.
- `dataPathProblems` — `(facts: DataPathFacts, sqliteVersion: string) => Problem[]`, pure, in `src/rules/data-path.ts`. Codes: `SQLITE_TOO_OLD` (below 3.51.3, compared by number), `DATA_PATH_OUTSIDE_HOME` (not strictly below `home`, or either one not absolute and normalized: a `.` or `..` part, a doubled or a final `/`), `DATA_PATH_LINK`, `DATA_PATH_IN_GIT`, `DATA_PATH_MODE` (any group or other permission bit), `DATA_PATH_KIND` (a folder or a regular file was expected), `DATA_PATH_HARD_LINK` (a file with more than one name), `DATABASE_SIDE_FILE` (`-wal` or `-shm` without the database). Each names the path.
- `readDataPath` — `(folder: string, home: string) => DataPathFacts`, io, in `src/db/data-folder.ts`, with `lstat` only, the `-wal` and `-shm` entries before the database: a process that opens at the same moment must not see a side file without its database.
- `createPrivate` — `(folder: string) => void`, io, in `src/db/data-folder.ts`: creates the missing folders `0700`. The database file is created with the `wx` flag and mode `0600`; one that exists is left as it is.
- `openDatabase` — `(input: { folder: string; home: string; create: boolean }) => { ok: true; database: CoreDatabase } | { ok: false; problems: Problem[] }`, in `src/db/database.ts`. Order: facts, `dataPathProblems`, then with `create` the folder and file and a second check, then the open and `DatabaseSettings`. Without `create`, an absent database is `DATABASE_MISSING` and nothing is created. The file is `<folder>/factory.db`.
- `DatabaseSettings` — read back after they are set, at every open: `foreign_keys` 1, `trusted_schema` 0, `journal_mode` `wal`, `secure_delete` 1, `busy_timeout` 5000, `synchronous` 2 (FULL), `cell_size_check` 1, `mmap_size` 0; extension loading off, `defensive` on. A different value is `DATABASE_SETTING` and closes the database. The change to WAL is tried again on `database is locked` until 5 seconds have passed.
- `CoreDatabase` — the object of named operations: `settings()`, `close()`, then `migrate`, `schemaVersion`, `lastDone`, `replaceCopy`, `recordFailure`, `copyState` and `exportedLines` as the stories add them. Each operation but `settings` and `close` returns its result or `{ problems: Problem[] }` and throws no SQLite error. Each write, `recordFailure` included, runs in one `BEGIN IMMEDIATE` transaction. No field or result gives the `node:sqlite` handle or a statement, and no parameter takes SQL. An SQLite error leaves the module as a `DATABASE_FAILED` problem with the numeric SQLite code only, or as `DATABASE_BUSY` for a lock that outlived the wait.
- `Migration` — `{ readonly number: number; readonly sql: string; readonly reviewedDrop?: string }`; the list `MIGRATIONS` is in `src/db/migrations.ts`. The text of migration n ends with `PRAGMA user_version = n;`.
- `migrationProblems` — `(migrations: readonly Migration[]) => Problem[]`, pure, in `src/rules/migrations.ts`. `MIGRATION_NUMBER`: not numbered from 1 without a gap, or the text does not set its own number. `MIGRATION_DROP`: a `DROP TABLE`, or a `DROP` inside an `ALTER TABLE` with or without the word `COLUMN`, in any case and spacing, without a non-empty `reviewedDrop`, which holds the reason. `MIGRATION_TRANSACTION`: a statement that starts with `BEGIN`, `COMMIT`, `END`, `ROLLBACK`, `SAVEPOINT` or `RELEASE`, the body of a trigger excepted.
- `schemaProblems` — `(input: { version: number; tables: number; expected: number }) => Problem[]`, pure, in `src/rules/migrations.ts`. `SCHEMA_OUTDATED` (below; the message names `core migrate`), `SCHEMA_NEWER` (above), `SCHEMA_FOREIGN` (version 0 with tables: not a database of the core).
- `schemaVersion` — `() => { version: number; tables: number } | { problems: Problem[] }`, operation of `CoreDatabase`: `user_version` and the number of tables that are not SQLite's own. `expected` of `schemaProblems` is the number of the last entry of `MIGRATIONS`.
- `migrate` — `() => { from: number; to: number } | { problems: Problem[] }`, operation of `CoreDatabase`. It refuses a list with `migrationProblems` before any change. Each missing migration runs in its own `BEGIN IMMEDIATE` transaction, which reads the version again first; a migration that fails leaves the version before it. A newer or foreign database is refused, its version, tables and rows kept.
- `openCopy` — `(input: { folder: string; home: string }) => { ok: true; database: CoreDatabase } | { ok: false; problems: Problem[] }`, in `src/db/database.ts`: `openDatabase` with `create: false`, then `schemaProblems`. Every command that opens the database, `core migrate` apart, opens it with it; `core compare` opens none.
- `parseCommandLine` — `(argv: readonly string[], commands: readonly { name: string; arguments: readonly string[] }[]) => { ok: true; name: string; json: boolean; data: string | null; values: readonly string[] } | { ok: false; json: boolean; problem: Problem }`, pure, in `src/rules/boundary.ts`. Options: `--json` and `--data <folder>`, each at most once. An unknown command or option, a missing or an extra argument is `USAGE`.
- `core command` — `node packages/core/src/cli/main.ts [--json] <command> [--data <folder>]`. The default data folder is `<home>/.local/share/factory`, where `<home>` is `os.homedir()`. The umask is `077`. Exit 0: done; 1: at least one problem; 2: `USAGE`, or an unexpected error, printed as `INTERNAL` with its error code and never its message. Results go to stdout; problems go to stderr as `<path>:<line> <CODE> <message>`, without the place when there is none. With `--json`, stdout holds one document, whose `problems` list is always there, and stderr may hold human text.
- `core migrate` — the only command that creates the data folder or the database, or changes the schema. JSON: `{ from, to, problems }`.
- `checkouts.yaml` — `<data folder>/checkouts.yaml`, written by the operator: `format: 1` and `checkouts`, a list of `{ path }` with absolute paths.
- `parseCheckoutList` — `(text: string) => { ok: true; paths: readonly string[] } | { ok: false; problems: Problem[] }`, pure, in `src/rules/boundary.ts`. `LIST_INVALID`: over 1 MiB, not YAML, another format, an unknown key, a path that is not absolute and normalized. `LIST_DUPLICATE`: one path twice. `LIST_EMPTY`: no checkout. A file that is absent is `LIST_MISSING`, a symbolic link `SOURCE_LINK`.
- `parseProject` — `(text: string) => { ok: true; id: string; mainBranch: string } | { ok: false; problems: Problem[] }`, pure, in `src/rules/boundary.ts`. `id` is `project.id`, matching `^[a-z0-9][a-z0-9-]{0,63}$`, else `PROJECT_ID_INVALID`, also for a text over 1 MiB or not YAML; the other keys are the kernel's and are not read; `mainBranch` is the one of the kernel's `readLoopConfig`.
- `RecordLine` — `{ sha256: string; text: string; line: number; at: string; level: string; target: string | null }`. `sha256`: 64 lower-case hex digits of the bytes of the line without its line feed. `text`: the line as it is, never written again from its parsed value.
- `RECORD_KINDS` — `["amendments", "corrections", "gates", "overrides", "questions", "runs", "steps"]`, in `src/rules/copy.ts`; the file of a kind is `<kind>.jsonl`.
- `parseStateFile` — `(input: { kind: RecordKind; path: string; bytes: Uint8Array }) => { lines: readonly RecordLine[]; problems: Problem[] }`, pure, in `src/rules/boundary.ts`. Lines end at a line feed; a blank line is skipped, as the kernel does. `RECORD_MALFORMED` names file and line and one reason of a fixed list: over 1 MiB, not UTF-8, not JSON, not an object, `at` not exactly in the form that `toISOString()` writes, `level` not a non-empty text, `target` not a non-empty text, and for `questions` a `record` other than `question` or `answer`. An answer needs no `target`. A line that begins with a byte order mark or ends with a carriage return is not JSON. No other key is read, and no message holds text of the line or of the parser's error.
- `readGit` — `(checkout: string, args: readonly string[]) => Promise<{ code: number; stdout: Buffer }>`, io, in `src/import/git.ts`: git with `core.hooksPath=/dev/null`, `core.fsmonitor=false` and `protocol.allow=never` on the command line, `--no-replace-objects`, no `GIT_` variable of the caller, then `GIT_NO_LAZY_FETCH=1` and an empty `GIT_ALLOW_PROTOCOL` (a checkout's `protocol.<name>.allow` wins over `protocol.allow`); the output is read whole, with no size limit of the caller. Used for `show-ref`, `rev-parse`, `ls-tree` and `cat-file` only.
- `SourceFile` — `{ checkout: string; project: string; origin: "checkout" | "main"; kind: RecordKind; path: string; bytes: Buffer; size: number; sha256: string }`. `path` is the file's path, or `<checkout>@origin/<main branch>:.factory/state/<kind>.jsonl`.
- `readSources` — `(input: { folder: string }) => Promise<{ ok: true; checkouts: readonly { path: string; project: string; mainBranch: string; mainCommit: string; allow: string | undefined }[]; files: readonly SourceFile[] } | { ok: false; problems: Problem[] }>`, io, in `src/import/sources.ts`. The branch name comes from the checkout's own `.factory/project.yaml`; the project and the allow file of the scan come from the commit of `origin/<main branch>`, found once with `show-ref --verify` on the exact ref `refs/remotes/origin/<main branch>` (no revision syntax, no local branch or tag of the same name) and used for every read of it. A `SourceCheckout` is one item of `checkouts`. `MAIN_UNREADABLE`: no such commit, or no `project.yaml` in it. `MAIN_BRANCH_MISMATCH`: that `project.yaml` names another main branch. A `project.yaml` absent from the working folder is `PROJECT_ID_INVALID`. `SOURCE_UNREADABLE`: a file or folder that exists, on disk or in the commit, and cannot be read whole; only a path missing from the folder listing or from `ls-tree` is absent. `allow` is the text of `.factory/security/secret-scan-allow.yaml`, `undefined` when absent: an empty text is a malformed allow file for lot 3.0.
- `scanProblems` — `(input: { path: string; lines: readonly RecordLine[]; allow: string | undefined; env: Readonly<Record<string, string | undefined>>; today: string }) => Problem[]`, pure, in `src/rules/copy.ts`: `secretRules({ env, allowText: allow, today })` of lot 3.0, then `findSecrets` with one input `{ name: path, file: true, line, text }` per line. `RECORD_SECRET` names file, line and detector, never the value nor its fingerprint (the rule of lot 3.0: a message may be copied into a committed record; `fx check secrets --json` gives the fingerprint for an allow entry); the `SECRET_ALLOW_INVALID` problems of `secretRules` are returned as they are, so again for each file. `runImport` gives the process environment and the UTC day of the import, and reports the allow file's problems once per checkout: `path` becomes `<checkout>@origin/<main branch>:.factory/security/secret-scan-allow.yaml` and `message` starts with `<checkout>: `, since the recorded failure keeps no path. The status does the same.
- `CopyContent` — `{ checkouts: readonly CopyCheckout[]; records: readonly CopyRecord[] }`. `CopyCheckout`: `{ path: string; project: string; mainBranch: string; mainCommit: string; files: readonly { origin: "checkout" | "main"; kind: RecordKind; size: number; sha256: string }[] }`, one `files` item per source file read, empty files included. `CopyRecord`: `{ project: string; kind: RecordKind; sha256: string; text: string; at: string; level: string; target: string | null; onMain: boolean; sightings: readonly { checkout: string; origin: "checkout" | "main"; line: number }[] }`.
- `buildCopy` — `(input: { checkouts: readonly SourceCheckout[]; files: readonly { file: Omit<SourceFile, "bytes">; lines: readonly RecordLine[] }[] }) => CopyContent`, pure, in `src/rules/copy.ts`. Checkouts in the order given; one record per project, kind and `sha256`, in the order first seen, with its sightings; a line twice in one file is one sighting, at its first place. `onMain` is true when a sighting has the origin `main`; it is not stored, a reader computes it from the sightings.
- `copyChange` — `(held: readonly string[], content: CopyContent) => { added: number; removed: readonly string[]; newEpoch: boolean }`, pure, in `src/rules/copy.ts`, on the keys `<project>/<kind>/<sha256>`. `newEpoch` is true exactly when `removed` is not empty.
- `lastDone` — `() => { id: number | null } | { problems: Problem[] }`, operation of `CoreDatabase`: the id of the last `imports` row with result `done`.
- `replaceCopy` — `(input: { content: CopyContent; lastDone: number | null; at: string }) => { added: number; removed: number; epoch: string } | { superseded: true } | { problems: Problem[] }`, operation of `CoreDatabase`: one `BEGIN IMMEDIATE` transaction that adds the missing projects and records, replaces checkouts (with `main_branch` and `main_commit`), sources and sightings, deletes the records of `copyChange`'s `removed`, sets a new random epoch when `newEpoch`, and writes the `imports` row. `superseded`, with nothing written: the last successful import is no longer `lastDone`.
- `runImport` — `(input: { folder: string; home: string }) => Promise<{ ok: true; added: number; removed: number; records: number; epoch: string } | { ok: false; problems: Problem[] }>`, io, in `src/import/importer.ts`. It lists every problem of every source, not only the first. After `superseded` it reads the sources again, three readings at most, then `IMPORT_SUPERSEDED`. A refusal leaves every record, sighting and the epoch as they were.
- `core import` — runs `runImport`. JSON: `{ added, removed, records, epoch, problems }`.
- `CheckoutFacts` — `{ path: string; exists: boolean; links: readonly string[]; topLevel: string | null; gitDir: string | null; commonDir: string | null; entries: readonly { origin: "checkout" | "main"; name: string; kind: "file" | "folder" | "link" | "other" }[] }`. `links`: the parts of the checkout's path, `.factory`, `.factory/project.yaml` and `.factory/state` that are symbolic links, on disk, and `.factory` and `.factory/state` when they are links in the main commit. `entries`: the direct entries of the state folder, on disk and in the main commit.
- `sourceProblems` — `(facts: CheckoutFacts) => Problem[]`, pure, in `src/rules/sources.ts`. `SOURCE_MISSING`: no such folder, or not a git checkout. `SOURCE_LINK`: a symbolic link, on disk or in the main commit. `SOURCE_NOT_TOP`: the path is not the top of its working tree. `SOURCE_WORKTREE`: `gitDir` differs from `commonDir`. `STATE_FILE_UNKNOWN`: any entry other than a regular file of `RECORD_KINDS` and the folder `raw`, its name quoted. An absent file of a known kind is no problem.
- `SOURCE_EMPTY` — problem of `readSources` for a checkout that gives no record, neither on disk nor at main. `readSources` also applies `sourceProblems` before it reads a record file, so the import, the status and the comparison refuse the same sources.
- `recordFailure` — `(input: { at: string; problems: readonly Problem[] }) => Problem[]`, operation of `CoreDatabase`: one `imports` row with result `failed`, the number of problems, and the code and message of the first. `runImport` calls it for every refusal that comes after the database is open.
- `CopyState` — `{ epoch: string; lastImport: { at: string; result: "done" | "failed"; code: string | null; message: string | null } | null; checkouts: readonly { path: string; project: string; mainCommit: string; files: readonly { origin: "checkout" | "main"; kind: RecordKind; size: number; sha256: string }[] }[] }`, the result of the operation `copyState()`, read in one transaction (or `{ problems }`).
- `copyStatus` — `(input: { copy: CopyState; now: Omit<CopyState, "epoch" | "lastImport"> | { problems: Problem[] } }) => { state: "current" | "stale" | "failed"; reasons: Problem[] }`, pure, in `src/rules/status.ts`. `failed`: the last import failed (`COPY_IMPORT_FAILED`), or the sources cannot be read now (their problems). Else `stale`: `COPY_NEVER_IMPORTED`, `COPY_LIST_CHANGED`, `COPY_PROJECT_CHANGED`, `COPY_MAIN_MOVED`, or `COPY_FILE_CHANGED` for each file added, gone or with another size or fingerprint. Else `current`, with no reason.
- `core status` — reads `copyState()` and the sources as they are now, runs `parseStateFile` and `scanProblems` on them as an import does, and writes nothing. Their problems are problems of `now`. Exit 0 when `current`, else 1 with the reasons as problems. It prints, for each checkout, the main commit the copy read and the one `origin/<main branch>` has now. When the database cannot be opened, the state is `failed` with those problems. Without `--json`, stdout ends, in every state, with the line `With no fetch, this commit can be behind GitHub.` JSON: `{ state, epoch, lastImport, checkouts: [{ path, project, importedCommit, currentCommit }], problems }`, `null` for a commit that is not known.
- `exportedLines` — `() => readonly { project: string; kind: RecordKind; text: string }[] | { problems: Problem[] }`, operation of `CoreDatabase`, ordered by project, kind, `at`, then record id.
- `core export` — `core export <folder>`: one file per record kind that has a record, `<folder>/<project>/<kind>.jsonl`, each line as it was read and ended by a line feed. The folder must not exist (`EXPORT_EXISTS`) and obeys `dataPathProblems`; folders `0700`, files `0600`. A copy with no record is `EXPORT_EMPTY`. JSON: `{ files, lines, problems }`.
- `compareLines` — `(exported: LineSets, sources: LineSets) => Problem[]`, pure, in `src/rules/compare.ts`; `LineSets` is `ReadonlyMap<string, ReadonlySet<string>>`, from `<project>/<kind>` to the SHA-256 of its lines. `EXPORT_LINE_MISSING` and `EXPORT_LINE_EXTRA`: one per project and kind, with the number of lines and the first SHA-256 in order. `EXPORT_EMPTY`: a side with no line, also when both are empty.
- `core compare` — `core compare <folder>`: the exported files against the sources read now, without opening the database. A folder that does not exist is `EXPORT_EMPTY`. An entry of the folder that `core export` would not write is `EXPORT_FILE_UNKNOWN`, a symbolic link `SOURCE_LINK`. Exit 0 only when the two sets are equal. JSON: `{ equal, lines, problems }`.

## Data changes
A new database, `<data folder>/factory.db`; no state file and no kernel format changes. Migration 1 makes every table, all `STRICT`, with foreign keys:

| Table | Root | Columns |
|---|---|---|
| `companies` | it is the company | `id` text primary key; migration 1 inserts the one row, `local` |
| `copy` | yes | `id` always 1, `company_id`, `epoch`; one row, made by migration 1 with `lower(hex(randomblob(16)))` |
| `imports` | yes | `id` increasing and never reused, `company_id`, `at`, `result` (`done` or `failed`), `added`, `removed`, `problem_count`, `problem_code`, `problem_message` |
| `projects` | yes | `id`, `company_id`, `key` (the project id of `project.yaml`), unique together |
| `checkouts` | no | `id`, `project_id`, `path` unique, `main_branch`, `main_commit` |
| `sources` | no | `id`, `checkout_id`, `origin` (`checkout` or `main`), `kind`, `size`, `sha256`; unique on checkout, origin and kind |
| `records` | no | `id` increasing and never reused, `project_id`, `kind`, `sha256`, `line`, `at`, `level`, `target` nullable; unique on project, kind and `sha256` |
| `sightings` | no | `record_id`, `source_id`, `line_number`; primary key on the first two |

The root tables with a `company_id` are `copy`, `imports` and `projects`. Every reference is `NOT NULL`. `company_id` refers to `companies`; the importer reads it from there, so its value is written once. Whether a record is on main is computed from its sightings, not stored. An empty source file has a `sources` row and no sighting. The schema version is SQLite's `user_version`.

Two files the operator owns: `<data folder>/checkouts.yaml`, and the export folders, which hold the records in clear and are deleted by hand.

Size, measured on 2026-12-23 on a Mac: the 7,009 lines of the seven files here are read, parsed and hashed in 0.1 second, and written with four sightings each in 0.2 second.

## Stories
### S-1 — Set up packages/core and open its database safely through one data-access module
Component: core
Depends on: none
Interfaces: core lint blocks, lint: node:sqlite, lint: kernel never imports core, lint: parsing, lint: built SQL, DataPathFacts, dataPathProblems, readDataPath, createPrivate, openDatabase, DatabaseSettings, CoreDatabase
Predicted files:
- packages/core/lint.config.js
- packages/core/src/rules/data-path.ts
- packages/core/src/db/data-folder.ts
- packages/core/src/db/database.ts

### S-2 — Create the first schema with a forward-only migration command
Component: core
Depends on: S-1
Interfaces: openDatabase, CoreDatabase, Migration, migrationProblems, schemaProblems, migrate, openCopy, parseCommandLine, core command, core migrate
Predicted files:
- packages/core/src/rules/migrations.ts
- packages/core/src/rules/boundary.ts
- packages/core/src/db/migrations.ts
- packages/core/src/db/database.ts
- packages/core/src/cli/main.ts

### S-3 — Import the declared checkouts with project keys, on-main marks, secret scan and epoch
Component: core
Depends on: S-2
Interfaces: CoreDatabase, openCopy, core command, checkouts.yaml, parseCheckoutList, parseProject, RecordLine, RECORD_KINDS, parseStateFile, readGit, SourceFile, readSources, scanProblems, CopyContent, buildCopy, copyChange, replaceCopy, runImport, core import
Predicted files:
- packages/core/src/rules/boundary.ts
- packages/core/src/rules/copy.ts
- packages/core/src/import/git.ts
- packages/core/src/import/sources.ts
- packages/core/src/import/importer.ts
- packages/core/src/db/database.ts
- packages/core/src/cli/main.ts

### S-4 — Refuse unsafe or unknown sources and report whether the copy is current, stale or failed
Component: core
Depends on: S-3
Interfaces: CoreDatabase, core command, readGit, readSources, runImport, CheckoutFacts, sourceProblems, SOURCE_EMPTY, recordFailure, CopyState, copyStatus, core status
Predicted files:
- packages/core/src/rules/sources.ts
- packages/core/src/rules/status.ts
- packages/core/src/import/sources.ts
- packages/core/src/import/importer.ts
- packages/core/src/import/status.ts
- packages/core/src/db/database.ts
- packages/core/src/cli/main.ts

### S-5 — Rehearse the switch by exporting the copy and comparing it with the sources
Component: core
Depends on: S-3
Interfaces: CoreDatabase, core command, dataPathProblems, readDataPath, createPrivate, readSources, parseStateFile, exportedLines, core export, compareLines, core compare
Predicted files:
- packages/core/src/rules/compare.ts
- packages/core/src/import/rehearsal.ts
- packages/core/src/db/database.ts
- packages/core/src/cli/main.ts

## Decisions
- D-1 — One module imports `node:sqlite` and returns named operations, with no query library: what cannot get the handle cannot run SQL, and one file changes when the API or the database does (cites: P-1, ADR-0009, ADR-0068)
- D-2 — The core has its own command entry instead of new `fx` commands: `fx` would have to import the core (cites: ADR-0006, ADR-0062)
- D-3 — The core imports kernel files by path and the kernel gets no `exports` field: no kernel file changes, and `tsc` checks every name used (cites: ADR-0038, CODE-001)
- D-4 — The lint rules live in `packages/core/lint.config.js`, which the root configuration spreads: a story of the core can write it, and it still governs kernel files (cites: CODE-001, ADR-0068)
- D-5 — Static imports are refused with `@typescript-eslint/no-restricted-imports`: a second block of `no-restricted-imports` would replace the host-file refusal, a different rule id does not (cites: CODE-001)
- D-6 — Tests of the core may import `node:sqlite`: they build an old, foreign or damaged database and read what is stored, which the module must not offer (cites: TST-004, ADR-0068)
- D-7 — The check of a path is a pure function on facts read with `lstat`, made before the open because opening follows a link; every part of the path counts, not only the last (cites: CODE-004, ADR-0068)
- D-8 — A path that is too open or linked is refused, never repaired: someone may already have read or replaced the file (cites: ADR-0068, CODE-002)
- D-9 — After the open, the core never opens the database file with `node:fs`: closing such a descriptor drops SQLite's locks in the same process (cites: P-1)
- D-10 — The settings are read back after they are set, because SQLite ignores a setting it does not know without an error (cites: ADR-0068)
- D-11 — The change to WAL is tried again while the database is locked: `busy_timeout` does not cover it. Of 120 processes, three at a time on a new file, 19 failed without the retry and none with it (cites: ADR-0068, TST-005)
- D-12 — The schema version is `user_version`, set inside the transaction of its migration: it can be read before any table exists, and version and tables cannot disagree (cites: ADR-0068)
- D-13 — Migration 1 makes every table of this request, so S-3 to S-5 change no schema (cites: ADR-0062, ADR-0036)
- D-14 — The epoch is a random value, not a counter: a database made again must not give a value already used (cites: ADR-0062)
- D-15 — The sources are read before the write transaction, which then refuses to write when another import ended meanwhile: the transaction stays short, and an older reading cannot delete the records of a newer one (cites: ADR-0068, ADR-0062)
- D-16 — An import replaces checkouts, sources and sightings, and keeps the rows of records still held: a full rescan with record ids that stay the same for lot 3.2 (cites: ADR-0062)
- D-17 — The key is the SHA-256 of the bytes of the line, and the stored line is those bytes: a record written again from its parsed value could differ and break the comparison (cites: ADR-0062)
- D-18 — Only `at`, `level`, `target` and the `record` of a question are read; a later lot that needs another column adds it by a migration (cites: ADR-0062, ADR-0068)
- D-19 — `JSON.parse` and `yaml` stay in one pure module that answers with fixed reasons: the message of a `JSON.parse` error quotes the text it read, so a record (cites: ADR-0068, CODE-004)
- D-20 — The checkout list is YAML, as the other files a person writes for the factory, and lies in the data folder, private and outside git (cites: ADR-0054, ADR-0068)
- D-21 — The project and the scan's allow file are read at the main commit: a value changed only in a working folder neither moves records to another project nor lets a secret pass (cites: ADR-0062, ADR-0068)
- D-22 — The core has its own git runner instead of the kernel's, which keeps the repository's hooks folder in force and opens story worktrees; `protocol.allow=never` also stops the hidden fetch of a partial clone (cites: ADR-0062, ADR-0068)
- D-23 — Any unknown entry of the state folder refuses the import, whatever its extension: a new kind of record could have any name (cites: ADR-0062, CODE-002)
- D-24 — A worktree is told from its git directories, not from its name (cites: ADR-0062)
- D-25 — The status is computed at each call and stored nowhere; what cannot be read now is `failed`, never `current` (cites: ADR-0062, CODE-002)
- D-26 — The export has one folder per project, because two projects can hold the same request id (cites: ADR-0062)
- D-27 — The comparison reads the files again and does not open the database, so an error of the importer or of the export cannot hide itself (cites: ADR-0062)
- D-28 — Unit tests prove the functions of `src/rules`; integration tests prove the open, two processes at once (open in S-1, `core migrate` in S-2, `core import` in S-3), git and the commands (cites: TST-004, TST-005, CODE-004)
- D-29 — The main commit is found by the exact ref name: `origin/<branch>` as a revision would take a tag or a local branch of the same name first (cites: ADR-0062, ADR-0068)

## Risks
- **The hand-made files.** Without the stub `lint.config.js` and the two lines of the root `eslint.config.js`, the lint criteria of S-1 cannot pass; without `yaml` in the package, S-3 cannot parse the list. The two lines and the rule ids above were tried on a copy of the repository on 2026-12-23: the `node:sqlite`, `getBuiltinModule`, `JSON.parse`, built SQL, kernel import (static and dynamic) and host-file refusals all reported. A first selector missed the dynamic import of a relative path, so that form needs its own case in the tests.
- **The scan of lot 3.0.** `scanProblems` calls `secretRules` and `findSecrets` of `packages/kernel/src/check/secrets.ts` (REQ-057). Their code was read on 2026-12-23 at the integration tip `b1328354`, before its merge: the signatures are the ones above. A change of them by REQ-057's review is a change of the specs.
- **S-3 without S-4.** Between the two, an import reads only the files it knows and does not refuse an unknown one, a link or a worktree. Both reach `main` in one pull request; nobody runs `core import` before S-4 has landed.
- **S-4 and S-5 change the same files** (`database.ts`, `main.ts`) and do not depend on each other. They run one after the other.
- **An allowed false positive waits for main.** The allow file is read at `origin/<main branch>`: a new entry counts once it is merged and fetched. Until then the import is refused and the status says failed.
- **The branch name comes from the working folder.** A changed `project.yaml` can name another branch of origin; `MAIN_BRANCH_MISMATCH` catches it unless that branch says the same. This is the forged checkout the request states as a limit.
- **Failures that are not recorded.** When the data folder is unsafe, the schema is not the expected one or the database stays locked, the import cannot write its failure: it exits 1, and the status command meets the same obstacle or still shows the previous import.
- **The rehearsal proves the set of lines, not their order.** The export is ordered by time, the kernel reads some files by position (`liveSteps`, the last record of a target). W4 decides the order before the switch.
- **The epoch and the record ids cover the presence of records only.** `onMain` and the sightings can change at any import: a reader of lot 3.2 reads them again after each `imports` row.
- **A database file is never restored.** A restored copy gives used ids to other records under the same epoch: delete it and import again.
- **A branch switch in a declared checkout removes records** that are not on main, and so changes the epoch.
- **Checkouts of one repository at different main commits** can give two project ids until all have fetched, after the id changes on main.
- **`origin/<main branch>` can be a symbolic ref** made by someone who can write `.git`: the same-user limit of the request.
- **What `current` does not say.** It compares the sources with what the copy says it read, not with the stored rows: `core export` then `core compare` checks those. After `IMPORT_SUPERSEDED`, or a slow import that fails after a newer one succeeded, the status says `failed` on a good copy. A failure that cannot be recorded leaves the previous result; the sources are still read.
- **A stray file stops the import.** Finder's `.DS_Store` in `.factory/state` is an unknown entry too. The message names it, and the operator deletes it.
- **`node:sqlite` is a release candidate.** An unknown option of its constructor is ignored without an error (measured on Node 26.14.0), which is why the settings are read back. Two are not: extension loading and `defensive` have no setting to read.
- **A home folder that is a git working tree** (dotfiles) leaves no valid data folder: the core refuses, and no option overrides it.
- **Temporary folders on macOS** are reached through a symbolic link (`/var`, `/tmp`): tests build `HOME` from the real path.
- **`fx spec check` needs the component.** On a tree without `core` in `.factory/project.yaml` it answers `COMPONENT_UNKNOWN` for the request and for each story of this plan.
- **Documentation outside the component.** The commands, `checkouts.yaml`, the limit of a status without a fetch, and making the database again are described in `docs/kernel/` or a new page by a person, in the request's pull request.
