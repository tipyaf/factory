import { appendFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  commitToMain,
  type CompareDocument,
  compareOf,
  copyOf,
  core,
  coreOnFullDisk,
  dataFolder,
  exportOf,
  type ImportedPair,
  makeCheckout,
  makeHome,
  record,
  statePath,
  withDatabase,
  write,
  writeList,
  writeState,
} from "../../support/import-home.ts";

interface Exported extends ImportedPair {
  readonly out: string;
}

interface Compared {
  readonly status: number | null;
  readonly document: CompareDocument;
  readonly codes: readonly string[];
}

/** A line with spaces, a key order, an escape and a number that a rewrite would change. */
function odd(hour: number, note: string): string {
  return `{ "target":"REQ-010/S-1",  "note": "${note} \\u00e9", "cost": 1.50, "level" : "L1", "at": "2026-12-23T${String(hour)}:00:00.000Z" }`;
}

// Two lines of one time keep the order they were first seen in, which is not the order of their text.
const ALPHA_STEPS = { last: odd(13, "last"), tieFirst: odd(12, "zulu"), first: odd(10, "first"), tieSecond: odd(12, "bravo") };
const ALPHA_RUNS = { later: odd(15, "run later"), sooner: odd(14, "run sooner") };
const BETA_STEPS = { later: odd(17, "beta later"), sooner: odd(16, "beta sooner") };
const BETA_RUN = odd(18, "beta run");
const LINES = 9;

const homes: string[] = [];

function newHome(): string {
  const home = makeHome();
  homes.push(home);
  return home;
}

async function succeed(home: string, args: readonly string[]): Promise<void> {
  const run = await core(home, args);
  expect(run.status, `core ${args.join(" ")}: ${run.stdout}${run.stderr}`).toBe(0);
}

/** A copy of two projects with records in `steps` and `runs`, which are not in `at` order in their files. */
async function importedCopy(): Promise<ImportedPair> {
  const home = newHome();
  const [one, two] = [makeCheckout(home, "one", "alpha"), makeCheckout(home, "two", "beta")];
  writeState(one, "steps", Object.values(ALPHA_STEPS));
  writeState(one, "runs", Object.values(ALPHA_RUNS));
  writeState(two, "steps", Object.values(BETA_STEPS));
  writeState(two, "runs", [BETA_RUN]);
  for (const checkout of [one, two]) commitToMain(checkout);
  await succeed(home, ["migrate"]);
  writeList(dataFolder(home), [one, two]);
  await succeed(home, ["import"]);
  return { home, one, two };
}

/** An export of a copy whose database is then deleted. */
async function exportedCopy(): Promise<Exported> {
  const pair = await importedCopy();
  const out = join(pair.home, "out");
  await succeed(pair.home, ["export", out]);
  for (const name of ["factory.db", "factory.db-wal", "factory.db-shm"]) rmSync(join(dataFolder(pair.home), name), { force: true });
  return { ...pair, out };
}

/** Runs `core --json compare`, which must create no database. */
async function compare(home: string, folder: string): Promise<Compared> {
  const run = await core(home, ["--json", "compare", folder]);
  expect(readdirSync(dataFolder(home))).toEqual(["checkouts.yaml"]);
  const document = compareOf(run);
  return { status: run.status, document, codes: document.problems.map((problem) => problem.code) };
}

/** Every path below a folder with the text of its files, without git's own files and the data folder. */
function treeOf(root: string): Readonly<Record<string, string | null>> {
  const data = relative(root, dataFolder(root));
  const paths = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((path) => !path.split("/").includes(".git") && !path.startsWith(data));
  return Object.fromEntries(paths.sort().map((path) => [path, lstatSync(join(root, path)).isFile() ? readFileSync(join(root, path), "utf8") : null]));
}

function modeOf(path: string): number {
  return statSync(path).mode & 0o777;
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-059/S-5 core export", () => {
  it("REQ-059/S-5/AC-2 writes one private file per project and kind, with the source lines byte for byte in at order", async () => {
    const { home } = await importedCopy();
    const out = join(home, "out");
    const run = await core(home, ["--json", "export", out]);
    expect(run.status, run.stdout + run.stderr).toBe(0);
    expect(exportOf(run)).toEqual({ files: 4, lines: LINES, problems: [] });

    const { first, tieFirst, tieSecond, last } = ALPHA_STEPS;
    expect(treeOf(out)).toEqual({
      alpha: null,
      "alpha/runs.jsonl": `${ALPHA_RUNS.sooner}\n${ALPHA_RUNS.later}\n`,
      "alpha/steps.jsonl": `${first}\n${tieFirst}\n${tieSecond}\n${last}\n`,
      beta: null,
      "beta/runs.jsonl": `${BETA_RUN}\n`,
      "beta/steps.jsonl": `${BETA_STEPS.sooner}\n${BETA_STEPS.later}\n`,
    });
    for (const folder of [out, join(out, "alpha"), join(out, "beta")]) expect(modeOf(folder), folder).toBe(0o700);
    for (const file of ["alpha/runs.jsonl", "alpha/steps.jsonl", "beta/runs.jsonl", "beta/steps.jsonl"]) expect(modeOf(join(out, file)), file).toBe(0o600);
  });

  it("REQ-059/S-5/AC-3 a target that exists, is in a git working tree, outside the home or behind a link is refused and nothing is written", async () => {
    const { home, one } = await importedCopy();
    const outside = newHome();
    const existing = join(home, "existing");
    mkdirSync(existing, { mode: 0o700 });
    writeFileSync(join(existing, "kept.txt"), "kept\n");
    mkdirSync(join(home, "real"), { mode: 0o700 });
    symlinkSync(join(home, "real"), join(home, "link"));
    const cases = [
      { code: "EXPORT_EXISTS", folder: existing },
      { code: "DATA_PATH_IN_GIT", folder: join(one, "out") },
      { code: "DATA_PATH_OUTSIDE_HOME", folder: join(outside, "out") },
      { code: "DATA_PATH_LINK", folder: join(home, "link", "out") },
    ];
    const before = { home: treeOf(home), outside: treeOf(outside), copy: copyOf(home) };
    for (const { code, folder } of cases) {
      const run = await core(home, ["--json", "export", folder]);
      expect(exportOf(run).problems.map((problem) => problem.code), code).toEqual([code]);
      expect(run.status, code).toBe(1);
      expect({ home: treeOf(home), outside: treeOf(outside), copy: copyOf(home) }, code).toEqual(before);
    }
  });

  it("REQ-060, verify-pr-207 L-4: a project key or a kind of the database that leads out of the target is refused", async () => {
    const { home } = await importedCopy();
    const file = join(dataFolder(home), "factory.db");
    for (const [change, undo] of [
      ["UPDATE projects SET key = '../../evil' WHERE key = 'beta'", "UPDATE projects SET key = 'beta' WHERE key = '../../evil'"],
      ["UPDATE records SET kind = '../evil' WHERE kind = 'runs'", "UPDATE records SET kind = 'runs' WHERE kind = '../evil'"],
    ] as const) {
      withDatabase(file, (database) => { database.exec(change); });
      const before = treeOf(home);
      const run = await core(home, ["--json", "export", join(home, "out")]);
      expect(exportOf(run).problems.map((problem) => problem.code), change).toEqual(["PROJECT_ID_INVALID"]);
      expect([run.status, treeOf(home)], change).toEqual([1, before]);
      withDatabase(file, (database) => { database.exec(undo); });
    }
  });

  it("REQ-059/S-5/AC-3 a migrated database with no record is EXPORT_EMPTY and nothing is written", async () => {
    const home = newHome();
    await succeed(home, ["migrate"]);
    const before = treeOf(home);
    const run = await core(home, ["--json", "export", join(home, "out")]);
    expect(exportOf(run).problems.map((problem) => problem.code)).toEqual(["EXPORT_EMPTY"]);
    expect(run.status).toBe(1);
    expect(treeOf(home)).toEqual(before);
  });

  it("REQ-059/S-5/AC-3 an export below a looping link is refused, and one cut by a full disk leaves nothing and can run again", async () => {
    const home = newHome();
    const checkout = makeCheckout(home, "one", "alpha");
    writeState(checkout, "runs", [record("small")]);
    writeState(checkout, "steps", Array.from({ length: 3000 }, (_, index) => record(`${String(index)} ${"x".repeat(300)}`)));
    commitToMain(checkout);
    await succeed(home, ["migrate"]);
    writeList(dataFolder(home), [checkout]);
    await succeed(home, ["import"]);
    symlinkSync(join(home, "loop"), join(home, "loop"));
    const before = Object.keys(treeOf(home));

    // Soft assertions: each of the two failures shows even when the other is there.
    const looped = await core(home, ["--json", "export", join(home, "loop", "out")]);
    expect.soft(exportOf(looped).problems.map((problem) => problem.code)).toContain("DATA_PATH_LINK");
    expect.soft(looped.status).toBe(1);
    expect.soft(Object.keys(treeOf(home))).toEqual(before);

    // The file of `runs` fits below the limit, the one of `steps` is cut.
    const out = join(home, "out");
    const cut = await coreOnFullDisk(home, ["--json", "export", out], 200);
    expect(cut.status, cut.stdout + cut.stderr).not.toBe(0);
    expect.soft(Object.keys(treeOf(home))).toEqual(before);
    const again = await core(home, ["--json", "export", out]);
    expect.soft(exportOf(again)).toEqual({ files: 2, lines: 3001, problems: [] });
    expect.soft(again.status).toBe(0);
  });
});

describe("REQ-059/S-5 core compare", () => {
  it("REQ-059/S-5/AC-4 an export equal to the sources passes without a database", async () => {
    const { home, out } = await exportedCopy();
    const { status, document } = await compare(home, out);
    expect(document).toEqual({ equal: true, lines: LINES, problems: [] });
    expect(status).toBe(0);
  });

  it("REQ-059/S-5/AC-4 a line lacking in the export or added to one side only fails", async () => {
    const { home, one, out } = await exportedCopy();
    const exported = join(out, "alpha", "steps.jsonl");
    const whole = readFileSync(exported, "utf8");
    writeFileSync(exported, whole.slice(whole.indexOf("\n") + 1));
    const removed = await compare(home, out);
    expect([removed.status, removed.document.equal, removed.codes]).toEqual([1, false, ["EXPORT_LINE_MISSING"]]);

    writeFileSync(exported, `${whole}${record("only exported")}\n`);
    const extra = await compare(home, out);
    expect([extra.status, extra.document.equal, extra.codes]).toEqual([1, false, ["EXPORT_LINE_EXTRA"]]);

    writeFileSync(exported, whole);
    appendFileSync(join(one, statePath("steps")), `${record("only in the source")}\n`);
    const appended = await compare(home, out);
    expect([appended.status, appended.document.equal, appended.codes]).toEqual([1, false, ["EXPORT_LINE_MISSING"]]);
  });

  it("REQ-059/S-5/AC-4 an unknown file, a symbolic link, an absent folder and a refused source never pass", async () => {
    const { home, one, out } = await exportedCopy();
    for (const stray of [join(out, "notes.txt"), join(out, "alpha", "notes.txt")]) {
      writeFileSync(stray, "notes\n");
      const unknown = await compare(home, out);
      expect([unknown.status, unknown.document.equal, unknown.codes], stray).toEqual([1, false, ["EXPORT_FILE_UNKNOWN"]]);
      rmSync(stray);
    }

    const absent = await compare(home, join(home, "absent"));
    expect([absent.status, absent.document.equal]).toEqual([1, false]);
    expect(absent.codes).toContain("EXPORT_EMPTY");

    // Soft assertions: each of the two failures shows even when the other is there.
    writeFileSync(join(home, "notes.txt"), "notes\n");
    const belowFile = await compare(home, join(home, "notes.txt", "out"));
    expect.soft([belowFile.status, belowFile.document.equal]).toEqual([1, false]);
    expect.soft(belowFile.codes).toContain("EXPORT_EMPTY");

    symlinkSync(out, join(home, "link"));
    for (const folder of [join(home, "link"), `${join(home, "link")}/`]) {
      const followed = await compare(home, folder);
      expect.soft([followed.status, followed.document.equal], folder).toEqual([1, false]);
      expect.soft(followed.codes, folder).toContain("SOURCE_LINK");
    }

    write(one, ".factory/state/notes.txt", "notes\n");
    const refused = await compare(home, out);
    expect([refused.status, refused.document.equal]).toEqual([1, false]);
    expect(refused.codes).toContain("STATE_FILE_UNKNOWN");
    rmSync(join(one, ".factory/state/notes.txt"));

    // The link leads to the very lines that were exported: only the link is wrong.
    const linked = join(out, "alpha", "steps.jsonl");
    const target = join(home, "moved.jsonl");
    renameSync(linked, target);
    symlinkSync(target, linked);
    const link = await compare(home, out);
    expect([link.status, link.document.equal]).toEqual([1, false]);
    expect(link.codes).toContain("SOURCE_LINK");
  });
});
