import { closeSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { dataPathProblems, type DataPathFacts } from "../rules/data-path.ts";
import {
  defensiveProblems,
  fileSystemProblem,
  missingDatabase,
  oneByteProblems,
  retriesLock,
  settingProblems,
  sqliteProblem,
  type Settings,
} from "../rules/database-open.ts";
import { latestVersion, migrationProblems, migrationStep, schemaProblems, type Schema } from "../rules/migrations.ts";
import { createPrivate, DATABASE_FILE, readDataPath, sizeOf } from "./data-folder.ts";
import { MIGRATIONS } from "./migrations.ts";

export interface OpenOptions {
  readonly folder: string;
  readonly home: string;
  readonly create: boolean;
}

export type MigrateResult = { readonly from: number; readonly to: number } | { readonly problems: readonly Problem[] };

export interface CoreDatabase {
  settings(): Settings;
  schemaVersion(): Schema;
  migrate(): MigrateResult;
  close(): Problem[];
}

export type OpenResult =
  | { readonly ok: true; readonly database: CoreDatabase }
  | { readonly ok: false; readonly problems: readonly Problem[] };

const RETRY_PAUSE_MS = 20;

// journal_mode comes right after the wait is set: it is the first statement that needs a lock.
const SET_SETTINGS = [
  { sql: "PRAGMA busy_timeout = 5000" },
  { sql: "PRAGMA journal_mode = wal" },
  { sql: "PRAGMA trusted_schema = 0" },
  { sql: "PRAGMA cell_size_check = 1" },
  { sql: "PRAGMA mmap_size = 0" },
  { sql: "PRAGMA synchronous = 2" },
  { sql: "PRAGMA secure_delete = 1" },
  { sql: "PRAGMA foreign_keys = 1" },
];

const READ_SETTINGS = {
  foreign_keys: { sql: "PRAGMA foreign_keys" },
  trusted_schema: { sql: "PRAGMA trusted_schema" },
  journal_mode: { sql: "PRAGMA journal_mode" },
  secure_delete: { sql: "PRAGMA secure_delete" },
  busy_timeout: { sql: "PRAGMA busy_timeout" },
  synchronous: { sql: "PRAGMA synchronous" },
  cell_size_check: { sql: "PRAGMA cell_size_check" },
  mmap_size: { sql: "PRAGMA mmap_size" },
};

function sqliteCodeOf(error: unknown): number | undefined {
  return error instanceof Error && "errcode" in error && typeof error.errcode === "number" ? error.errcode : undefined;
}

function failureOf(error: unknown, path: string): Problem {
  const sqliteCode = sqliteCodeOf(error);
  if (sqliteCode !== undefined) return sqliteProblem(sqliteCode, path);
  if (error instanceof Error && "code" in error && typeof error.code === "string") return fileSystemProblem(error.code, path);
  throw error;
}

/** Runs a statement, again while another connection holds the lock and the wait is not over. */
function runWaiting(database: DatabaseSync, statement: { readonly sql: string }): void {
  const start = performance.now();
  for (;;) {
    try {
      database.prepare(statement.sql).get();
      return;
    } catch (error) {
      const sqliteCode = sqliteCodeOf(error);
      if (sqliteCode === undefined || !retriesLock(sqliteCode, performance.now() - start)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RETRY_PAUSE_MS);
    }
  }
}

function readSettings(database: DatabaseSync): Settings {
  const values = Object.entries(READ_SETTINGS).map(([name, statement]) => {
    const row = database.prepare(statement.sql).get();
    return [name, row === undefined ? undefined : Object.values(row)[0]];
  });
  // settingProblems refuses any value that is not the required one, so a database that opens holds these types.
  return Object.fromEntries(values) as Settings;
}

function readWritableSchema(database: DatabaseSync): unknown {
  database.prepare("PRAGMA writable_schema = 1").get();
  return database.prepare("PRAGMA writable_schema").get()?.["writable_schema"];
}

// One statement, so that a migration of another process cannot fall between the two values.
const READ_SCHEMA = {
  sql: `SELECT user_version AS version,
    (SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite!_%' ESCAPE '!') AS tables
    FROM pragma_user_version`,
};

function readSchema(database: DatabaseSync): Schema {
  const row = database.prepare(READ_SCHEMA.sql).get();
  return { version: Number(row?.["version"]), tables: Number(row?.["tables"]) };
}

/** Each missing migration in its own transaction, which reads the version again before it writes. */
function runMigrations(database: DatabaseSync, path: string): MigrateResult {
  const listProblems = migrationProblems(MIGRATIONS);
  if (listProblems.length > 0) return { problems: listProblems };
  try {
    let from: number | undefined;
    for (;;) {
      database.exec("BEGIN IMMEDIATE");
      const schema = readSchema(database);
      from ??= schema.version;
      const step = migrationStep(schema, MIGRATIONS);
      if (!step.ok) return { problems: step.problems.map((problem) => ({ ...problem, path })) };
      if (step.next === undefined) return { from, to: schema.version };
      database.exec(step.next.sql);
      database.exec("COMMIT");
    }
  } catch (error) {
    return { problems: [failureOf(error, path)] };
  } finally {
    if (database.isTransaction) database.exec("ROLLBACK");
  }
}

function coreDatabase(database: DatabaseSync, settings: Settings, path: string): CoreDatabase {
  return {
    settings: () => ({ ...settings }),
    schemaVersion: () => readSchema(database),
    migrate: () => runMigrations(database, path),
    close: () => {
      try {
        if (database.isOpen) database.close();
        return [];
      } catch (error) {
        return [failureOf(error, path)];
      }
    },
  };
}

function connect(path: string): OpenResult {
  const database = new DatabaseSync(path, { allowExtension: false, defensive: true });
  let kept = false;
  try {
    for (const statement of SET_SETTINGS) runWaiting(database, statement);
    const settings = readSettings(database);
    const problems = [...settingProblems(settings, path), ...defensiveProblems(readWritableSchema(database), path)];
    if (problems.length > 0) return { ok: false, problems };
    kept = true;
    return { ok: true, database: coreDatabase(database, settings, path) };
  } finally {
    if (!kept) database.close();
  }
}

/** Creates the database file if it is absent; an existing one is not opened, which would drop its locks on close. */
function createDatabaseFile(path: string): void {
  try {
    closeSync(openSync(path, "wx", 0o600));
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
  }
}

function checkedFacts(folder: string, home: string): { facts: DataPathFacts; problems: Problem[] } {
  const facts = readDataPath(folder, home);
  return { facts, problems: dataPathProblems(facts, process.versions["sqlite"] ?? "0") };
}

export function openDatabase({ folder, home, create }: OpenOptions): OpenResult {
  const path = `${folder}/${DATABASE_FILE}`;
  try {
    let checked = checkedFacts(folder, home);
    if (create && checked.problems.length === 0) {
      createPrivate(folder);
      createDatabaseFile(path);
      checked = checkedFacts(folder, home);
    }
    if (checked.problems.length > 0) return { ok: false, problems: checked.problems };
    if (!checked.facts.entries.some((entry) => entry.name === "database")) {
      return { ok: false, problems: [missingDatabase(path)] };
    }
    const oneByte = oneByteProblems(sizeOf(path), path);
    return oneByte.length > 0 ? { ok: false, problems: oneByte } : connect(path);
  } catch (error) {
    return { ok: false, problems: [failureOf(error, path)] };
  }
}

/** Opens an existing database whose schema is the one of this program; it creates nothing. */
export function openCopy({ folder, home }: Omit<OpenOptions, "create">): OpenResult {
  const result = openDatabase({ folder, home, create: false });
  if (!result.ok) return result;
  const path = `${folder}/${DATABASE_FILE}`;
  let kept = false;
  try {
    const problems = schemaProblems({ ...result.database.schemaVersion(), expected: latestVersion(MIGRATIONS) });
    if (problems.length > 0) return { ok: false, problems: problems.map((problem) => ({ ...problem, path })) };
    kept = true;
    return result;
  } catch (error) {
    return { ok: false, problems: [failureOf(error, path)] };
  } finally {
    if (!kept) result.database.close();
  }
}
