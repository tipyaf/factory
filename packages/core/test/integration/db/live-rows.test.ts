import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/db/database.ts";
import { MIGRATIONS } from "../../../src/db/migrations.ts";
import type { LiveRow } from "../../../src/rules/live.ts";
import { core, dataFolder, makeHome, rowsOf, withDatabase } from "../../support/import-home.ts";
import { otherTablesOf, withCopy } from "../../support/live-home.ts";

const FIRST_AT = "2026-12-23T10:12:00.000Z";
const LATER_AT = "2026-12-23T10:13:00.000Z";
// The ids of the projects are not those of the checkouts.
const PROJECTS = `
INSERT INTO projects (id, company_id, key) VALUES (7, 'local', 'alpha'), (8, 'local', 'beta');
INSERT INTO checkouts (id, project_id, path, main_branch, main_commit) VALUES (1, 7, '/work/one', 'main', 'a1'), (2, 8, '/work/two', 'main', 'b2');
`;

const homes: string[] = [];

function newHome(): string {
  const home = makeHome();
  homes.push(home);
  return home;
}

/** A home whose migrated database holds two projects with one checkout each. */
async function migratedHome(): Promise<string> {
  const home = newHome();
  const run = await core(home, ["migrate"]);
  if (run.status !== 0) throw new Error(`core migrate failed: ${run.stderr}`);
  withDatabase(join(dataFolder(home), "factory.db"), (database) => {
    database.exec(PROJECTS);
  });
  return home;
}

function row(change: Partial<LiveRow> = {}): LiveRow {
  return {
    companyId: "local",
    projectId: 7,
    name: "fx-one",
    checkout: "/work/one",
    target: "REQ-010/S-1",
    step: "red",
    agent: "test-author",
    runner: "direct",
    startedAt: "2026-12-23T10:11:12.345Z",
    timeLimitMs: 2_700_000,
    pid: 4321,
    processStart: null,
    ...change,
  };
}

const ONE = row();
const TWO = row({ projectId: 8, checkout: "/work/two", processStart: "Wed Dec 23 10:11:12 2026" });

/** The stored rows in the order of their projects. */
function storedOf(home: string) {
  const read = withCopy(home, (database) => database.liveRows());
  if ("problems" in read) throw new Error(`the rows were refused: ${JSON.stringify(read.problems)}`);
  return { rows: [...read.rows].sort((left, right) => left.projectId - right.projectId), checkouts: read.checkouts };
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-061/S-5 the live rows of the database", () => {
  it("REQ-061/S-5/AC-2 adds, updates and removes a row by company, project and name, and changes no other table", async () => {
    const home = await migratedHome();
    const before = otherTablesOf(home);

    expect(withCopy(home, (database) => database.applyLive({ put: [ONE, TWO], remove: [], at: FIRST_AT }))).toEqual({ live: 2, removed: 0 });
    const added = storedOf(home);
    const [one, two] = added.rows.map((stored) => stored.id);
    expect(added.rows).toEqual([
      { ...ONE, id: one, seenAt: FIRST_AT },
      { ...TWO, id: two, seenAt: FIRST_AT },
    ]);
    expect([...added.checkouts].sort((left, right) => left.id - right.id)).toEqual([
      { path: "/work/one", company: "local", id: 7 },
      { path: "/work/two", company: "local", id: 8 },
    ]);

    const green = { ...ONE, step: "green" };
    expect(withCopy(home, (database) => database.applyLive({ put: [green], remove: [], at: LATER_AT }))).toEqual({ live: 2, removed: 0 });
    expect(storedOf(home).rows).toEqual([
      { ...green, id: one, seenAt: LATER_AT },
      { ...TWO, id: two, seenAt: FIRST_AT },
    ]);

    const remove = added.rows.filter((stored) => stored.projectId === 8).map((stored) => stored.id);
    expect(withCopy(home, (database) => database.applyLive({ put: [], remove, at: LATER_AT }))).toEqual({ live: 1, removed: 1 });
    expect(storedOf(home).rows).toEqual([{ ...green, id: one, seenAt: LATER_AT }]);

    // A slower pass still removes the id it read: the row added since then must not have taken it.
    withCopy(home, (database) => database.applyLive({ put: [TWO], remove: [], at: LATER_AT }));
    expect(withCopy(home, (database) => database.applyLive({ put: [], remove, at: LATER_AT }))).toEqual({ live: 2, removed: 0 });
    expect(storedOf(home).rows.map((stored) => stored.projectId)).toEqual([7, 8]);
    expect(otherTablesOf(home)).toEqual(before);
  });

  it("REQ-061/S-5/AC-2 refuses a row of an unknown company and project, and undoes the whole change", async () => {
    const home = await migratedHome();
    withDatabase(join(dataFolder(home), "factory.db"), (database) => {
      database.exec("INSERT INTO companies (id) VALUES ('other')");
    });
    withCopy(home, (database) => database.applyLive({ put: [ONE], remove: [], at: FIRST_AT }));
    const before = { live: storedOf(home).rows, others: otherTablesOf(home) };
    expect(before.live).toHaveLength(1);

    const refusals = {
      "an unknown pair": row({ companyId: "unknown", projectId: 99 }),
      "an unknown project": row({ projectId: 99 }),
      "a project of another company": row({ companyId: "other" }),
    };
    for (const [name, bad] of Object.entries(refusals)) {
      const change = { put: [{ ...ONE, step: "green" }, TWO, bad], remove: before.live.map((stored) => stored.id), at: LATER_AT };
      const result = withCopy(home, (database) => database.applyLive(change));
      expect("problems" in result ? result.problems.map((problem: Problem) => problem.code) : [], name).toEqual(["DATABASE_FAILED"]);
      expect({ live: storedOf(home).rows, others: otherTablesOf(home) }, name).toEqual(before);
    }
  });

  it("REQ-061/S-5/AC-2 the migration keeps every row of a database of the version before it", () => {
    const home = newHome();
    const folder = dataFolder(home);
    const file = join(folder, "factory.db");
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(file, "", { mode: 0o600 });
    withDatabase(file, (database) => {
      database.exec(`${MIGRATIONS[0]?.sql ?? ""}${PROJECTS}`);
    });
    const before = otherTablesOf(home);
    const copy = rowsOf(home, "SELECT *, 0 AS last_event FROM copy");

    const opened = openDatabase({ folder, home, create: false });
    if (!opened.ok) throw new Error(`the open was refused: ${JSON.stringify(opened.problems)}`);
    try {
      expect(opened.database.migrate()).toEqual({ from: 1, to: 3 });
    } finally {
      opened.database.close();
    }
    expect(otherTablesOf(home)).toEqual({ ...before, copy, events: [] });
    expect(rowsOf(home, "SELECT * FROM live_runs")).toEqual([]);
  });
});
