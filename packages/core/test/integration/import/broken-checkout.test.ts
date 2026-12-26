import { appendFileSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildCopy } from "../../../src/rules/copy.ts";
import {
  commitToMain,
  copyOf,
  core,
  dataFolder,
  documentOf,
  heldOf,
  type ImportedPair,
  importPair,
  importsOf,
  makeCheckout,
  makeHome,
  MARKER,
  record,
  rowsOf,
  statePath,
  statusOf,
  withDatabase,
  writeList,
  writeState,
} from "../../support/import-home.ts";
import { withCopy } from "../../support/live-home.ts";

const STEPS = statePath("steps");
const NO_VALUES = { added: null, removed: null, records: null, epoch: null };
const homes: string[] = [];

function newHome(): string {
  const home = makeHome();
  homes.push(home);
  return home;
}

async function importedPair(): Promise<ImportedPair> {
  return await importPair(newHome());
}

/** A checkout whose records are all at main. */
function checkoutOf(home: string, { name, project, notes }: { readonly name: string; readonly project: string; readonly notes: readonly string[] }): string {
  const checkout = makeCheckout(home, name, project);
  writeState(checkout, "steps", notes.map(record));
  commitToMain(checkout);
  return checkout;
}

async function run(home: string, command: string): Promise<void> {
  const { status, stdout, stderr } = await core(home, [command]);
  expect(status, `core ${command}: ${stdout}${stderr}`).toBe(0);
}

function epochOf(home: string): unknown {
  return rowsOf(home, "SELECT epoch FROM copy")[0]?.["epoch"];
}

function linesOf(home: string): string[] {
  return rowsOf(home, "SELECT line FROM records").map((row) => String(row["line"])).sort();
}

function lastEventOf(home: string): number {
  return Number(rowsOf(home, "SELECT last_event FROM copy")[0]?.["last_event"]);
}

/** The files under the folder that hold this text. */
function filesWith(folder: string, text: string): string[] {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  expect(files.length).toBeGreaterThan(0);
  return files.map((entry) => join(entry.parentPath, entry.name)).filter((path) => readFileSync(path).includes(text));
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-072/S-1 an import with a broken checkout", () => {
  it("REQ-072/S-1/AC-1 a half-written line in one checkout leaves its copy as it was and the other is imported", async () => {
    const { home, one, two } = await importedPair();
    const [held, imports, epoch] = [heldOf(home, one), importsOf(home), epochOf(home)];
    // The cut leaves the marker in the line, so that an output that quotes the line shows it.
    appendFileSync(join(one, STEPS), record(`half ${"x".repeat(40)}`).slice(0, -20));
    writeState(two, "steps", ["a", "b", "new"].map(record));

    const imported = await core(home, ["--json", "import"]);
    const { problems, ...values } = documentOf(imported);
    expect(imported.status).toBe(1);
    expect(problems.map(({ code, path, line }) => ({ code, path, line }))).toEqual([{ code: "RECORD_MALFORMED", path: join(one, STEPS), line: 3 }]);
    expect(values).toEqual({ added: 1, removed: 0, records: 5, epoch });
    expect(epochOf(home)).toBe(epoch);
    expect(heldOf(home, two)["records"]?.map((row) => row["line"])).toContain(record("new"));
    expect(heldOf(home, one)).toEqual(held);

    const after = importsOf(home);
    expect(after.slice(0, -1)).toEqual(imports);
    const { result, added, removed, problem_count, problem_code } = after.at(-1) ?? {};
    expect({ result, added, removed, problem_count, problem_code }).toEqual({ result: "failed", added: 1, removed: 0, problem_count: 1, problem_code: "RECORD_MALFORMED" });

    const status = await core(home, ["--json", "status"]);
    expect([status.status, statusOf(status).state]).toEqual([1, "failed"]);
    expect(statusOf(status).problems.map(({ code }) => code)).toContain("COPY_IMPORT_FAILED");
    expect(imported.stdout + imported.stderr + status.stdout + status.stderr).not.toContain(MARKER);
  });

  it("REQ-072/S-1/AC-1 no sound line and no new main commit of a broken checkout enters the copy", async () => {
    const { home, one, two } = await importedPair();
    const held = heldOf(home, one);
    writeState(one, "steps", ["a", "at main"].map(record));
    writeState(one, "runs", [record("a run")]);
    commitToMain(one);
    writeState(one, "steps", [record("a"), record("at main"), record("local"), "not json"]);
    writeState(two, "steps", ["a", "b", "new"].map(record));

    const imported = await core(home, ["--json", "import"]);
    expect([imported.status, documentOf(imported).added]).toEqual([1, 1]);
    expect(heldOf(home, one)).toEqual(held);
    expect(linesOf(home)).toEqual(["a", "a", "b", "b", "new"].map(record).sort());
  });

  it("REQ-072/S-1/AC-2 a broken checkout removes nothing until it is sound, and a checkout out of the list leaves", async () => {
    const home = newHome();
    // The first two are of one project and share a record.
    const one = checkoutOf(home, { name: "one", project: "alpha", notes: ["shared", "b"] });
    const two = checkoutOf(home, { name: "two", project: "alpha", notes: ["shared", "only two"] });
    const three = checkoutOf(home, { name: "three", project: "beta", notes: ["c"] });
    writeState(one, "steps", ["shared", "b", "local"].map(record));
    await run(home, "migrate");
    writeList(dataFolder(home), [one, two, three]);
    await run(home, "import");
    const [held, epoch] = [heldOf(home, one), epochOf(home)];
    expect(linesOf(home)).toEqual(["shared", "b", "local", "only two", "c"].map(record).sort());

    writeState(one, "steps", [record("shared"), record("b"), "not json"]);
    writeList(dataFolder(home), [one, three]);
    writeState(three, "steps", ["c", "new"].map(record));
    const first = await core(home, ["import"]);
    expect(first.status).toBe(1);
    expect(first.stderr).toContain("RECORD_MALFORMED");
    expect(linesOf(home)).toEqual(["shared", "b", "local", "c", "new"].map(record).sort());
    expect(heldOf(home, one)).toEqual(held);
    expect(rowsOf(home, "SELECT path FROM checkouts").map((row) => row["path"]).sort()).toEqual([one, three].sort());
    expect(epochOf(home)).not.toBe(epoch);

    writeState(one, "steps", ["shared", "b"].map(record));
    await run(home, "import");
    expect(linesOf(home)).toEqual(["shared", "b", "c", "new"].map(record).sort());
    const status = await core(home, ["--json", "status"]);
    expect([status.status, statusOf(status).state]).toEqual([0, "current"]);
  });

  it("REQ-072/S-1/AC-3 a broken checkout never imported adds nothing, and nothing is written with no sound checkout", async () => {
    const home = newHome();
    const token = ["ghp", "e5F6".repeat(9)].join("_");
    const one = checkoutOf(home, { name: "one", project: "alpha", notes: ["a"] });
    await run(home, "migrate");
    writeList(dataFolder(home), [one]);
    await run(home, "import");

    const two = checkoutOf(home, { name: "two", project: "beta", notes: ["of two"] });
    appendFileSync(join(two, STEPS), `${record(token)}\n`);
    writeList(dataFolder(home), [one, two]);
    writeState(one, "steps", ["a", "new"].map(record));
    const first = await core(home, ["--json", "import"]);
    expect(first.status).toBe(1);
    expect(documentOf(first).problems.map(({ code, path, line }) => ({ code, path, line }))).toEqual([{ code: "RECORD_SECRET", path: join(two, STEPS), line: 2 }]);
    expect(documentOf(first).added).toBe(1);
    expect(linesOf(home)).toEqual(["a", "new"].map(record).sort());
    expect(heldOf(home, two)).toEqual({ checkouts: [], sources: [], records: [] });
    expect(rowsOf(home, "SELECT path FROM checkouts")).toEqual([{ path: one }]);

    const copy = copyOf(home);
    appendFileSync(join(one, STEPS), "not json\n");
    const second = await core(home, ["--json", "import"]);
    const { problems, ...values } = documentOf(second);
    expect(second.status).toBe(1);
    expect(problems.map(({ code }) => code).sort()).toEqual(["RECORD_MALFORMED", "RECORD_SECRET"]);
    expect(values).toEqual(NO_VALUES);
    expect(copyOf(home)).toEqual(copy);

    expect(first.stdout + first.stderr + second.stdout + second.stderr).not.toContain(token);
    expect(filesWith(dataFolder(home), token)).toEqual([]);
  });

  it("REQ-072/S-1/AC-5 a partial import supersedes an older reading, and the next import gives events and no reset", async () => {
    const home = newHome();
    const one = checkoutOf(home, { name: "one", project: "alpha", notes: ["a"] });
    const two = checkoutOf(home, { name: "two", project: "beta", notes: ["b"] });
    appendFileSync(join(two, STEPS), "not json\n");
    await run(home, "migrate");
    writeList(dataFolder(home), [one, two]);
    const lastDone = withCopy(home, (database) => database.lastDone());
    if (typeof lastDone === "object" && lastDone !== null) throw new Error(`the read was refused: ${JSON.stringify(lastDone.problems)}`);

    const partial = await core(home, ["--json", "import"]);
    expect([partial.status, documentOf(partial).added]).toEqual([1, 1]);
    const before = { copy: copyOf(home), imports: importsOf(home) };
    // This content would remove every record.
    const content = buildCopy({ checkouts: [], files: [] });
    const replaced = withCopy(home, (database) => database.replaceCopy({ content, lastDone, at: "2026-12-23T11:00:00.000Z" }));
    expect(replaced).toEqual({ superseded: true });
    expect({ copy: copyOf(home), imports: importsOf(home) }).toEqual(before);

    const [epoch, lastEvent] = [epochOf(home), lastEventOf(home)];
    writeState(one, "steps", ["a", "added"].map(record));
    writeState(two, "steps", [record("b")]);
    await run(home, "import");
    const added = rowsOf(home, "SELECT id, line FROM records").find((row) => row["line"] === record("added"));
    const events = rowsOf(home, "SELECT n, kind, record_id FROM events ORDER BY n");
    expect(events.filter((row) => row["record_id"] === added?.["id"]).map((row) => row["kind"])).toEqual(["steps"]);
    // A reader that has seen `lastEvent` misses nothing: the epoch stays and the numbers go on from there.
    expect(epochOf(home)).toBe(epoch);
    expect(events[0]?.["n"]).toBe(lastEvent + 1);
  });

  it("REQ-072/S-1/AC-1 a partial import whose write fails still reports the problems of the broken checkout", async () => {
    const { home, one, two } = await importedPair();
    const [copy, imports] = [copyOf(home), importsOf(home)];
    appendFileSync(join(one, STEPS), "not json\n");
    writeState(two, "steps", ["a", "b", "new"].map(record));
    withDatabase(join(dataFolder(home), "factory.db"), (database) => {
      database.exec("CREATE TRIGGER stop BEFORE INSERT ON sightings BEGIN SELECT RAISE(ABORT, 'stop'); END;");
    });

    const imported = await core(home, ["--json", "import"]);
    const { problems, ...values } = documentOf(imported);
    expect(imported.status).toBe(1);
    expect(problems.map(({ code }) => code).sort()).toEqual(["DATABASE_FAILED", "RECORD_MALFORMED"]);
    expect(problems.filter(({ code }) => code === "RECORD_MALFORMED").map(({ path, line }) => ({ path, line }))).toEqual([{ path: join(one, STEPS), line: 3 }]);
    expect(values).toEqual(NO_VALUES);
    expect(copyOf(home)).toEqual(copy);

    const after = importsOf(home);
    expect(after.slice(0, -1)).toEqual(imports);
    const { result, problem_count } = after.at(-1) ?? {};
    expect({ result, problem_count }).toEqual({ result: "failed", problem_count: 2 });
  });
});
