import type { Problem } from "@factory/kernel/src/spec/read.ts";

export const BUSY_WAIT_MS = 5000;

export interface Settings {
  readonly foreign_keys: number;
  readonly trusted_schema: number;
  readonly journal_mode: string;
  readonly secure_delete: number;
  readonly busy_timeout: number;
  readonly synchronous: number;
  readonly cell_size_check: number;
  readonly mmap_size: number;
}

export const REQUIRED_SETTINGS: Settings = {
  foreign_keys: 1,
  trusted_schema: 0,
  journal_mode: "wal",
  secure_delete: 1,
  busy_timeout: BUSY_WAIT_MS,
  synchronous: 2,
  cell_size_check: 1,
  mmap_size: 0,
};

export function settingProblems(readBack: Readonly<Record<keyof Settings, unknown>>, path: string): Problem[] {
  return Object.entries(REQUIRED_SETTINGS)
    .filter(([name, required]) => readBack[name as keyof Settings] !== required)
    .map(([name, required]) => settingProblem(name, String(required), path));
}

function settingProblem(name: string, required: string, path: string): Problem {
  return { code: "DATABASE_SETTING", message: `the setting ${name} is not ${required}`, line: 1, path };
}

/** `defensive` cannot be read; in defensive mode `writable_schema` stays 0 when it is set. */
export function defensiveProblems(writableSchema: unknown, path: string): Problem[] {
  return writableSchema === 0 ? [] : [settingProblem("defensive", "on", path)];
}

/** SQLite takes a file of one byte for an empty database and would overwrite it. */
export function oneByteProblems(size: number, path: string): Problem[] {
  const SQLITE_NOTADB = 26;
  return size === 1 ? [sqliteProblem(SQLITE_NOTADB, path)] : [];
}

export function missingDatabase(path: string): Problem {
  return { code: "DATABASE_MISSING", message: `there is no database at ${path}`, line: 1, path };
}

// The primary result code is the low byte: 5 is SQLITE_BUSY, 6 is SQLITE_LOCKED.
function isLock(sqliteCode: number): boolean {
  return [5, 6].includes(sqliteCode & 0xff);
}

export function retriesLock(sqliteCode: number, elapsedMs: number): boolean {
  return isLock(sqliteCode) && elapsedMs < BUSY_WAIT_MS;
}

/** A lock held on the file of the server is that of another server. */
export function serverRunning(sqliteCode: number, path: string): Problem | null {
  return isLock(sqliteCode) ? { code: "SERVER_RUNNING", message: `another server holds ${path}`, line: 1, path } : null;
}

/** Holds the numeric code only: SQLite's text may hold data or SQL. */
export function sqliteProblem(sqliteCode: number, path: string): Problem {
  const code = isLock(sqliteCode) ? "DATABASE_BUSY" : "DATABASE_FAILED";
  return { code, message: `SQLite failed with code ${String(sqliteCode)}`, line: 1, path };
}

export function fileSystemProblem(errorCode: string, path: string): Problem {
  return { code: "DATA_PATH_FAILED", message: `the file system failed with ${errorCode}`, line: 1, path };
}
