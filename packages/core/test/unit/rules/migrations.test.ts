import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { describe, expect, it } from "vitest";
import { MIGRATIONS } from "../../../src/db/migrations.ts";
import { migrationProblems, schemaProblems } from "../../../src/rules/migrations.ts";

type Migration = Parameters<typeof migrationProblems>[0][number];

const FIRST: Migration = { number: 1, sql: "CREATE TABLE t (id INTEGER PRIMARY KEY, c TEXT) STRICT;\nPRAGMA user_version = 1;" };

/** A good first migration, then one with this text that sets its own number. */
function withSecond(sql: string, reviewedDrop?: string): readonly Migration[] {
  const second = { number: 2, sql: `${sql}\nPRAGMA user_version = 2;` };
  return [FIRST, reviewedDrop === undefined ? second : { ...second, reviewedDrop }];
}

/** The distinct codes: how many times one fault is reported is not fixed by the story. */
function codes(problems: readonly Problem[]): string[] {
  return [...new Set(problems.map((problem) => problem.code))];
}

describe("REQ-059/S-2 migrationProblems", () => {
  it("REQ-059/S-2/AC-1 a good list, a drop with a reason, a trigger body and MIGRATIONS give no problem", () => {
    const good: readonly (readonly Migration[])[] = [
      withSecond("ALTER TABLE t ADD COLUMN dropped TEXT;"),
      withSecond("drop   table t;", "the table was never filled"),
      withSecond("ALTER TABLE t DROP c;", "the column was never read"),
      // The DROP belongs to another statement than the ALTER TABLE, and takes no data away.
      withSecond("ALTER TABLE t ADD COLUMN d TEXT;\nDROP INDEX IF EXISTS i;"),
      withSecond("CREATE TRIGGER g AFTER INSERT ON t BEGIN\n  UPDATE t SET c = CASE WHEN c = '' THEN 'x' ELSE c END;\n  DELETE FROM t WHERE id = 0;\nEND;"),
      // SQLite takes `end` as a column name: it does not end the body.
      withSecond("ALTER TABLE t ADD COLUMN end TEXT;\nCREATE TRIGGER g AFTER INSERT ON t BEGIN UPDATE t SET end = c WHERE id = NEW.id; END;"),
    ];
    for (const list of good) expect(migrationProblems(list), list[1]?.sql).toEqual([]);
    expect(MIGRATIONS.map((migration: Migration) => migration.number)).toEqual([1, 2, 3]);
    expect(migrationProblems(MIGRATIONS)).toEqual([]);
  });

  it("REQ-059/S-2/AC-1 a wrong number and a drop without a reason are refused, in any case and spacing", () => {
    const third: Migration = { number: 3, sql: "CREATE TABLE u (id INTEGER) STRICT;\nPRAGMA user_version = 3;" };
    const numbers: Readonly<Record<string, readonly Migration[]>> = {
      "a gap": [FIRST, third],
      "a start above 1": [third],
      "a number twice": [FIRST, FIRST],
      "another user_version": [FIRST, { number: 2, sql: "CREATE TABLE u (id INTEGER) STRICT;\nPRAGMA user_version = 1;" }],
      "a user_version that only begins with the number": [{ number: 1, sql: "CREATE TABLE u (id INTEGER) STRICT;\nPRAGMA user_version = 10;" }],
      "no user_version": [{ number: 1, sql: "CREATE TABLE u (id INTEGER) STRICT;" }],
    };
    for (const [name, list] of Object.entries(numbers)) expect(codes(migrationProblems(list)), name).toEqual(["MIGRATION_NUMBER"]);

    const drops = ["drop   table t;", "DROP\n\tTABLE IF EXISTS t;", "ALTER TABLE t DROP c;", "alter  table t\ndrop\tcolumn c;"];
    for (const sql of drops) {
      expect(codes(migrationProblems(withSecond(sql))), sql).toEqual(["MIGRATION_DROP"]);
      expect(codes(migrationProblems(withSecond(sql, ""))), `${sql} with an empty reason`).toEqual(["MIGRATION_DROP"]);
    }

    // A column name in the body of a trigger does not hide the drop that stands between two triggers.
    for (const column of ["écase", "caseé", "end"]) {
      const sql = `ALTER TABLE t ADD COLUMN ${column} TEXT;
CREATE TRIGGER g AFTER INSERT ON t BEGIN UPDATE t SET ${column} = NULL WHERE id = 1; END;
ALTER TABLE t DROP c;
CREATE TRIGGER h AFTER INSERT ON t BEGIN DELETE FROM t WHERE id = 0; END;`;
      expect(codes(migrationProblems(withSecond(sql))), sql).toEqual(["MIGRATION_DROP"]);
    }
  });

  it("REQ-059/S-2/AC-1 a statement that opens or ends a transaction is refused, also after a trigger", () => {
    const trigger = "CREATE TRIGGER g AFTER INSERT ON t BEGIN\n  DELETE FROM t WHERE id = 0;\nEND;";
    const statements = ["COMMIT;", "commit;", "BEGIN IMMEDIATE;", "END;", "ROLLBACK;", "SAVEPOINT s;", "RELEASE s;", `${trigger}\nCOMMIT;`];
    for (const sql of statements) expect(codes(migrationProblems(withSecond(sql))), sql).toEqual(["MIGRATION_TRANSACTION"]);
  });
});

describe("REQ-059/S-2 schemaProblems", () => {
  it("REQ-059/S-2/AC-2 the expected version passes; an older, a newer and a foreign schema are each one problem", () => {
    expect(schemaProblems({ version: 1, tables: 8, expected: 1 })).toEqual([]);
    const outdated = schemaProblems({ version: 0, tables: 0, expected: 1 });
    expect(outdated.map((problem: Problem) => problem.code)).toEqual(["SCHEMA_OUTDATED"]);
    expect(outdated[0]?.message).toContain("core migrate");
    // Tables make a database foreign at version 0 only.
    expect(schemaProblems({ version: 1, tables: 8, expected: 2 }).map((problem: Problem) => problem.code)).toEqual(["SCHEMA_OUTDATED"]);
    expect(schemaProblems({ version: 2, tables: 8, expected: 1 }).map((problem: Problem) => problem.code)).toEqual(["SCHEMA_NEWER"]);
    expect(schemaProblems({ version: 0, tables: 3, expected: 1 }).map((problem: Problem) => problem.code)).toEqual(["SCHEMA_FOREIGN"]);
  });
});
