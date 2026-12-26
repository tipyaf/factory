import { closeSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { recordedProblem, type ImportRow } from "../rules/alerts.ts";
import type { CopyView, ProjectRow, TargetRow } from "../rules/answers.ts";
import type { RecordKind, RecordRow } from "../rules/boundary.ts";
import { buildCopy, copyChange, recordKey, type Checkout, type Content, type SourceFile, type SourceLines } from "../rules/copy.ts";
import { dataPathProblems, type DataPathFacts } from "../rules/data-path.ts";
import {
  defensiveProblems,
  fileSystemProblem,
  missingDatabase,
  oneByteProblems,
  retriesLock,
  serverRunning,
  settingProblems,
  sqliteProblem,
  type Settings,
} from "../rules/database-open.ts";
import type { LedgerRows } from "../rules/boundary.ts";
import type { LiveProject, LiveRow, StoredLiveRow } from "../rules/live.ts";
import type { ComparedCheckout, ComparedFile, CopyState, LastImport } from "../rules/status.ts";
import { lockProblems } from "../rules/socket.ts";
import type { StreamState } from "../rules/stream.ts";
import {
  importEvents,
  numberEvents,
  projectMarks,
  type AddedRecord,
  type ImportChange,
  type MarkedCheckout,
  type MarkedSighting,
  type NumberedEvent,
} from "../rules/events.ts";
import { latestVersion, migrationProblems, migrationStep, schemaProblems, type Schema } from "../rules/migrations.ts";
import { createPrivate, DATABASE_FILE, readDataPath, readEntry, sizeOf } from "./data-folder.ts";
import { MIGRATIONS } from "./migrations.ts";

export interface OpenOptions {
  readonly folder: string;
  readonly home: string;
  readonly create: boolean;
}

export type MigrateResult = { readonly from: number; readonly to: number } | { readonly problems: readonly Problem[] };

export interface Replacement {
  readonly content: Content;
  /** The last row of `imports` when the sources of the content were read. */
  readonly lastDone: number | null;
  readonly at: string;
  /** The problems of the broken checkouts: with any, the import is `failed`. */
  readonly problems?: readonly Problem[];
}

export type ReplaceResult =
  | { readonly added: number; readonly removed: number; readonly epoch: string }
  | { readonly superseded: true }
  | { readonly problems: readonly Problem[] };

export interface Failure {
  readonly at: string;
  readonly problems: readonly Problem[];
}

export interface ExportedLine {
  readonly project: string;
  readonly kind: string;
  readonly text: string;
}

type Refused = { readonly problems: readonly Problem[] };

/** A read with the view of its own transaction. */
export type Read<T> = ({ readonly view: CopyView } & T) | Refused;

export interface UsageProject {
  readonly project: string;
  readonly runs: readonly RecordRow[];
  readonly checkouts: readonly { readonly path: string; readonly mainCommit: string }[];
}

export interface RecordQuery {
  readonly project: string;
  readonly kind: RecordKind;
  /** A request also gives its stories. */
  readonly target: string | null;
  readonly before: { readonly at: string; readonly id: number } | null;
  /** Every record when null. */
  readonly limit: number | null;
}

export type LiveRowsResult =
  | { readonly rows: readonly StoredLiveRow[]; readonly checkouts: readonly ({ readonly path: string } & LiveProject)[] }
  | { readonly problems: readonly Problem[] };

export interface LiveChange {
  readonly put: readonly LiveRow[];
  readonly remove: readonly number[];
  readonly at: string;
}

export type ApplyLiveResult = { readonly live: number; readonly removed: number } | { readonly problems: readonly Problem[] };

export type EventsResult = (StreamState & { readonly events: readonly NumberedEvent[] }) | Refused;

export interface CoreDatabase {
  settings(): Settings;
  schemaVersion(): Schema;
  migrate(): MigrateResult;
  lastDone(): number | null | { readonly problems: readonly Problem[] };
  /** What the copy holds from the checkouts at these paths. */
  heldContent(paths: readonly string[]): Content | { readonly problems: readonly Problem[] };
  replaceCopy(replacement: Replacement): ReplaceResult;
  /** Remembers a refused import; gives the problems of the writing itself. */
  recordFailure(failure: Failure): Problem[];
  copyState(): CopyState | { readonly problems: readonly Problem[] };
  /** Every record, ordered by project, kind, time, then first import. */
  exportedLines(): readonly ExportedLine[] | { readonly problems: readonly Problem[] };
  copyView(): CopyView | Refused;
  projectRows(): Read<{ readonly projects: readonly ProjectRow[] }>;
  targetRows(query: { readonly project: string }): Read<{ readonly targets: readonly TargetRow[] | null }>;
  recordRows(query: RecordQuery): Read<{ readonly records: readonly RecordRow[] | null }>;
  recordRow(query: { readonly project: string; readonly kind: RecordKind; readonly id: number }): Read<{ readonly record: RecordRow | null }>;
  /** Each project of the copy with its runs and its checkouts, read in one transaction. */
  usageRows(): Read<{ readonly projects: readonly UsageProject[] }>;
  /** The rows of `usageRows` with those of `imports`, read in one transaction. */
  alertRows(): Read<{ readonly projects: readonly UsageProject[]; readonly imports: readonly ImportRow[] }>;
  /** The rows of `alertRows` with the records of the error ledger, read in one transaction. */
  errorRows(): Read<{ readonly projects: readonly UsageProject[]; readonly imports: readonly ImportRow[]; readonly records: LedgerRows }>;
  /** The live rows, and the checkouts of the last import with their projects. */
  liveRows(): LiveRowsResult;
  applyLive(change: LiveChange): ApplyLiveResult;
  /** The events above a number, with the state they were read in. */
  eventsAfter(query: { readonly after: number; readonly limit: number }): EventsResult;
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

function readLastDone(database: DatabaseSync): number | null {
  const id = database.prepare("SELECT max(id) AS id FROM imports").get()?.["id"];
  return typeof id === "number" ? id : null;
}

function lastDone(database: DatabaseSync, path: string): ReturnType<CoreDatabase["lastDone"]> {
  try {
    return readLastDone(database);
  } catch (error) {
    return { problems: [failureOf(error, path)] };
  }
}

/** The ids of the records held, by their keys. */
function heldRecords(database: DatabaseSync): Map<string, number> {
  const rows = database
    .prepare("SELECT records.id AS id, projects.key AS project, kind, sha256 FROM records JOIN projects ON projects.id = records.project_id")
    .all();
  return new Map(
    rows.map((row) => [recordKey({ project: String(row["project"]), kind: String(row["kind"]), sha256: String(row["sha256"]) }), Number(row["id"])]),
  );
}

function idOf(ids: ReadonlyMap<string, number>, key: string): number {
  const id = ids.get(key);
  if (id === undefined) throw new Error("a row of the copy has no id");
  return id;
}

/** The marks of the copy as it is stored. */
function heldMarks(database: DatabaseSync): ReadonlyMap<string, string> {
  // The schema holds these types.
  const checkouts = database
    .prepare("SELECT projects.key AS project, path, main_commit AS mainCommit FROM checkouts JOIN projects ON projects.id = checkouts.project_id")
    .all()
    .map((row) => ({ ...row }) as unknown as MarkedCheckout);
  const sightings = database
    .prepare(
      `SELECT projects.key AS project, records.kind AS kind, records.sha256 AS sha256, checkouts.path AS checkout,
          sources.origin AS origin, sightings.line_number AS line
        FROM sightings JOIN records ON records.id = sightings.record_id JOIN projects ON projects.id = records.project_id
          JOIN sources ON sources.id = sightings.source_id JOIN checkouts ON checkouts.id = sources.checkout_id`,
    )
    .all()
    .map((row) => ({ ...row }) as unknown as MarkedSighting);
  return projectMarks({ checkouts, sightings });
}

/** The marks of the new content, with the sightings of the records held before only. */
function contentMarks(content: Content, held: ReadonlyMap<string, number>): ReadonlyMap<string, string> {
  const sightings = content.records
    .filter((record) => held.has(recordKey(record)))
    .flatMap(({ project, kind, sha256, sightings: seen }) => seen.map((sighting) => ({ ...sighting, project, kind, sha256 })));
  return projectMarks({ checkouts: content.checkouts, sightings });
}

function writeEvents(database: DatabaseSync, company: string, change: ImportChange): void {
  const counter = Number(database.prepare("SELECT last_event FROM copy WHERE id = 1").get()?.["last_event"]);
  const { last, dropThrough, rows } = numberEvents(counter, change);
  const findProject = database.prepare("SELECT id FROM projects WHERE company_id = ? AND key = ?");
  const addEvent = database.prepare(
    "INSERT INTO events (company_id, project_id, n, kind, record_id, request, story, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  for (const { project, n, kind, record, request, story, at } of rows) {
    addEvent.run(company, Number(findProject.get(company, project)?.["id"]), n, kind, record, request, story, at);
  }
  database.prepare("DELETE FROM events WHERE company_id = ? AND n <= ?").run(company, dropThrough);
  database.prepare("UPDATE copy SET last_event = ? WHERE id = 1").run(last);
}

function readHeld(database: DatabaseSync, paths: readonly string[]): Content {
  const findCheckout = database.prepare(
    `SELECT checkouts.id AS id, path, projects.key AS project, main_branch AS mainBranch, main_commit AS mainCommit
      FROM checkouts JOIN projects ON projects.id = checkouts.project_id WHERE path = ?`,
  );
  const findSources = database.prepare("SELECT id, origin, kind, size, sha256 FROM sources WHERE checkout_id = ? ORDER BY id");
  const findLines = database.prepare(
    `SELECT line_number AS line, sha256, records.line AS text, at, level, target
      FROM sightings JOIN records ON records.id = sightings.record_id WHERE source_id = ? ORDER BY line_number`,
  );
  const checkouts: Checkout[] = [];
  const files: SourceLines[] = [];
  for (const path of paths) {
    const row = findCheckout.get(path);
    if (row === undefined) continue;
    // The schema holds these types.
    const checkout = { ...row } as unknown as Checkout;
    checkouts.push(checkout);
    for (const { id, ...source } of findSources.all(Number(row["id"]))) {
      const file = { ...(source as unknown as SourceFile), checkout: path, project: checkout.project, path };
      const lines = findLines.all(Number(id)).map((line) => ({ ...line }) as unknown as SourceLines["lines"][number]);
      files.push({ file, lines });
    }
  }
  return buildCopy({ checkouts, files });
}

function addImport(database: DatabaseSync, at: string, change: { added: number; removed: number }, problems: readonly Problem[]): void {
  const kept = recordedProblem(problems);
  database
    .prepare(
      `INSERT INTO imports (company_id, at, result, added, removed, problem_count, problem_code, problem_message)
        SELECT id, ?, ?, ?, ?, ?, ?, ? FROM companies`,
    )
    .run(at, problems.length > 0 ? "failed" : "done", change.added, change.removed, problems.length, kept?.code ?? null, kept?.message ?? null);
}

function heldContent(database: DatabaseSync, path: string, paths: readonly string[]): ReturnType<CoreDatabase["heldContent"]> {
  try {
    database.exec("BEGIN");
    return readHeld(database, paths);
  } catch (error) {
    return { problems: [failureOf(error, path)] };
  } finally {
    if (database.isTransaction) database.exec("ROLLBACK");
  }
}

/** Replaces checkouts, sources and sightings; a record still held keeps its row. */
function writeCopy(database: DatabaseSync, { content, at, problems = [] }: Replacement): ReplaceResult {
  const company = String(database.prepare("SELECT id FROM companies").get()?.["id"]);
  const held = heldRecords(database);
  const { added, removed, newEpoch } = copyChange([...held.keys()], content);
  const before = heldMarks(database);
  database.exec("DELETE FROM sightings; DELETE FROM sources; DELETE FROM checkouts");

  const addProject = database.prepare("INSERT INTO projects (company_id, key) VALUES (?, ?) ON CONFLICT DO NOTHING");
  const findProject = database.prepare("SELECT id FROM projects WHERE company_id = ? AND key = ?");
  const projects = new Map<string, number>();
  const addCheckout = database.prepare("INSERT INTO checkouts (project_id, path, main_branch, main_commit) VALUES (?, ?, ?, ?)");
  const addSource = database.prepare("INSERT INTO sources (checkout_id, origin, kind, size, sha256) VALUES (?, ?, ?, ?, ?)");
  const sources = new Map<string, number>();
  for (const { path, project, mainBranch, mainCommit, files } of content.checkouts) {
    addProject.run(company, project);
    projects.set(project, Number(findProject.get(company, project)?.["id"]));
    const checkout = addCheckout.run(idOf(projects, project), path, mainBranch, mainCommit).lastInsertRowid;
    for (const { origin, kind, size, sha256 } of files) {
      const source = addSource.run(checkout, origin, kind, size, sha256).lastInsertRowid;
      sources.set(`${origin}/${kind}/${path}`, Number(source));
    }
  }

  const addRecord = database.prepare("INSERT INTO records (project_id, kind, sha256, line, at, level, target) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const addSighting = database.prepare("INSERT INTO sightings (record_id, source_id, line_number) VALUES (?, ?, ?)");
  const addedRecords: AddedRecord[] = [];
  for (const record of content.records) {
    const { project, kind, sha256, text, level, target } = record;
    let id = held.get(recordKey(record));
    if (id === undefined) {
      id = Number(addRecord.run(idOf(projects, project), kind, sha256, text, record.at, level, target).lastInsertRowid);
      addedRecords.push({ project, kind, record: id, target });
    }
    for (const { checkout, origin, line } of record.sightings) addSighting.run(id, idOf(sources, `${origin}/${kind}/${checkout}`), line);
  }

  const after = contentMarks(content, held);
  writeEvents(database, company, importEvents({ first: before.size === 0, newEpoch, at, added: addedRecords, before, after }));
  // After the events: those of an older epoch refer to these records.
  const deleteRecord = database.prepare("DELETE FROM records WHERE id = ?");
  for (const key of removed) deleteRecord.run(idOf(held, key));

  if (newEpoch) database.exec("UPDATE copy SET epoch = lower(hex(randomblob(16))) WHERE id = 1");
  addImport(database, at, { added, removed: removed.length }, problems);
  const epoch = String(database.prepare("SELECT epoch FROM copy WHERE id = 1").get()?.["epoch"]);
  return { added, removed: removed.length, epoch };
}

function replaceCopy(database: DatabaseSync, path: string, replacement: Replacement): ReplaceResult {
  try {
    database.exec("BEGIN IMMEDIATE");
    if (readLastDone(database) !== replacement.lastDone) return { superseded: true };
    const written = writeCopy(database, replacement);
    database.exec("COMMIT");
    return written;
  } catch (error) {
    return { problems: [failureOf(error, path)] };
  } finally {
    if (database.isTransaction) database.exec("ROLLBACK");
  }
}

function recordFailure(database: DatabaseSync, path: string, { at, problems }: Failure): Problem[] {
  try {
    database.exec("BEGIN IMMEDIATE");
    addImport(database, at, { added: 0, removed: 0 }, problems);
    database.exec("COMMIT");
    return [];
  } catch (error) {
    return [failureOf(error, path)];
  } finally {
    if (database.isTransaction) database.exec("ROLLBACK");
  }
}

function readLastImport(database: DatabaseSync): LastImport | null {
  const row = database.prepare("SELECT at, result, problem_code AS code, problem_message AS message FROM imports ORDER BY id DESC LIMIT 1").get();
  // The schema holds these types.
  return row === undefined ? null : ({ ...row } as unknown as LastImport);
}

function readCopied(database: DatabaseSync): ComparedCheckout[] {
  const files = database.prepare("SELECT origin, kind, size, sha256 FROM sources WHERE checkout_id = ? ORDER BY id");
  return database
    .prepare(
      `SELECT checkouts.id AS id, path, projects.key AS project, main_commit FROM checkouts
        JOIN projects ON projects.id = checkouts.project_id ORDER BY checkouts.id`,
    )
    .all()
    .map((row) => ({
      path: String(row["path"]),
      project: String(row["project"]),
      mainCommit: String(row["main_commit"]),
      files: files.all(Number(row["id"])).map((file) => ({ ...file }) as unknown as ComparedFile),
    }));
}

/** One transaction, so that an import of another process cannot fall between two reads. */
function copyState(database: DatabaseSync, path: string): ReturnType<CoreDatabase["copyState"]> {
  try {
    database.exec("BEGIN");
    const epoch = String(database.prepare("SELECT epoch FROM copy WHERE id = 1").get()?.["epoch"]);
    return { epoch, lastImport: readLastImport(database), checkouts: readCopied(database) };
  } catch (error) {
    return { problems: [failureOf(error, path)] };
  } finally {
    if (database.isTransaction) database.exec("ROLLBACK");
  }
}

function exportedLines(database: DatabaseSync, path: string): ReturnType<CoreDatabase["exportedLines"]> {
  try {
    return database
      .prepare(
        `SELECT projects.key AS project, kind, line FROM records JOIN projects ON projects.id = records.project_id
          ORDER BY projects.key, kind, at, records.id`,
      )
      .all()
      .map((row) => ({ project: String(row["project"]), kind: String(row["kind"]), text: String(row["line"]) }));
  } catch (error) {
    return { problems: [failureOf(error, path)] };
  }
}

// A project of the copy is one that a checkout refers to.
const IN_COPY = "EXISTS (SELECT 1 FROM checkouts WHERE checkouts.project_id = projects.id)";

const FIND_PROJECT = { sql: `SELECT id FROM projects WHERE key = ? AND ${IN_COPY}` };

const READ_PROJECTS = {
  sql: `SELECT projects.key AS key, count(records.id) AS records, max(records.at) AS last_at
    FROM projects LEFT JOIN records ON records.project_id = projects.id
    WHERE ${IN_COPY} GROUP BY projects.id ORDER BY projects.key`,
};

const RECORD_COLUMNS = `records.id AS id, records.at AS at, records.target AS target, records.line AS line,
  EXISTS (SELECT 1 FROM sightings JOIN sources ON sources.id = sightings.source_id
    WHERE sightings.record_id = records.id AND sources.origin = 'main') AS on_main`;

const READ_RECORDS = {
  sql: `SELECT ${RECORD_COLUMNS} FROM records WHERE project_id = :project AND kind = :kind
    AND (:target IS NULL OR target = :target OR substr(target, 1, length(:target) + 1) = :target || '/')
    AND (:at IS NULL OR at < :at OR (at = :at AND id < :id))
    ORDER BY at DESC, id DESC LIMIT :limit`,
};

const READ_RECORD = { sql: `SELECT ${RECORD_COLUMNS} FROM records WHERE id = ? AND project_id = ? AND kind = ?` };

function readView(database: DatabaseSync): CopyView {
  const last = database.prepare("SELECT id, at FROM imports ORDER BY id DESC LIMIT 1").get();
  const epoch = String(database.prepare("SELECT epoch FROM copy WHERE id = 1").get()?.["epoch"]);
  return { importId: last === undefined ? null : Number(last["id"]), importAt: last === undefined ? null : String(last["at"]), epoch };
}

function reading<T>(database: DatabaseSync, path: string, read: (view: CopyView) => T): T | Refused {
  try {
    database.exec("BEGIN");
    return read(readView(database));
  } catch (error) {
    return { problems: [failureOf(error, path)] };
  } finally {
    if (database.isTransaction) database.exec("ROLLBACK");
  }
}

function projectId(database: DatabaseSync, project: string): number | null {
  const row = database.prepare(FIND_PROJECT.sql).get(project);
  return row === undefined ? null : Number(row["id"]);
}

function readProjects(database: DatabaseSync): ProjectRow[] {
  return database
    .prepare(READ_PROJECTS.sql)
    .all()
    .map((row) => ({ key: String(row["key"]), records: Number(row["records"]), lastAt: row["last_at"] === null ? null : String(row["last_at"]) }));
}

function readTargets(database: DatabaseSync, project: string): TargetRow[] | null {
  const id = projectId(database, project);
  if (id === null) return null;
  return database
    .prepare(
      `SELECT target, count(*) AS records, min(at) AS first_at, max(at) AS last_at
        FROM records WHERE project_id = ? AND target IS NOT NULL GROUP BY target`,
    )
    .all(id)
    .map((row) => ({ target: String(row["target"]), records: Number(row["records"]), firstAt: String(row["first_at"]), lastAt: String(row["last_at"]) }));
}

function recordOf(row: Readonly<Record<string, unknown>>): RecordRow {
  const target = row["target"];
  return {
    id: Number(row["id"]),
    at: String(row["at"]),
    target: typeof target === "string" ? target : null,
    text: String(row["line"]),
    onMain: row["on_main"] === 1,
  };
}

function readRecords(database: DatabaseSync, { project, kind, target, before, limit }: RecordQuery): RecordRow[] | null {
  const id = projectId(database, project);
  if (id === null) return null;
  return database
    .prepare(READ_RECORDS.sql)
    .all({ project: id, kind, target, at: before?.at ?? null, id: before?.id ?? null, limit: limit ?? -1 })
    .map(recordOf);
}

function readRecord(database: DatabaseSync, project: string, kind: RecordKind, record: number): RecordRow | null {
  const id = projectId(database, project);
  if (id === null) return null;
  const row = database.prepare(READ_RECORD.sql).get(record, id, kind);
  return row === undefined ? null : recordOf(row);
}

function readUsage(database: DatabaseSync): UsageProject[] {
  const checkouts = database.prepare("SELECT path, main_commit AS mainCommit FROM checkouts WHERE project_id = ?");
  return readProjects(database).map(({ key }) => ({
    project: key,
    runs: readRecords(database, { project: key, kind: "runs", target: null, before: null, limit: null }) ?? [],
    checkouts: checkouts.all(projectId(database, key)).map((row) => ({ path: String(row["path"]), mainCommit: String(row["mainCommit"]) })),
  }));
}

function readLedger(database: DatabaseSync, projects: readonly UsageProject[]): LedgerRows {
  const rows = (kind: RecordKind) =>
    projects.flatMap(({ project }) =>
      (readRecords(database, { project, kind, target: null, before: null, limit: null }) ?? []).map(({ text }) => ({ project, text })),
    );
  return {
    runs: projects.flatMap(({ project, runs }) => runs.map(({ text }) => ({ project, text }))),
    gates: rows("gates"),
    overrides: rows("overrides"),
    corrections: rows("corrections"),
    steps: rows("steps"),
  };
}

function readImports(database: DatabaseSync): ImportRow[] {
  // The schema holds these types.
  return database
    .prepare("SELECT id, at, result, problem_code AS code FROM imports ORDER BY id")
    .all()
    .map((row) => ({ ...row }) as unknown as ImportRow);
}

type ReadOperation = "copyView" | "projectRows" | "targetRows" | "recordRows" | "recordRow" | "usageRows" | "alertRows" | "errorRows";

function readOperations(database: DatabaseSync, path: string): Pick<CoreDatabase, ReadOperation> {
  return {
    copyView: () => reading(database, path, (view) => view),
    usageRows: () => reading(database, path, (view) => ({ view, projects: readUsage(database) })),
    alertRows: () => reading(database, path, (view) => ({ view, projects: readUsage(database), imports: readImports(database) })),
    errorRows: () =>
      reading(database, path, (view) => {
        const projects = readUsage(database);
        return { view, projects, imports: readImports(database), records: readLedger(database, projects) };
      }),
    projectRows: () => reading(database, path, (view) => ({ view, projects: readProjects(database) })),
    targetRows: ({ project }) => reading(database, path, (view) => ({ view, targets: readTargets(database, project) })),
    recordRows: (query) => reading(database, path, (view) => ({ view, records: readRecords(database, query) })),
    recordRow: ({ project, kind, id }) => reading(database, path, (view) => ({ view, record: readRecord(database, project, kind, id) })),
  };
}

const READ_LIVE_ROWS = {
  sql: `SELECT id, company_id AS companyId, project_id AS projectId, name, checkout, target, step, agent, runner,
  started_at AS startedAt, time_limit_ms AS timeLimitMs, pid, process_start AS processStart, seen_at AS seenAt FROM live_runs ORDER BY id`,
};

const PUT_LIVE_ROW = {
  sql: `INSERT INTO live_runs
    (company_id, project_id, name, checkout, target, step, agent, runner, started_at, time_limit_ms, pid, process_start, seen_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (company_id, project_id, name) DO UPDATE SET
    checkout = excluded.checkout, target = excluded.target, step = excluded.step, agent = excluded.agent, runner = excluded.runner,
    started_at = excluded.started_at, time_limit_ms = excluded.time_limit_ms, pid = excluded.pid,
    process_start = excluded.process_start, seen_at = excluded.seen_at`,
};

function liveRows(database: DatabaseSync, path: string): LiveRowsResult {
  try {
    database.exec("BEGIN");
    // The schema holds these types.
    const rows = database
      .prepare(READ_LIVE_ROWS.sql)
      .all()
      .map((row) => ({ ...row }) as unknown as StoredLiveRow);
    const checkouts = database
      .prepare("SELECT path, company_id AS company, projects.id AS id FROM checkouts JOIN projects ON projects.id = checkouts.project_id")
      .all()
      .map((row) => ({ path: String(row["path"]), company: String(row["company"]), id: Number(row["id"]) }));
    return { rows, checkouts };
  } catch (error) {
    return { problems: [failureOf(error, path)] };
  } finally {
    if (database.isTransaction) database.exec("ROLLBACK");
  }
}

function applyLive(database: DatabaseSync, path: string, { put, remove, at }: LiveChange): ApplyLiveResult {
  try {
    database.exec("BEGIN IMMEDIATE");
    const deleteRow = database.prepare("DELETE FROM live_runs WHERE id = ?");
    let removed = 0;
    for (const id of remove) removed += Number(deleteRow.run(id).changes);
    const putRow = database.prepare(PUT_LIVE_ROW.sql);
    for (const row of put) {
      const { companyId, projectId, name, checkout, target, step, agent, runner, startedAt, timeLimitMs, pid, processStart } = row;
      putRow.run(companyId, projectId, name, checkout, target, step, agent, runner, startedAt, timeLimitMs, pid, processStart, at);
    }
    const live = Number(database.prepare("SELECT count(*) AS count FROM live_runs").get()?.["count"]);
    database.exec("COMMIT");
    return { live, removed };
  } catch (error) {
    return { problems: [failureOf(error, path)] };
  } finally {
    if (database.isTransaction) database.exec("ROLLBACK");
  }
}

// The next two go through the index (company_id, n): each open stream asks them every second.
export const READ_OLDEST_EVENT = { sql: "SELECT min(n) AS n FROM events WHERE company_id = (SELECT id FROM companies)" };

export const READ_EVENTS = {
  sql: `SELECT events.n AS n, projects.key AS project, events.kind AS kind, events.record_id AS record,
    events.request AS request, events.story AS story, events.at AS at
    FROM events JOIN projects ON projects.id = events.project_id
    WHERE events.company_id = (SELECT id FROM companies) AND events.n > ? ORDER BY events.n LIMIT ?`,
};

function eventsAfter(database: DatabaseSync, path: string, { after, limit }: { readonly after: number; readonly limit: number }): EventsResult {
  return reading(database, path, ({ epoch }) => {
    const last = Number(database.prepare("SELECT last_event FROM copy WHERE id = 1").get()?.["last_event"]);
    const oldest = database.prepare(READ_OLDEST_EVENT.sql).get()?.["n"];
    // The schema holds these types.
    const events = database
      .prepare(READ_EVENTS.sql)
      .all(after, limit)
      .map((row) => ({ ...row }) as unknown as NumberedEvent);
    return { epoch, last, floor: typeof oldest === "number" ? oldest - 1 : last, events };
  });
}

function coreDatabase(database: DatabaseSync, settings: Settings, path: string): CoreDatabase {
  return {
    settings: () => ({ ...settings }),
    schemaVersion: () => readSchema(database),
    migrate: () => runMigrations(database, path),
    lastDone: () => lastDone(database, path),
    heldContent: (paths) => heldContent(database, path, paths),
    replaceCopy: (replacement) => replaceCopy(database, path, replacement),
    recordFailure: (failure) => recordFailure(database, path, failure),
    copyState: () => copyState(database, path),
    exportedLines: () => exportedLines(database, path),
    ...readOperations(database, path),
    liveRows: () => liveRows(database, path),
    applyLive: (change) => applyLive(database, path, change),
    eventsAfter: (query) => eventsAfter(database, path, query),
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

/** Creates the file if it is absent; an existing one is not opened, which would drop its locks on close. */
function createPrivateFile(path: string): void {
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
      createPrivateFile(path);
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

export type LockResult =
  | { readonly ok: true; readonly release: () => void }
  | { readonly ok: false; readonly problems: readonly Problem[] };

/** Keeps a lock from being collected, and so closed, when its caller drops it. */
const heldLocks = new Set<DatabaseSync>();

/** Held until `release` or the death of the process; the file stays. */
export function takeLock(folder: string): LockResult {
  const path = `${folder}/serve.lock`;
  let database: DatabaseSync | undefined;
  let kept = false;
  try {
    let problems = lockProblems(readEntry(path));
    if (problems.length === 0) {
      createPrivateFile(path);
      // Another start may have made the entry meanwhile.
      problems = lockProblems(readEntry(path));
    }
    if (problems.length > 0) return { ok: false, problems };
    const held = new DatabaseSync(path, { allowExtension: false, defensive: true, timeout: 0 });
    database = held;
    // Not EXCLUSIVE: two starts would each block the other and both be refused. The reserved lock has one winner.
    held.exec("BEGIN IMMEDIATE");
    kept = true;
    heldLocks.add(held);
    return {
      ok: true,
      release: () => {
        heldLocks.delete(held);
        if (held.isOpen) held.close();
      },
    };
  } catch (error) {
    const sqliteCode = sqliteCodeOf(error);
    const running = sqliteCode === undefined ? null : serverRunning(sqliteCode, path);
    return { ok: false, problems: [running ?? failureOf(error, path)] };
  } finally {
    if (!kept) database?.close();
  }
}
