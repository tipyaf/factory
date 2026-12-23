import { createHash } from "node:crypto";
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import { openCopy } from "../../../src/db/database.ts";
import { buildCopy } from "../../../src/rules/copy.ts";
import {
  ALLOW_FILE,
  allowFile,
  commit,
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
  write,
  writeList,
  writeProject,
  writeState,
} from "../../support/import-home.ts";

const homes: string[] = [];

/** A home whose database is migrated. */
async function migratedHome(): Promise<string> {
  const home = makeHome();
  homes.push(home);
  const run = await core(home, ["migrate"]);
  expect(run.status, run.stderr).toBe(0);
  return home;
}

async function importOnce(home: string, env: Readonly<Record<string, string>> = {}): Promise<ImportDocument> {
  const run = await core(home, ["--json", "import"], env);
  expect(run.status, run.stdout + run.stderr).toBe(0);
  const document = documentOf(run);
  expect(document.problems).toEqual([]);
  return document;
}

/** A home with one checkout of three records. */
async function smallHome(): Promise<string> {
  const home = await migratedHome();
  const checkout = makeCheckout(home, "one", "alpha");
  writeState(checkout, "steps", [record("a"), record("b")]);
  writeState(checkout, "runs", [record("c")]);
  commitToMain(checkout);
  writeList(dataFolder(home), [checkout]);
  return home;
}

/** Where a record was seen: `<checkout> <origin> <line number>`. */
function sightingsOf(home: string, line: string): string[] {
  return rowsOf(
    home,
    `SELECT checkouts.path AS path, sources.origin AS origin, sightings.line_number AS number, records.line AS line
     FROM sightings JOIN records ON records.id = sightings.record_id JOIN sources ON sources.id = sightings.source_id
     JOIN checkouts ON checkouts.id = sources.checkout_id ORDER BY path, origin`,
  )
    .filter((row) => row["line"] === line)
    .map((row) => `${String(row["path"])} ${String(row["origin"])} ${String(row["number"])}`);
}

function recordIds(home: string): Map<string, number> {
  return new Map(rowsOf(home, "SELECT id, kind, line FROM records").map((row) => [`${String(row["kind"])} ${String(row["line"])}`, Number(row["id"])]));
}

function epochOf(home: string): unknown {
  return rowsOf(home, "SELECT epoch FROM copy")[0]?.["epoch"];
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-059/S-3 core import", () => {
  it("REQ-059/S-3/AC-4 every checkout and its main are copied, ids and epoch stay until a record is removed", async () => {
    const home = await migratedHome();
    const token = ["ghp", "a1B2".repeat(9)].join("_");
    const [shared, onMain, local, later, decoy] = [record("shared"), record("on main"), record("local"), record("later"), record("decoy")];
    // More than 1 MiB: the default limit of a child process's output.
    const many = Array.from({ length: 1_200 }, (_, index) => record(`${String(index)} ${"x".repeat(1_000)}`));
    const mainSteps = [shared, onMain, record(`allowed ${token}`), ...many];
    const runs = [record("a run")];

    const one = makeCheckout(home, "one", "alpha");
    writeState(one, "steps", [shared]);
    const old = commit(one);
    writeState(one, "steps", mainSteps);
    writeState(one, "runs", runs);
    write(one, ALLOW_FILE, allowFile(token));
    const main = commitToMain(one);
    const two = join(home, "work", "two");
    cpSync(one, two, { recursive: true });

    // `one` is behind; its local branch `origin/main` and its replacement of the main commit both lead to a decoy.
    writeProject(one, "decoy");
    writeState(one, "steps", [decoy]);
    const wrong = commit(one);
    git(one, "update-ref", "refs/heads/origin/main", wrong);
    git(one, "reset", "--quiet", "--hard", old);
    git(one, "replace", main, wrong);
    // In `two` only the working folder has a line more, an empty file, another project and no allow file.
    writeState(two, "steps", [...mainSteps, local]);
    writeState(two, "gates", []);
    writeProject(two, "changed");
    rmSync(join(two, ALLOW_FILE));
    const other = makeCheckout(home, "other", "other");
    writeState(other, "steps", [decoy]);
    commitToMain(other);
    const env = { GIT_DIR: join(other, ".git") };
    writeList(dataFolder(home), [one, two]);

    const created = epochOf(home);
    const expected = [...mainSteps, local].map((line) => `steps ${line}`).concat(runs.map((line) => `runs ${line}`));
    const first = await importOnce(home, env);
    expect(first).toEqual({ added: expected.length, removed: 0, records: expected.length, epoch: created, problems: [] });
    const ids = recordIds(home);
    expect(rowsOf(home, "SELECT count(*) AS n FROM records")).toEqual([{ n: expected.length }]);
    expect([...ids.keys()].sort()).toEqual([...expected].sort());
    expect(rowsOf(home, "SELECT DISTINCT projects.key AS key FROM records JOIN projects ON projects.id = records.project_id")).toEqual([{ key: "alpha" }]);
    expect(rowsOf(home, "SELECT path, main_branch, main_commit FROM checkouts ORDER BY path")).toEqual(
      [one, two].map((path) => ({ path, main_branch: "main", main_commit: main })),
    );

    expect(sightingsOf(home, shared)).toEqual([`${one} checkout 1`, `${one} main 1`, `${two} checkout 1`, `${two} main 1`]);
    expect(sightingsOf(home, onMain)).toEqual([`${one} main 2`, `${two} checkout 2`, `${two} main 2`]);
    expect(sightingsOf(home, local)).toEqual([`${two} checkout ${String(mainSteps.length + 1)}`]);

    const content = mainSteps.map((line) => `${line}\n`).join("");
    const sources = rowsOf(home, "SELECT checkouts.path AS path, origin, kind, size, sha256 FROM sources JOIN checkouts ON checkouts.id = checkout_id ORDER BY path, origin, kind");
    expect(sources.map((row) => `${String(row["path"])} ${String(row["origin"])} ${String(row["kind"])}`)).toEqual([
      `${one} checkout steps`,
      `${one} main runs`,
      `${one} main steps`,
      `${two} checkout gates`,
      `${two} checkout runs`,
      `${two} checkout steps`,
      `${two} main runs`,
      `${two} main steps`,
    ]);
    expect(sources[2]).toEqual({ path: one, origin: "main", kind: "steps", size: Buffer.byteLength(content), sha256: createHash("sha256").update(content).digest("hex") });
    expect(sources[3]?.["size"]).toBe(0);

    expect(await importOnce(home, env)).toEqual({ added: 0, removed: 0, records: expected.length, epoch: created, problems: [] });
    expect(recordIds(home)).toEqual(ids);
    expect(epochOf(home)).toBe(created);

    writeState(two, "steps", mainSteps);
    const third = await importOnce(home, env);
    expect([third.added, third.removed, third.records]).toEqual([0, 1, expected.length - 1]);
    expect(third.epoch).toMatch(/^[0-9a-f]{32}$/);
    expect(third.epoch).not.toBe(created);
    expect(epochOf(home)).toBe(third.epoch);
    ids.delete(`steps ${local}`);
    expect(recordIds(home)).toEqual(ids);

    const used = Number(rowsOf(home, "SELECT seq FROM sqlite_sequence WHERE name = 'records'")[0]?.["seq"]);
    writeState(two, "steps", [...mainSteps, later]);
    const fourth = await importOnce(home, env);
    expect([fourth.added, fourth.removed, fourth.epoch]).toEqual([1, 0, third.epoch]);
    expect(recordIds(home).get(`steps ${later}`)).toBeGreaterThan(Math.max(used, ...ids.values()));
  });

  it("REQ-059/S-3/AC-4 two imports that both read before either wrote succeed and leave each record once", async () => {
    const home = await smallHome();
    const holder = new DatabaseSync(join(dataFolder(home), "factory.db"));
    try {
      // The test holds the write lock while both read the sources, then wait. This is shorter than their 5 second wait.
      holder.exec("BEGIN IMMEDIATE");
      const started = [core(home, ["--json", "import"]), core(home, ["--json", "import"])];
      await delay(1_500);
      holder.exec("COMMIT");
      const runs = await Promise.all(started);
      expect(runs.map((run) => run.status), runs.map((run) => run.stdout + run.stderr).join("\n")).toEqual([0, 0]);
      const documents = runs.map((run) => documentOf(run));
      expect(documents.map((document) => document.added).sort()).toEqual([0, 3]);
      expect(documents.map((document) => [document.removed, document.records])).toEqual([[0, 3], [0, 3]]);
    } finally {
      holder.close();
    }
    expect(rowsOf(home, "SELECT line FROM records").map((row) => row["line"]).sort()).toEqual([record("a"), record("b"), record("c")]);
    expect(rowsOf(home, "SELECT count(*) AS n FROM sightings")).toEqual([{ n: 6 }]);
    expect(rowsOf(home, "SELECT result FROM imports")).toEqual([{ result: "done" }, { result: "done" }]);
  });

  it("REQ-059/S-3/AC-4 replaceCopy writes nothing when another import has succeeded since the sources were read", async () => {
    const home = await smallHome();
    await importOnce(home);
    await importOnce(home);
    const [older, last] = rowsOf(home, "SELECT id FROM imports WHERE result = 'done' ORDER BY id").map((row) => Number(row["id"]));
    if (older === undefined || last === undefined) throw new Error("two imports did not leave two rows");
    const before = { copy: copyOf(home), imports: rowsOf(home, "SELECT * FROM imports") };
    const opened = openCopy({ folder: dataFolder(home), home });
    if (!opened.ok) throw new Error(`the open was refused: ${JSON.stringify(opened.problems)}`);
    try {
      // This content would remove every record.
      const content = buildCopy({ checkouts: [], files: [] });
      const at = "2026-12-23T11:00:00.000Z";
      for (const lastDone of [older, null]) {
        expect(opened.database.replaceCopy({ content, lastDone, at }), String(lastDone)).toEqual({ superseded: true });
        expect({ copy: copyOf(home), imports: rowsOf(home, "SELECT * FROM imports") }, String(lastDone)).toEqual(before);
      }
      // The same call with the last import goes through: the older one alone was refused.
      const written = opened.database.replaceCopy({ content, lastDone: last, at });
      expect(written).toEqual({ added: 0, removed: 3, epoch: epochOf(home) });
      expect(rowsOf(home, "SELECT id FROM records")).toEqual([]);
    } finally {
      opened.database.close();
    }
  });
});
