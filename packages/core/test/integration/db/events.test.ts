import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { READ_EVENTS, READ_OLDEST_EVENT } from "../../../src/db/database.ts";
import { MIGRATIONS } from "../../../src/db/migrations.ts";
import { parseStateFile } from "../../../src/rules/boundary.ts";
import { buildCopy, type SourceLines } from "../../../src/rules/copy.ts";
import {
  commitToMain,
  copyOf,
  core,
  dataFolder,
  documentOf,
  git,
  type ImportDocument,
  makeCheckout,
  makeHome,
  record,
  rowsOf,
  statePath,
  statusOf,
  withDatabase,
  writeList,
  writeState,
} from "../../support/import-home.ts";
import { withCopy } from "../../support/live-home.ts";

type EventRow = Readonly<Record<string, SQLInputValue>>;

const AT = "2026-12-23T10:00:00.000Z";
const RECORDS = `
INSERT INTO projects (id, company_id, key) VALUES (7, 'local', 'alpha');
INSERT INTO checkouts (id, project_id, path, main_branch, main_commit) VALUES (1, 7, '/work/one', 'main', 'a1');
INSERT INTO sources (id, checkout_id, origin, kind, size, sha256) VALUES (1, 1, 'checkout', 'steps', 6, 'b2');
INSERT INTO records (id, project_id, kind, sha256, line, at, level, target) VALUES (3, 7, 'steps', 'c3', '{}', '${AT}', 'L1', NULL), (4, 7, 'steps', 'd4', '{ }', '${AT}', 'L1', 'REQ-010');
INSERT INTO sightings (record_id, source_id, line_number) VALUES (3, 1, 1), (4, 1, 2);
INSERT INTO imports (company_id, at, result, added, removed, problem_count) VALUES ('local', '${AT}', 'done', 2, 0, 0);
`;

const homes: string[] = [];

function newHome(): string {
  const home = makeHome();
  homes.push(home);
  return home;
}

function fileOf(home: string): string {
  return join(dataFolder(home), "factory.db");
}

/** A home whose database is at schema version 2 and holds two records. */
function homeAtVersion2(): string {
  const home = newHome();
  mkdirSync(dataFolder(home), { recursive: true, mode: 0o700 });
  writeFileSync(fileOf(home), "", { mode: 0o600 });
  withDatabase(fileOf(home), (database) => {
    database.exec(MIGRATIONS.slice(0, 2).map((migration) => migration.sql).join("\n"));
    database.exec(RECORDS);
  });
  writeList(dataFolder(home), ["/work/one"]);
  return home;
}

/** A migrated home with one checkout of two records, which is not imported. */
async function checkoutHome(): Promise<{ readonly home: string; readonly checkout: string }> {
  const home = newHome();
  const run = await core(home, ["migrate"]);
  if (run.status !== 0) throw new Error(`core migrate failed: ${run.stdout}${run.stderr}`);
  const checkout = makeCheckout(home, "one", "alpha");
  writeState(checkout, "steps", [record("a"), record("b")]);
  commitToMain(checkout);
  writeList(dataFolder(home), [checkout]);
  return { home, checkout };
}

async function importOnce(home: string): Promise<ImportDocument> {
  const run = await core(home, ["--json", "import"]);
  expect(run.status, run.stdout + run.stderr).toBe(0);
  return documentOf(run);
}

function eventsOf(home: string) {
  return rowsOf(home, "SELECT * FROM events ORDER BY n");
}

function lastEventOf(home: string): unknown {
  return rowsOf(home, "SELECT last_event FROM copy")[0]?.["last_event"];
}

/** Everything an import may write but its own row in `imports`. */
function writtenOf(home: string): unknown {
  return { copy: copyOf(home), events: eventsOf(home) };
}

/** The steps of a checkout of `alpha` as an import reads them. */
function stepsOf(checkout: string, origin: "checkout" | "main", lines: readonly string[]): SourceLines {
  const bytes = Buffer.from(lines.map((line) => `${line}\n`).join(""));
  const path = join(checkout, statePath("steps"));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { file: { checkout, project: "alpha", origin, kind: "steps", path, size: bytes.length, sha256 }, lines: parseStateFile({ kind: "steps", path, bytes }).lines };
}

/** The primary SQLite code of a refused insert (19 is SQLITE_CONSTRAINT), or null when the row went in. */
function insertCode(database: DatabaseSync, row: EventRow): number | null {
  const names = Object.keys(row);
  try {
    database.prepare(`INSERT INTO events (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`).run(...Object.values(row));
    return null;
  } catch (error) {
    return (error as { errcode: number }).errcode & 0xff;
  }
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-060/S-3 the events migration", () => {
  it("REQ-060/S-3/AC-3 migrates a database of version 2 to the events table and changes no record", async () => {
    const home = homeAtVersion2();
    const before = copyOf(home);
    const status = await core(home, ["--json", "status"]);
    expect(statusOf(status).problems.map((problem) => problem.code)).toContain("SCHEMA_OUTDATED");
    expect(status.status).toBe(1);

    const migrated = await core(home, ["--json", "migrate"]);
    expect(migrated.stdout.trim(), migrated.stderr).toBe('{"from":2,"to":3,"problems":[]}');
    expect(copyOf(home)).toEqual({ ...before, copy: before["copy"]?.map((row) => ({ ...row, last_event: 0 })) });
    expect(eventsOf(home)).toEqual([]);

    expect(rowsOf(home, "SELECT strict, wr FROM pragma_table_list WHERE schema = 'main' AND name = 'events'")).toEqual([{ strict: 1, wr: 1 }]);
    expect(rowsOf(home, "SELECT name FROM pragma_table_info('events') WHERE pk > 0 ORDER BY pk").map((row) => row["name"])).toEqual(["company_id", "project_id", "n"]);
    const indexes = rowsOf(home, "SELECT name, \"unique\" AS is_unique FROM pragma_index_list('events') WHERE origin <> 'pk'");
    expect(indexes.map((row) => row["is_unique"])).toEqual([0]);
    expect(rowsOf(home, `SELECT name FROM pragma_index_info('${String(indexes[0]?.["name"])}') ORDER BY seqno`).map((row) => row["name"])).toEqual(["company_id", "n"]);
  });

  it("REQ-060/S-3/AC-3 refuses a record id that does not fit the kind, and a null or unknown project or company", async () => {
    const home = homeAtVersion2();
    const migrated = await core(home, ["migrate"]);
    expect(migrated.status, migrated.stderr).toBe(0);
    withDatabase(fileOf(home), (database) => {
      database.exec("PRAGMA foreign_keys = ON");
      const added: EventRow = { company_id: "local", project_id: 7, n: 1, kind: "steps", record_id: 3, request: null, story: null, at: AT };
      const copy: EventRow = { ...added, n: 2, kind: "copy", record_id: null };
      const refused: Readonly<Record<string, EventRow>> = {
        "a copy row with a record id": { ...copy, record_id: 3 },
        "another kind without a record id": { ...added, record_id: null },
        "an unknown record": { ...added, record_id: 99 },
        "a null project": { ...copy, project_id: null },
        "an unknown project": { ...copy, project_id: 99 },
        "a null company": { ...copy, company_id: null },
        "an unknown company": { ...copy, company_id: "unknown" },
      };
      for (const [name, row] of Object.entries(refused)) expect(insertCode(database, row), name).toBe(19);
      // The sound rows go in: the changed value alone was refused.
      expect([insertCode(database, added), insertCode(database, copy)]).toEqual([null, null]);
    });
  });
});

describe("REQ-060/S-3 the events of core import", () => {
  it("REQ-060/S-3/AC-4 writes the events of each import with numbers that never go back", async () => {
    const { home, checkout } = await checkoutHome();
    const first = await importOnce(home);
    expect([eventsOf(home), lastEventOf(home)]).toEqual([[], 1]);

    const held = [record("a"), record("b")];
    const [story, request] = [record("c"), record("d").replace("REQ-010/S-1", "REQ-010")];
    writeState(checkout, "steps", [...held, story, request]);
    await importOnce(home);
    const idOf = (line: string) => rowsOf(home, "SELECT id, line FROM records").find((row) => row["line"] === line)?.["id"];
    const lastImportAt = () => rowsOf(home, "SELECT at FROM imports ORDER BY id DESC LIMIT 1")[0]?.["at"];
    const common = { company_id: "local", project_id: rowsOf(home, "SELECT id FROM projects")[0]?.["id"] };
    const added = [
      { ...common, n: 2, kind: "steps", record_id: idOf(story), request: "REQ-010", story: "S-1", at: lastImportAt() },
      { ...common, n: 3, kind: "steps", record_id: idOf(request), request: "REQ-010", story: null, at: lastImportAt() },
    ];
    expect([eventsOf(home), lastEventOf(home)]).toEqual([added, 3]);

    await importOnce(home);
    expect([eventsOf(home), lastEventOf(home)]).toEqual([added, 3]);

    // Only the main commit moves: the new commit has the same files.
    git(checkout, "commit", "--quiet", "--no-verify", "--allow-empty", "--message", "empty");
    git(checkout, "update-ref", "refs/remotes/origin/main", "HEAD");
    await importOnce(home);
    const moved = { ...common, n: 4, kind: "copy", record_id: null, request: null, story: null, at: lastImportAt() };
    expect([eventsOf(home), lastEventOf(home)]).toEqual([[...added, moved], 4]);

    // The removed record is one that an event refers to.
    writeState(checkout, "steps", [...held, story]);
    const last = await importOnce(home);
    expect(last.removed).toBe(1);
    expect(last.epoch).not.toBe(first.epoch);
    expect([eventsOf(home), lastEventOf(home)]).toEqual([[], 5]);
  });

  it("REQ-060/S-3/AC-4 deletes the events that are no longer among the newest 10,000", async () => {
    const { home, checkout } = await checkoutHome();
    await importOnce(home);
    writeState(checkout, "steps", ["a", "b", "c", "d"].map(record));
    await importOnce(home);
    expect(eventsOf(home).map((row) => row["n"])).toEqual([2, 3]);
    withDatabase(fileOf(home), (database) => {
      database.exec("UPDATE copy SET last_event = 10000");
    });
    writeState(checkout, "steps", ["a", "b", "c", "d", "e", "f"].map(record));
    await importOnce(home);
    expect([eventsOf(home).map((row) => row["n"]), lastEventOf(home)]).toEqual([[3, 10_001, 10_002], 10_002]);
  });
});

describe("REQ-060/S-3 an import that cannot write its events", () => {
  it("REQ-060/S-3/AC-5 writes nothing when an insert into events fails", async () => {
    const { home, checkout } = await checkoutHome();
    await importOnce(home);
    withDatabase(fileOf(home), (database) => {
      database.exec("CREATE TRIGGER stop BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT, 'stopped'); END;");
    });
    writeState(checkout, "steps", ["a", "b", "new"].map(record));
    const before = writtenOf(home);
    const refused = await core(home, ["--json", "import"]);
    expect(documentOf(refused).problems.map((problem) => problem.code)).toEqual(["DATABASE_FAILED"]);
    expect(refused.status).toBe(1);
    expect(writtenOf(home)).toEqual(before);

    // Without the trigger the same import goes through: the events alone stopped it.
    withDatabase(fileOf(home), (database) => {
      database.exec("DROP TRIGGER stop");
    });
    expect((await importOnce(home)).added).toBe(1);
    expect(eventsOf(home)).toHaveLength(1);
  });

  it("REQ-060/S-3/AC-5 writes nothing when another import has succeeded since the sources were read", async () => {
    const { home, checkout } = await checkoutHome();
    await importOnce(home);
    await importOnce(home);
    const [older, last] = rowsOf(home, "SELECT id FROM imports WHERE result = 'done' ORDER BY id").map((row) => Number(row["id"]));
    if (older === undefined || last === undefined) throw new Error("two imports did not leave two rows");
    const mainCommit = git(checkout, "rev-parse", "HEAD");
    const content = buildCopy({
      checkouts: [{ path: checkout, project: "alpha", mainBranch: "main", mainCommit }],
      files: [stepsOf(checkout, "checkout", ["a", "b", "new"].map(record)), stepsOf(checkout, "main", ["a", "b"].map(record))],
    });

    const before = writtenOf(home);
    expect(withCopy(home, (database) => database.replaceCopy({ content, lastDone: older, at: AT }))).toEqual({ superseded: true });
    expect(writtenOf(home)).toEqual(before);

    // The same call with the last import goes through: the older one alone was refused.
    const written = withCopy(home, (database) => database.replaceCopy({ content, lastDone: last, at: AT }));
    expect("added" in written && written.added).toBe(1);
    expect(eventsOf(home).map((row) => [row["n"], row["at"]])).toEqual([[2, AT]]);
  });
});

describe("the statements of the event stream", () => {
  it("reach the page and the oldest event through the index, with no scan of events and no sort", () => {
    withDatabase(":memory:", (database) => {
      database.exec(MIGRATIONS.map((migration) => migration.sql).join("\n"));
      const planOf = (sql: string, ...given: SQLInputValue[]): string[] =>
        database.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...given).map((row) => String(row["detail"]));

      const [page, oldest] = [planOf(READ_EVENTS.sql, 0, 100), planOf(READ_OLDEST_EVENT.sql)];
      expect(page).toContain("SEARCH events USING INDEX events_company_n (company_id=? AND n>?)");
      expect(page.filter((step) => step.includes("TEMP B-TREE"))).toEqual([]);
      expect(oldest).toContain("SEARCH events USING COVERING INDEX events_company_n (company_id=?)");
    });
  });
});
