import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openCopy } from "../../../src/db/database.ts";
import type { migrationProblems } from "../../../src/rules/migrations.ts";

interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface MigrateDocument {
  readonly from: number | null;
  readonly to: number | null;
  readonly problems: readonly Problem[];
}

const MAIN = join(import.meta.dirname, "..", "..", "..", "src", "cli", "main.ts");
/** The tables of every migration with their columns, in alphabetical order. */
const TABLES: Readonly<Record<string, readonly string[]>> = {
  checkouts: ["id", "main_branch", "main_commit", "path", "project_id"],
  companies: ["id"],
  copy: ["company_id", "epoch", "id", "last_event"],
  events: ["at", "company_id", "kind", "n", "project_id", "record_id", "request", "story"],
  imports: ["added", "at", "company_id", "id", "problem_code", "problem_count", "problem_message", "removed", "result"],
  live_runs: [
    "agent",
    "checkout",
    "company_id",
    "id",
    "name",
    "pid",
    "process_start",
    "project_id",
    "runner",
    "seen_at",
    "started_at",
    "step",
    "target",
    "time_limit_ms",
  ],
  projects: ["company_id", "id", "key"],
  records: ["at", "id", "kind", "level", "line", "project_id", "sha256", "target"],
  sightings: ["line_number", "record_id", "source_id"],
  sources: ["checkout_id", "id", "kind", "origin", "sha256", "size"],
};
const ROOTS = ["copy", "imports", "projects"];
const AT = "2026-01-02T03:04:05.678Z";

const homes: string[] = [];

/** A fresh empty home, by its real path: the temporary folder of macOS is reached through a symbolic link. */
function newHome(): string {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "core-home-")));
  homes.push(home);
  return home;
}

function databaseOf(home: string): string {
  return join(home, ".local", "share", "factory", "factory.db");
}

/** Runs the command entry with this home. */
async function core(home: string, ...args: readonly string[]): Promise<Run> {
  const child = spawn(process.execPath, [MAIN, ...args], { env: { ...process.env, HOME: home }, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  await once(child, "close");
  return { status: child.exitCode, stdout, stderr };
}

function documentOf(run: Run): MigrateDocument {
  try {
    return JSON.parse(run.stdout) as MigrateDocument;
  } catch {
    throw new Error(`stdout is not one JSON document: ${run.stdout}\n${run.stderr}`);
  }
}

function codesOf(problems: readonly Problem[]): string[] {
  return problems.map((problem) => problem.code);
}

/** Works on a database with a connection of the test. */
function withDatabase<T>(file: string, work: (database: DatabaseSync) => T): T {
  const database = new DatabaseSync(file);
  try {
    return work(database);
  } finally {
    database.close();
  }
}

/** Makes a private database file in a private folder and runs `sql` in it. */
function buildDatabase(file: string, sql: string): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, "", { mode: 0o600 });
  withDatabase(file, (database) => {
    database.exec(sql);
  });
}

/** Everything the database holds that a refused migration must keep: its version, its objects and their rows. */
function contentOf(file: string): unknown {
  return withDatabase(file, (database) => {
    const objects = database.prepare("SELECT type, name, sql FROM sqlite_schema ORDER BY name").all();
    const rows = objects
      .filter((object) => object["type"] !== "index")
      .map((object) => database.prepare(`SELECT * FROM "${String(object["name"])}"`).all());
    return { version: versionOf(database), objects, rows };
  });
}

function versionOf(database: DatabaseSync): unknown {
  return database.prepare("PRAGMA user_version").get()?.["user_version"];
}

function countOf(database: DatabaseSync, table: string): unknown {
  return database.prepare(`SELECT count(*) AS n FROM "${table}"`).get()?.["n"];
}

function epochOf(file: string): string {
  return withDatabase(file, (database) => {
    const rows = database.prepare("SELECT id, epoch FROM copy").all();
    expect(rows.map((row) => row["id"])).toEqual([1]);
    return String(rows[0]?.["epoch"]);
  });
}

/** The names of the program's own tables, and whether each is STRICT. */
function tablesOf(database: DatabaseSync): { name: string; strict: boolean }[] {
  return database
    .prepare("SELECT name, strict FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name")
    .all()
    .map((row) => ({ name: String(row["name"]), strict: row["strict"] === 1 }));
}

function columnsOf(database: DatabaseSync, table: string): { name: string; required: boolean }[] {
  return database
    .prepare('SELECT name, "notnull" AS required FROM pragma_table_info(?) ORDER BY name')
    .all(table)
    .map((row) => ({ name: String(row["name"]), required: row["required"] === 1 }));
}

/** The foreign keys of a table: the column, the table it refers to, and whether the column is NOT NULL. */
function referencesOf(database: DatabaseSync, table: string): { column: string; to: string; required: boolean }[] {
  const required = new Set(columnsOf(database, table).filter((column) => column.required).map((column) => column.name));
  return database
    .prepare('SELECT "from" AS "column", "table" AS "to" FROM pragma_foreign_key_list(?)')
    .all(table)
    .map((row) => ({ column: String(row["column"]), to: String(row["to"]), required: required.has(String(row["column"])) }));
}

/** The nullable references as `<table>.<column>`, but the only one accepted: an event of kind `copy` has no record. */
function nullableReferencesOf(database: DatabaseSync): string[] {
  return tablesOf(database)
    .flatMap(({ name }) => referencesOf(database, name).filter((key) => !key.required).map((key) => `${name}.${key.column}`))
    .filter((reference) => reference !== "events.record_id");
}

function insert(database: DatabaseSync, table: string, row: Readonly<Record<string, SQLInputValue>>): number {
  const names = Object.keys(row);
  const sql = `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`;
  return Number(database.prepare(sql).run(...Object.values(row)).lastInsertRowid);
}

/** The primary SQLite code of a refused insert (19 is SQLITE_CONSTRAINT), or null when the row went in. */
function insertCode(database: DatabaseSync, table: string, row: Readonly<Record<string, SQLInputValue>>): number | null {
  try {
    insert(database, table, row);
    return null;
  } catch (error) {
    return (error as { errcode: number }).errcode & 0xff;
  }
}

/** Runs `migrate()` with this list in place of `MIGRATIONS`, on a new database. */
async function migrateWith(file: string, home: string, list: Parameters<typeof migrationProblems>[0]): Promise<{ codes: readonly string[]; schema: unknown }> {
  vi.resetModules();
  vi.doMock("../../../src/db/migrations.ts", () => ({ MIGRATIONS: list }));
  try {
    const fresh = await import("../../../src/db/database.ts");
    const result = fresh.openDatabase({ folder: dirname(file), home, create: true });
    if (!result.ok) throw new Error(`the open was refused: ${JSON.stringify(result.problems)}`);
    try {
      const migrated = result.database.migrate();
      return { codes: "problems" in migrated ? codesOf(migrated.problems) : [], schema: result.database.schemaVersion() };
    } finally {
      result.database.close();
    }
  } finally {
    vi.doUnmock("../../../src/db/migrations.ts");
    vi.resetModules();
  }
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-059/S-2 core migrate", () => {
  it("REQ-059/S-2/AC-3 the first run creates the schema, a second changes nothing, a new database has another epoch", async () => {
    const home = newHome();
    const file = databaseOf(home);
    const first = await core(home, "--json", "migrate");
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout.trim()).toBe('{"from":0,"to":3,"problems":[]}');
    withDatabase(file, (database) => {
      expect(versionOf(database)).toBe(3);
      expect(tablesOf(database)).toEqual(Object.keys(TABLES).map((name) => ({ name, strict: true })));
      for (const [table, columns] of Object.entries(TABLES)) expect(columnsOf(database, table).map((column) => column.name), table).toEqual(columns);
      expect(database.prepare("SELECT id FROM companies").all().map((row) => row["id"])).toEqual(["local"]);
    });
    const epoch = epochOf(file);
    expect(epoch).toMatch(/^[0-9a-f]{32}$/);

    const second = await core(home, "--json", "migrate");
    expect(second.status).toBe(0);
    expect(documentOf(second)).toEqual({ from: 3, to: 3, problems: [] });
    expect(epochOf(file)).toBe(epoch);

    for (const path of [file, `${file}-wal`, `${file}-shm`]) rmSync(path, { force: true });
    expect((await core(home, "migrate")).status).toBe(0);
    expect(epochOf(file)).toMatch(/^[0-9a-f]{32}$/);
    expect(epochOf(file)).not.toBe(epoch);
  });

  it("REQ-059/S-2/AC-3 the tables refuse a second row for one key and a value outside its list, and never reuse an id", async () => {
    const home = newHome();
    expect((await core(home, "migrate")).status).toBe(0);
    withDatabase(databaseOf(home), (database) => {
      const project = { company_id: "local", key: "alpha" };
      const projectId = insert(database, "projects", project);
      const checkout = { project_id: projectId, path: "/a", main_branch: "main", main_commit: "a".repeat(40) };
      const checkoutId = insert(database, "checkouts", checkout);
      const source = { checkout_id: checkoutId, origin: "main", kind: "steps", size: 2, sha256: "b".repeat(64) };
      const sourceId = insert(database, "sources", source);
      insert(database, "sources", { ...source, origin: "checkout" });
      const record = { project_id: projectId, kind: "steps", sha256: "c".repeat(64), line: "{}", at: AT, level: "story", target: null };
      const recordId = insert(database, "records", record);
      const sighting = { record_id: recordId, source_id: sourceId, line_number: 1 };
      insert(database, "sightings", sighting);
      const done = { company_id: "local", at: AT, result: "done", added: 1, removed: 0, problem_count: 0, problem_code: null, problem_message: null };
      const importId = insert(database, "imports", done);

      expect(insertCode(database, "projects", project), "a project twice").toBe(19);
      expect(insertCode(database, "checkouts", checkout), "a path twice").toBe(19);
      expect(insertCode(database, "sources", source), "a source twice").toBe(19);
      expect(insertCode(database, "sources", { ...source, kind: "runs", origin: "remote" }), "an unknown origin").toBe(19);
      expect(insertCode(database, "records", record), "a record twice").toBe(19);
      expect(insertCode(database, "sightings", { ...sighting, line_number: 2 }), "a sighting twice").toBe(19);
      expect(insertCode(database, "imports", { ...done, result: "maybe" }), "an unknown result").toBe(19);
      expect(insertCode(database, "copy", { id: 2, company_id: "local", epoch: "d".repeat(32) }), "a second copy").toBe(19);

      database.exec("DELETE FROM sightings; DELETE FROM records; DELETE FROM imports;");
      expect(insert(database, "records", record)).toBeGreaterThan(recordId);
      expect(insert(database, "imports", done)).toBeGreaterThan(importId);
    });
  });

  it("REQ-059/S-2/AC-4 two processes that migrate an empty home at once both succeed", async () => {
    // Several rounds: one start may not overlap.
    for (let round = 0; round < 5; round += 1) {
      const home = newHome();
      const runs = await Promise.all([core(home, "--json", "migrate"), core(home, "--json", "migrate")]);
      expect(runs.map((run) => run.status), runs.map((run) => run.stdout + run.stderr).join("\n")).toEqual([0, 0]);
      expect(runs.map((run) => documentOf(run).to)).toEqual([3, 3]);
      withDatabase(databaseOf(home), (database) => {
        expect([versionOf(database), countOf(database, "companies"), countOf(database, "copy")]).toEqual([3, 1, 1]);
      });
    }
  });

  it("REQ-059/S-2/AC-4 two processes that both saw version 0 before they got the lock both succeed", async () => {
    const home = newHome();
    const file = databaseOf(home);
    buildDatabase(file, "PRAGMA journal_mode = wal;");
    const holder = new DatabaseSync(file);
    try {
      // The test holds the write lock while both start: they read version 0, then wait. This is shorter than their 5 second wait.
      holder.exec("BEGIN IMMEDIATE");
      const started = [core(home, "--json", "migrate"), core(home, "--json", "migrate")];
      await delay(1_500);
      holder.exec("COMMIT");
      const runs = await Promise.all(started);
      expect(runs.map((run) => run.status), runs.map((run) => run.stdout + run.stderr).join("\n")).toEqual([0, 0]);
      expect([versionOf(holder), countOf(holder, "companies"), countOf(holder, "copy")]).toEqual([3, 1, 1]);
    } finally {
      holder.close();
    }
  });

  it("REQ-059/S-2/AC-5 a newer, a foreign and a blocked database are refused and keep their version, objects and rows", async () => {
    const cases = [
      { folder: "newer", code: "SCHEMA_NEWER", sql: "CREATE TABLE later (id INTEGER); INSERT INTO later VALUES (7); PRAGMA user_version = 4;" },
      { folder: "foreign", code: "SCHEMA_FOREIGN", sql: "CREATE TABLE notes (text TEXT); INSERT INTO notes VALUES ('kept');" },
      { folder: "blocked", code: "DATABASE_FAILED", sql: "CREATE VIEW companies AS SELECT 1 AS id;" },
    ];
    const home = newHome();
    for (const { folder, code, sql } of cases) {
      const file = join(home, folder, "factory.db");
      buildDatabase(file, sql);
      const before = contentOf(file);

      const json = await core(home, "--json", "migrate", "--data", join(home, folder));
      const { from, to, problems } = documentOf(json);
      expect(codesOf(problems), folder).toEqual([code]);
      expect([from, to], folder).toEqual([null, null]);
      expect(json.status, folder).toBe(1);

      const text = await core(home, "migrate", "--data", join(home, folder));
      expect(text.status, folder).toBe(1);
      expect(text.stderr, folder).toMatch(new RegExp(`^(?:\\S+:\\d+ )?${code} \\S`, "m"));

      if (code === "DATABASE_FAILED") {
        expect(json.stdout + json.stderr + text.stdout + text.stderr).not.toMatch(/companies|create (?:table|view)|insert into|select /i);
      }
      expect(contentOf(file), folder).toEqual(before);
    }
    // --data was followed: the default folder was not made.
    expect(readdirSync(home).sort()).toEqual(["blocked", "foreign", "newer"]);

    // A version below 0 is never one of ours. The story names no code for it: any refusal of the schema will do.
    const other = newHome();
    const negative = join(other, "negative", "factory.db");
    buildDatabase(negative, "CREATE TABLE notes (text TEXT); INSERT INTO notes VALUES ('kept'); PRAGMA user_version = -1;");
    const before = contentOf(negative);
    const run = await core(other, "--json", "migrate", "--data", dirname(negative));
    const { from, to, problems } = documentOf(run);
    expect(codesOf(problems).join(" "), "a negative version").toMatch(/^SCHEMA_[A-Z]+$/);
    expect([run.status, from, to], "a negative version").toEqual([1, null, null]);
    expect(contentOf(negative), "a negative version").toEqual(before);
  });

  it("REQ-059/S-2/AC-5 openCopy refuses an empty and an absent database and creates nothing, and an unknown command is USAGE", async () => {
    const home = newHome();
    const empty = join(home, "empty");
    const absent = join(home, "absent");
    buildDatabase(join(empty, "factory.db"), "");
    mkdirSync(absent, { mode: 0o700 });
    const codes = [empty, absent].map((folder) => {
      const result = openCopy({ folder, home });
      if (!result.ok) return codesOf(result.problems);
      result.database.close();
      return [];
    });
    expect(codes).toEqual([["SCHEMA_OUTDATED"], ["DATABASE_MISSING"]]);
    expect(contentOf(join(empty, "factory.db"))).toEqual({ version: 0, objects: [], rows: [] });
    expect(readdirSync(absent)).toEqual([]);

    const text = await core(home, "frobnicate");
    expect(text.status).toBe(2);
    expect(text.stdout).toBe("");
    expect(text.stderr).toMatch(/^USAGE \S/m);
    const json = await core(home, "--json", "frobnicate");
    expect(json.status).toBe(2);
    expect(codesOf(documentOf(json).problems)).toEqual(["USAGE"]);
    expect(readdirSync(home).sort()).toEqual(["absent", "empty"]);

    // A home longer than a path may be makes os.homedir() throw: the unexpected error.
    const refusals = [
      { code: "USAGE", run: await core(home, "--json", "migrate", "extra") },
      { code: "INTERNAL", run: await core(`/${"x".repeat(5_000)}`, "--json", "migrate") },
    ];
    for (const { code, run } of refusals) {
      const { from, to, problems } = documentOf(run);
      expect([run.status, ...codesOf(problems)], code).toEqual([2, code]);
      expect([from, to], code).toEqual([null, null]);
    }
  });

  it("REQ-059/S-2/AC-5 a migration that fails leaves the version before it, and a refused list changes nothing", async () => {
    const first = { number: 1, sql: "CREATE TABLE first (id INTEGER PRIMARY KEY) STRICT;\nPRAGMA user_version = 1;" };
    const failing = { number: 2, sql: "CREATE TABLE half (id INTEGER PRIMARY KEY) STRICT;\nINSERT INTO nowhere VALUES (1);\nPRAGMA user_version = 2;" };
    const dropping = { number: 2, sql: "DROP TABLE first;\nPRAGMA user_version = 2;" };
    const home = newHome();

    const stopped = join(home, "stopped", "factory.db");
    const failed = await migrateWith(stopped, home, [first, failing]);
    expect(failed.codes).toEqual(["DATABASE_FAILED"]);
    expect(failed.schema).toEqual({ version: 1, tables: 1 });
    expect(withDatabase(stopped, tablesOf)).toEqual([{ name: "first", strict: true }]);

    const refused = await migrateWith(join(home, "refused", "factory.db"), home, [first, dropping]);
    expect(refused.codes).toEqual(["MIGRATION_DROP"]);
    expect(refused.schema).toEqual({ version: 0, tables: 0 });
  });

  it("REQ-059/S-2/AC-6 every table reaches a root table, and every root table its company, through NOT NULL references", async () => {
    const home = newHome();
    expect((await core(home, "migrate")).status).toBe(0);
    withDatabase(databaseOf(home), (database) => {
      const tables = tablesOf(database).map((table) => table.name);
      const references = new Map(tables.map((table) => [table, referencesOf(database, table)]));
      for (const table of ROOTS) expect(references.get(table), table).toEqual([{ column: "company_id", to: "companies", required: true }]);

      const reached = new Set(ROOTS);
      // A set also visits what is added while it is walked: this follows the references back from the root tables.
      for (const target of reached) {
        for (const [table, keys] of references) if (keys.some((key) => key.required && key.to === target)) reached.add(table);
      }
      expect(tables.filter((table) => !reached.has(table))).toEqual(["companies"]);
      expect(references.get("events") ?? []).toContainEqual({ column: "record_id", to: "records", required: false });
      expect(nullableReferencesOf(database)).toEqual([]);

      // Another column of that table, and that column in another table, are still refused.
      database.exec("ALTER TABLE events ADD COLUMN other_id INTEGER REFERENCES records (id)");
      database.exec("CREATE TABLE later (record_id INTEGER REFERENCES records (id)) STRICT");
      expect(nullableReferencesOf(database)).toEqual(["events.other_id", "later.record_id"]);
    });
  });

  it("REQ-059/S-2/AC-6 a root row with a null or an unknown company is refused", async () => {
    const home = newHome();
    expect((await core(home, "migrate")).status).toBe(0);
    withDatabase(databaseOf(home), (database) => {
      database.exec("PRAGMA foreign_keys = ON");
      // The one row of copy would hide the reason of the refusal.
      database.exec("DELETE FROM copy");
      const rows: Readonly<Record<string, Readonly<Record<string, SQLInputValue>>>> = {
        copy: { id: 1, epoch: "a".repeat(32) },
        imports: { at: AT, result: "done", added: 0, removed: 0, problem_count: 0, problem_code: null, problem_message: null },
        projects: { key: "alpha" },
      };
      for (const [table, row] of Object.entries(rows)) {
        expect(insertCode(database, table, { ...row, company_id: null }), `${table} without a company`).toBe(19);
        expect(insertCode(database, table, { ...row, company_id: "unknown" }), `${table} with an unknown company`).toBe(19);
        // The same row with the real company goes in: the company alone was refused.
        expect(insertCode(database, table, { ...row, company_id: "local" }), `${table} with its company`).toBeNull();
      }
    });
  });
});
